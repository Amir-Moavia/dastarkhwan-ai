import crypto from "node:crypto";
import type { Content, Part } from "@google/genai";
import type { DatasetBundle } from "../types/data.js";
import type {
  AgentQueryRequest,
  AgentQueryResponse,
  AnalyzeSalesOutput,
  CampaignProposal,
  CompareCampaignsOutput,
  EvidenceReferences,
  ValidateCampaignOutput,
} from "../types/agent.js";
import { executeRegisteredTool, type ToolExecutionResult } from "../tools/registry.js";
import {
  calculateDatasetCoverage,
  resolveDefaultSalesComparisonPeriods,
} from "../services/datasetCoverage.js";
import { sanitizeArgs, type ToolExecutionTrace } from "./executionTrace.js";
import { GeminiClientError, type GeminiClient } from "./geminiClient.js";
import { buildSystemInstructionWithDatasetCoverage } from "./prompts.js";
import { SessionStore, SessionStoreError } from "./sessionStore.js";
import { formatToolResultForModel } from "./toolResultFormatter.js";

export class OrchestratorError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number) {
    super(message);
    this.name = "OrchestratorError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface OrchestratorDeps {
  ownerUid: string;
  bundle: DatasetBundle;
  geminiClient: GeminiClient;
  sessionStore: SessionStore;
  now?: () => number;
  executeTool?: typeof executeRegisteredTool;
}

function sanitizeDiagnosticArgs(value: unknown): unknown {
  const sanitized = sanitizeArgs(value);
  const redactPersonalFields = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(redactPersonalFields);
    if (typeof entry !== "object" || entry === null) return entry;
    return Object.fromEntries(
      Object.entries(entry as Record<string, unknown>).map(([key, child]) => [
        key,
        /customer.?id|customer.?name|full.?name|e.?mail|phone|address|personal/i.test(key)
          ? "[REDACTED]"
          : redactPersonalFields(child),
      ])
    );
  };
  return redactPersonalFields(sanitized);
}

function diagnosticLog(entry: Record<string, unknown>): void {
  console.info(JSON.stringify({ diagnostic: "gemini_tool_call", ...entry }));
}

const READ_ONLY_CACHEABLE_TOOLS = new Set([
  "analyzeSales",
  "segmentCustomers",
  "analyzeCustomer",
  "analyzeMenuPerformance",
  "compareCampaigns",
]);

function canonicalSerialize(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return `string:${JSON.stringify(value)}`;
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "number:NaN";
    if (value === Infinity) return "number:+Infinity";
    if (value === -Infinity) return "number:-Infinity";
    return `number:${Object.is(value, -0) ? "-0" : String(value)}`;
  }
  if (typeof value === "boolean") return `boolean:${value}`;
  if (Array.isArray(value)) {
    return `array:[${value.map((item) => canonicalSerialize(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `object:{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalSerialize(record[key])}`)
      .join(",")}}`;
  }
  return `${typeof value}:${String(value)}`;
}

function readOnlyToolCacheKey(toolName: string, effectiveArgs: unknown): string {
  return crypto
    .createHash("sha256")
    .update(toolName)
    .update("\0")
    .update(canonicalSerialize(effectiveArgs))
    .digest("hex");
}

const MONTH_NAMES =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const USER_DATE_TOKEN_PATTERN = new RegExp(
  `\\b(?:\\d{4}-\\d{2}-\\d{2}|(?:${MONTH_NAMES})\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+(?:${MONTH_NAMES})\\s+\\d{4})\\b`,
  "gi"
);
const DATE_LIKE_PATTERN = new RegExp(
  `\\b(?:\\d{1,2}[/-]\\d{1,2}(?:[/-]\\d{2,4})?|(?:${MONTH_NAMES})\\s+\\d{1,2}|\\d{1,2}\\s+(?:${MONTH_NAMES}))\\b`,
  "i"
);
const EXPLICIT_RANGE_SEPARATOR = /^\s*(?:to|through|until|–|—|-)\s*$/i;

