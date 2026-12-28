import crypto from "node:crypto";
import type { Content, Part } from "@google/genai";
import type { DatasetBundle } from "../types/data.js";
import type {
  AgentQueryRequest,
  AgentQueryResponse,
  CampaignProposal,
  CompareCampaignsOutput,
  EvidenceReferences,
  ValidateCampaignOutput,
} from "../types/agent.js";
import { executeRegisteredTool } from "../tools/registry.js";
import { calculateDatasetCoverage } from "../services/datasetCoverage.js";
import type { ToolExecutionTrace } from "./executionTrace.js";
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
  bundle: DatasetBundle;
  geminiClient: GeminiClient;
  sessionStore: SessionStore;
  now?: () => number;
  executeTool?: typeof executeRegisteredTool;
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
    ? deps.sessionStore.requireSession(request.sessionId!)
    : deps.sessionStore.createSession(deps.bundle.campaignRules);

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
  const turnCampaignComparisons: CompareCampaignsOutput[] = [];
  const executeTool = deps.executeTool ?? executeRegisteredTool;
  let turnEvidence: EvidenceReferences = {};
  let activeProposal: CampaignProposal | undefined = investigation.activeProposalId
    ? session.proposals.get(investigation.activeProposalId)
    : undefined;

  while (true) {
    const geminiResult = await deps.geminiClient.generateContent({
      contents: workingContents,
      systemInstruction,
    });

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
      let effectiveArgs: unknown = call.args;

      // Authoritative backend injection: Gemini can NEVER override campaignRules
      // or previouslyApprovedDiscountSpendPkr.
      if (call.name === "validateCampaign") {
        const rawObj = isPlainObject(call.args) ? { ...call.args } : {};
        effectiveArgs = {
          ...rawObj,
          campaignRules: structuredClone(session.activeRules),
          previouslyApprovedDiscountSpendPkr: session.sessionApprovedDiscountSpendPkr,
        };
      }

      const execResult = executeTool(
        call.name!,
        deps.bundle,
        effectiveArgs,
        session.tracer
      );

      deps.sessionStore.recordToolAttempt(
        session.sessionId,
        investigation.investigationId,
        execResult.trace,
        execResult.evidence
      );

      turnTraces.push(structuredClone(execResult.trace));
      turnEvidence = mergeEvidence(turnEvidence, execResult.evidence);
      if (call.name === "compareCampaigns" && execResult.ok && execResult.data) {
        turnCampaignComparisons.push(
          structuredClone(execResult.data as CompareCampaignsOutput)
        );
      }

      // Proposal creation strictly from backend-verified validateCampaign output
      if (call.name === "validateCampaign" && execResult.ok && execResult.data) {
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
        ? formatToolResultForModel(call.name!, execResult.data)
        : { error: execResult.error };

      functionResponseParts.push({
        functionResponse: {
          id: call.id,
          name: call.name,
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