function normalizeUserDateToken(token: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) return token;
  const monthDayYear = token.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  const dayMonthYear = token.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  const monthText = monthDayYear?.[1] ?? dayMonthYear?.[2] ?? "";
  const month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
    .indexOf(monthText.slice(0, 3).toLowerCase()) + 1;
  const day = Number(monthDayYear?.[2] ?? dayMonthYear?.[1]);
  const year = Number(monthDayYear?.[3] ?? dayMonthYear?.[3]);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractExplicitDateRanges(message: string): {
  ranges: Array<{ startDate: string; endDate: string }>;
  hasDateTokens: boolean;
} {
  const tokens = [...message.matchAll(USER_DATE_TOKEN_PATTERN)].map((match) => ({
    date: normalizeUserDateToken(match[0]),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
  const ranges: Array<{ startDate: string; endDate: string }> = [];
  for (let index = 0; index + 1 < tokens.length; index += 1) {
    const first = tokens[index];
    const second = tokens[index + 1];
    if (EXPLICIT_RANGE_SEPARATOR.test(message.slice(first.end, second.start))) {
      ranges.push({ startDate: first.date, endDate: second.date });
    }
  }
  return { ranges, hasDateTokens: tokens.length > 0 || DATE_LIKE_PATTERN.test(message) };
}

function sameDateRange(value: unknown, expected: { startDate: string; endDate: string }): boolean {
  return (
    isPlainObject(value) &&
    value.startDate === expected.startDate &&
    value.endDate === expected.endDate
  );
}

/**
 * Only date ranges stated by the user in this query turn may control the tool.
 * Gemini-supplied ranges are otherwise replaced with backend-derived defaults.
 * An incomplete/ambiguous explicit date request is deliberately sent as invalid
 * ranges so it cannot silently fall back to defaults.
 */
function resolveAnalyzeSalesCallArgs(
  args: unknown,
  userMessage: string,
  coverage: ReturnType<typeof calculateDatasetCoverage>
): unknown {
  const rawArgs = isPlainObject(args) ? { ...args } : {};
  const { ranges: explicitRanges, hasDateTokens } = extractExplicitDateRanges(userMessage);

  if (explicitRanges.length > 0) {
    const requestedBaseline = (rawArgs as Record<string, unknown>).baselinePeriod;
    const requestedCurrent = (rawArgs as Record<string, unknown>).currentPeriod;
    if (explicitRanges.length === 2) {
      return {
        ...rawArgs,
        baselinePeriod: explicitRanges[0],
        currentPeriod: explicitRanges[1],
      };
    }
    if (
      explicitRanges.length > 2 &&
      explicitRanges.some((range) => sameDateRange(requestedBaseline, range)) &&
      explicitRanges.some((range) => sameDateRange(requestedCurrent, range))
    ) {
      return rawArgs;
    }
    return {
      ...rawArgs,
      baselinePeriod: { startDate: "", endDate: "" },
      currentPeriod: { startDate: "", endDate: "" },
    };
  }

  if (hasDateTokens) {
    return {
      ...rawArgs,
      baselinePeriod: { startDate: "", endDate: "" },
      currentPeriod: { startDate: "", endDate: "" },
    };
  }

  const defaults = resolveDefaultSalesComparisonPeriods(coverage);
  return {
    ...rawArgs,
    baselinePeriod: defaults?.baselinePeriod ?? { startDate: "", endDate: "" },
    currentPeriod: defaults?.currentPeriod ?? { startDate: "", endDate: "" },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergeEvidence(
  target: EvidenceReferences,
  incoming: EvidenceReferences
): EvidenceReferences {
  const orderIds = new Set([...(target.orderIds ?? []), ...(incoming.orderIds ?? [])]);
  const customerIds = new Set([...(target.customerIds ?? []), ...(incoming.customerIds ?? [])]);
  const itemIds = new Set([...(target.itemIds ?? []), ...(incoming.itemIds ?? [])]);
  const dateRanges = [...(target.dateRanges ?? []), ...(incoming.dateRanges ?? [])];

  return {
    ...(orderIds.size > 0 ? { orderIds: [...orderIds] } : {}),
    ...(customerIds.size > 0 ? { customerIds: [...customerIds] } : {}),
    ...(itemIds.size > 0 ? { itemIds: [...itemIds] } : {}),
    ...(dateRanges.length > 0 ? { dateRanges } : {}),
  };
}

function buildDeterministicLimitSummary(
  toolCallsExecuted: number,
  maxToolCalls: number,
  traces: ToolExecutionTrace[],
  omittedCount: number,
  proposal?: CampaignProposal
): string {
  const lines: string[] = [
    `Investigation reached the maximum limit of ${toolCallsExecuted}/${maxToolCalls} deterministic tool attempts.`,
    "This is a deterministic summary generated without an additional Gemini request.",
  ];

  if (omittedCount > 0) {
    lines.push(
      `${omittedCount} additional requested tool call(s) were skipped to stay within the ${maxToolCalls}-call budget.`
    );
  }

  if (traces.length > 0) {
    lines.push("Executed tool summary:");
    for (const tr of traces) {
      if (tr.status === "success") {
        lines.push(`- ${tr.toolName}: ${tr.resultSummary ?? "completed"}`);
      } else {
        lines.push(`- ${tr.toolName}: error (${tr.error ?? "execution failed"})`);
      }
    }
  }

  if (proposal) {
    lines.push(
      `Validated campaign proposal ${proposal.proposalId} (${proposal.campaignId}) is ${proposal.status} (executed: false).`
    );
  }

  lines.push("Start a new investigation for a fresh 8-tool-call budget.");
  return lines.join("\n");
}

export async function runInvestigationTurn(
  deps: OrchestratorDeps,
  request: AgentQueryRequest
): Promise<AgentQueryResponse> {
  if (!request || typeof request.message !== "string" || request.message.trim().length === 0) {
    throw new OrchestratorError("INVALID_REQUEST", "message must be a non-empty string", 400);
  }

  const hasSessionId = request.sessionId !== undefined;
  const hasInvestigationId = request.investigationId !== undefined;
  const startNewInvestigation = request.newInvestigation === true;

  if (hasInvestigationId && !hasSessionId) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "investigationId requires sessionId",
      400
    );
  }
  if (hasInvestigationId && startNewInvestigation) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "Cannot specify both investigationId and newInvestigation: true",
      400
    );
  }
  if (hasSessionId && !hasInvestigationId && !startNewInvestigation) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "sessionId requires either investigationId to continue or newInvestigation: true to start a new investigation",
      400
    );
  }

  const nowFn = deps.now ?? (() => Date.now());
  const session = hasSessionId
    ? deps.sessionStore.requireSessionForOwner(request.sessionId!, deps.ownerUid)
    : deps.sessionStore.createSession(deps.ownerUid, deps.bundle.campaignRules);

  const investigation = hasInvestigationId
    ? deps.sessionStore.requireInvestigation(session.sessionId, request.investigationId!)
    : deps.sessionStore.createInvestigation(session.sessionId);

  if (
    investigation.status === "tool_limit_reached" ||
    investigation.toolCallsExecuted >= investigation.maxToolCalls
  ) {
    throw new SessionStoreError(
      "INVESTIGATION_TOOL_LIMIT_REACHED",
      `Investigation "${investigation.investigationId}" has reached its ${investigation.maxToolCalls}-tool-call limit. Start a new investigation for a fresh budget.`,
      409
    );
  }

  // Calculate once per request and reuse so every Gemini call in this
  // investigation receives the same backend-authoritative coverage context.
  const datasetCoverage = calculateDatasetCoverage(deps.bundle.sales);
  const systemInstruction = buildSystemInstructionWithDatasetCoverage(datasetCoverage);

  // Work on a cloned history so failed/incomplete exchanges are never committed.
  const workingContents: Content[] = structuredClone(
    investigation.conversationHistory
  ) as Content[];
  workingContents.push({
    role: "user",
    parts: [{ text: request.message }],
  });

  const turnTraces: ToolExecutionTrace[] = [];
  const diagnosticTurnId = crypto.randomUUID();
  const readOnlyToolResults = new Map<string, ToolExecutionResult>();
  const turnCampaignComparisons: CompareCampaignsOutput[] = [];
  const turnSalesAnalyses: AnalyzeSalesOutput[] = [];
  const executeTool = deps.executeTool ?? executeRegisteredTool;
  let turnEvidence: EvidenceReferences = {};
  let activeProposal: CampaignProposal | undefined = investigation.activeProposalId
    ? session.proposals.get(investigation.activeProposalId)
    : undefined;

  let generation = 0;
  while (true) {
    generation += 1;
    const geminiResult = await deps.geminiClient.generateContent({
      contents: workingContents,
      systemInstruction,
    });

    diagnosticLog({
      event: "generation",
      turnId: diagnosticTurnId,
      generation,
      functionCallCount: geminiResult.functionCalls.length,
    });
    for (const call of geminiResult.functionCalls) {
      diagnosticLog({
        event: "function_call",
        turnId: diagnosticTurnId,
        generation,
        functionName: typeof call.name === "string" ? call.name.slice(0, 128) : "[INVALID]",
        functionCallId: typeof call.id === "string" ? call.id.slice(0, 128) : null,
        arguments: sanitizeDiagnosticArgs(call.args),
      });
    }

    if (geminiResult.functionCalls.length === 0) {
      // Preserve candidateContent directly without reconstructing it (thoughtSignature safe)
      workingContents.push(geminiResult.candidateContent);
      deps.sessionStore.commitConversationHistory(
        session.sessionId,
        investigation.investigationId,
        workingContents
      );

      return {
        sessionId: session.sessionId,
        investigationId: investigation.investigationId,
        status: investigation.status,
        responseSource: "gemini_analysis",
        toolCallsExecuted: investigation.toolCallsExecuted,
        maxToolCalls: investigation.maxToolCalls,
        answer: geminiResult.text ?? "",
        evidence: turnEvidence,
        traces: turnTraces,
        campaignComparisons: turnCampaignComparisons,
        salesAnalyses: turnSalesAnalyses,
        ...(activeProposal ? { proposal: structuredClone(activeProposal) } : {}),
        budgetScope: deps.sessionStore.getBudgetScope(session.sessionId),
      };
    }

    // Validate every functionCall has a valid non-empty id and name before executing
    for (const call of geminiResult.functionCalls) {
      if (
        typeof call.id !== "string" ||
        call.id.trim().length === 0 ||
        typeof call.name !== "string" ||
        call.name.trim().length === 0
      ) {
        throw new GeminiClientError(
          "GEMINI_MALFORMED_FUNCTION_CALL",
          "Gemini function call must include a non-empty id and name",
          502
        );
      }
    }

    const remainingSlots = investigation.maxToolCalls - investigation.toolCallsExecuted;
    const callsToExecute = geminiResult.functionCalls.slice(0, remainingSlots);
    const omittedCount = geminiResult.functionCalls.length - callsToExecute.length;
    const functionResponseParts: Part[] = [];

    for (const call of callsToExecute) {
      const toolName = call.name!;
      const functionCallId = call.id!;
      let effectiveArgs: unknown = call.args;

      // Authoritative backend injection: Gemini can NEVER override campaignRules
      // or previouslyApprovedDiscountSpendPkr.
      if (toolName === "validateCampaign") {
        const rawObj = isPlainObject(call.args) ? { ...call.args } : {};
        effectiveArgs = {
          ...rawObj,
          campaignRules: structuredClone(session.activeRules),
          previouslyApprovedDiscountSpendPkr: session.sessionApprovedDiscountSpendPkr,
        };
      }
      if (toolName === "analyzeSales") {
        effectiveArgs = resolveAnalyzeSalesCallArgs(call.args, request.message, datasetCoverage);
      }

      diagnosticLog({
        event: "effective_arguments",
        turnId: diagnosticTurnId,
        generation,
        functionName: toolName.slice(0, 128),
        functionCallId: functionCallId.slice(0, 128),
        arguments: sanitizeDiagnosticArgs(effectiveArgs),
      });

      const canCache = READ_ONLY_CACHEABLE_TOOLS.has(toolName);
      const cacheKey = canCache ? readOnlyToolCacheKey(toolName, effectiveArgs) : null;
      const cachedResult = cacheKey === null ? undefined : readOnlyToolResults.get(cacheKey);
      let wasSuppressed = false;
      let execResult: ToolExecutionResult;
      if (cachedResult) {
        wasSuppressed = true;
        const timestamp = new Date(nowFn()).toISOString();
        const trace = session.tracer.record({
          toolName,
          status: "success",
          startedAt: timestamp,
          completedAt: timestamp,
          durationMs: 0,
          sanitizedArgs: sanitizeArgs(effectiveArgs),
          resultSummary: "Duplicate read-only request suppressed; prior result reused without executing the tool.",
          evidence: structuredClone(cachedResult.evidence),
        });
        execResult = {
          ...structuredClone(cachedResult),
          trace,
        };
      } else {
        execResult = executeTool(
          toolName,
          deps.bundle,
          effectiveArgs,
          session.tracer
        );
        if (cacheKey !== null && execResult.ok) {
          readOnlyToolResults.set(cacheKey, structuredClone(execResult));
        }
      }

      diagnosticLog({
        event: "tool_execution",
        turnId: diagnosticTurnId,
        generation,
        functionName: toolName.slice(0, 128),
        functionCallId: functionCallId.slice(0, 128),
        traceId: execResult.trace.traceId,
        outcome: wasSuppressed ? "suppressed" : execResult.ok ? "success" : "failure",
      });

      deps.sessionStore.recordToolAttempt(
        session.sessionId,
        investigation.investigationId,
        execResult.trace,
        execResult.evidence
      );

      turnTraces.push(structuredClone(execResult.trace));
      turnEvidence = mergeEvidence(turnEvidence, execResult.evidence);
      if (!wasSuppressed && toolName === "compareCampaigns" && execResult.ok && execResult.data) {
        turnCampaignComparisons.push(
          structuredClone(execResult.data as CompareCampaignsOutput)
        );
      }
      if (!wasSuppressed && toolName === "analyzeSales" && execResult.ok && execResult.data) {
        turnSalesAnalyses.push(structuredClone(execResult.data as AnalyzeSalesOutput));
      }

      // Proposal creation strictly from backend-verified validateCampaign output
      if (toolName === "validateCampaign" && execResult.ok && execResult.data) {
        const valOut = execResult.data as ValidateCampaignOutput;
        if (valOut.valid && valOut.recalculatedFinancials !== null) {
          const proposalId = `prop_${crypto.randomUUID()}`;
          deps.sessionStore.invalidatePendingProposals(
            session.sessionId,
            "Superseded by newly validated campaign proposal",
            proposalId
          );
          const rawTargetSegment = isPlainObject(effectiveArgs)
            ? effectiveArgs.targetSegment
            : undefined;
          const proposal: CampaignProposal = {
            proposalId,
            campaignId: valOut.campaignId,
            investigationId: investigation.investigationId,
            ...(typeof rawTargetSegment === "string"
              ? { targetSegment: rawTargetSegment as CampaignProposal["targetSegment"] }
              : {}),
            status: "PENDING_APPROVAL",
            executed: false,
            createdAt: new Date(nowFn()).toISOString(),
            assumptions: structuredClone(valOut.assumptionsUsed),
            validation: structuredClone(valOut),
            rulesSnapshot: structuredClone(session.activeRules),
            sessionApprovedSpendAtCreationPkr: session.sessionApprovedDiscountSpendPkr,
          };
          deps.sessionStore.storeProposal(session.sessionId, proposal);
          investigation.activeProposalId = proposal.proposalId;
          activeProposal = proposal;
        }
      }

      const responsePayload = execResult.ok
        ? formatToolResultForModel(toolName, execResult.data)
        : { error: execResult.error };

      functionResponseParts.push({
        functionResponse: {
          id: functionCallId,
          name: toolName,
          response: responsePayload,
        },
      });
    }

    // If the 8-call limit is now reached, stop immediately without another Gemini request.
    // Do not commit an unmatched/incomplete functionCall batch to conversation history.
    if (
      investigation.toolCallsExecuted >= investigation.maxToolCalls ||
      omittedCount > 0
    ) {
      investigation.status = "tool_limit_reached";
      return {
        sessionId: session.sessionId,
        investigationId: investigation.investigationId,
        status: "tool_limit_reached",
        responseSource: "deterministic_limit_summary",
        toolCallsExecuted: investigation.toolCallsExecuted,
        maxToolCalls: investigation.maxToolCalls,
        answer: buildDeterministicLimitSummary(
          investigation.toolCallsExecuted,
          investigation.maxToolCalls,
          turnTraces,
          omittedCount,
          activeProposal
        ),
        evidence: turnEvidence,
        traces: turnTraces,
        campaignComparisons: turnCampaignComparisons,
        salesAnalyses: turnSalesAnalyses,
        ...(activeProposal ? { proposal: structuredClone(activeProposal) } : {}),
        budgetScope: deps.sessionStore.getBudgetScope(session.sessionId),
      };
    }

    // Preserve exact candidateContent (including Gemini 3 thoughtSignature) + matching responses
    workingContents.push(geminiResult.candidateContent);
    workingContents.push({
      role: "user",
      parts: functionResponseParts,
    });
  }
}
