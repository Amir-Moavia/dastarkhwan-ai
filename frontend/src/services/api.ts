import type {
  AgentApproveRequest,
  AgentApproveResponse,
  AgentConstraintsResponse,
  AgentQueryRequest,
  AgentQueryResponse,
  AgentRejectRequest,
  AgentRejectResponse,
  AnalyzeSalesOutput,
  BudgetScopeInfo,
  CompareCampaignsOutput,
  CampaignProposal,
  CampaignRules,
  Customer,
  EvidenceReferences,
  MenuItem,
  SaleOrder,
  ValidationViolation,
} from "../types";
import {
  isFiniteNumber,
  isNonEmptyString,
  isRecord,
  parseBudgetScopeInfo,
  parseCampaignRules,
  parseCampaignProposal,
  parseCompareCampaignsOutput,
  parseAnalyzeSalesOutput,
  parseEvidenceReferences,
  parseValidationViolation,
} from "../utils/campaignContract";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export interface ApiErrorOptions {
  code?: string;
  violations?: ValidationViolation[];
  proposal?: CampaignProposal;
  budgetScope?: BudgetScopeInfo;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly violations?: ValidationViolation[];
  readonly proposal?: CampaignProposal;
  readonly budgetScope?: BudgetScopeInfo;

  constructor(message: string, status: number, codeOrOptions?: string | ApiErrorOptions) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    const options =
      typeof codeOrOptions === "string" ? { code: codeOrOptions } : codeOrOptions;
    this.code = options?.code;
    this.violations = options?.violations;
    this.proposal = options?.proposal;
    this.budgetScope = options?.budgetScope;
  }
}

export type ApiIdTokenProvider = () => Promise<string>;

let apiIdTokenProvider: ApiIdTokenProvider | null = null;

export function configureApiIdTokenProvider(provider: ApiIdTokenProvider | null): void {
  apiIdTokenProvider = provider;
}

function parseValidationViolations(value: unknown): ValidationViolation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const violations: ValidationViolation[] = [];
  for (const item of value) {
    const violation = parseValidationViolation(item);
    if (!violation) return undefined;
    violations.push(violation);
  }
  return violations;
}

function parseErrorBody(
  body: unknown,
  status: number
): {
  message: string;
  code?: string;
  violations?: ValidationViolation[];
  proposal?: CampaignProposal;
  budgetScope?: BudgetScopeInfo;
} {
  const record = isRecord(body) ? body : null;
  const rawError = record && "error" in record ? record.error : undefined;
  const errorRecord = isRecord(rawError) ? rawError : null;

  let message = `Request failed with status ${status}.`;
  if (errorRecord) {
    if ("message" in errorRecord) {
      message =
        typeof errorRecord.message === "string" && errorRecord.message.length > 0
          ? errorRecord.message
          : "The backend returned an error.";
    }
  } else if (typeof rawError === "string" && rawError.length > 0) {
    message = rawError;
  } else if (record && typeof record.message === "string" && record.message.length > 0) {
    message = record.message;
  }

  let code: string | undefined;
  if (errorRecord && typeof errorRecord.code === "string" && errorRecord.code.length > 0) {
    code = errorRecord.code;
  } else if (record && typeof record.code === "string" && record.code.length > 0) {
    code = record.code;
  }

  const rawViolations =
    errorRecord && "violations" in errorRecord
      ? errorRecord.violations
      : record && "violations" in record
        ? record.violations
        : undefined;
  const violations = parseValidationViolations(rawViolations);
  const proposal = record ? parseCampaignProposal(record.proposal) ?? undefined : undefined;
  const budgetScope = record ? parseBudgetScopeInfo(record.budgetScope) ?? undefined : undefined;

  return {
    message,
    code,
    violations,
    proposal,
    budgetScope,
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  if (!apiIdTokenProvider) {
    throw new Error("Firebase Authentication is not initialized.");
  }
  if (init?.signal?.aborted) {
    throw new DOMException("The request was aborted.", "AbortError");
  }
  const token = await apiIdTokenProvider();
  if (init?.signal?.aborted) {
    throw new DOMException("The request was aborted.", "AbortError");
  }
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(`${API_BASE_URL}${url}`, { ...init, headers });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const parsed = parseErrorBody(body, res.status);
    throw new ApiError(parsed.message, res.status, {
      code: parsed.code,
      violations: parsed.violations,
      proposal: parsed.proposal,
      budgetScope: parsed.budgetScope,
    });
  }

  return body as T;
}

export async function fetchCustomers(signal?: AbortSignal): Promise<Customer[]> {
  const response = await fetchJson<{ count: number; data: Customer[] }>(
    "/api/customers",
    { signal }
  );
  return response.data;
}

export async function fetchSales(signal?: AbortSignal): Promise<SaleOrder[]> {
  const response = await fetchJson<{ count: number; data: SaleOrder[] }>("/api/sales", {
    signal,
  });
  return response.data;
}

export async function fetchMenu(signal?: AbortSignal): Promise<MenuItem[]> {
  const response = await fetchJson<{ count: number; data: MenuItem[] }>("/api/menu", {
    signal,
  });
  return response.data;
}

export async function fetchCampaignRules(signal?: AbortSignal): Promise<CampaignRules> {
  const response = await fetchJson<{ data: CampaignRules }>("/api/campaign-rules", {
    signal,
  });
  return response.data;
}

function isToolExecutionTrace(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.traceId) &&
    isNonEmptyString(value.toolName) &&
    (value.status === "success" || value.status === "error") &&
    typeof value.startedAt === "string" &&
    typeof value.completedAt === "string" &&
    isFiniteNumber(value.durationMs) &&
    value.durationMs >= 0 &&
    "sanitizedArgs" in value &&
    (value.resultSummary === undefined || typeof value.resultSummary === "string") &&
    (value.error === undefined || typeof value.error === "string") &&
    (value.evidence === undefined || parseEvidenceReferences(value.evidence) !== null)
  );
}

function assertAgentQueryResponse(body: unknown): AgentQueryResponse {
  const invalid = () =>
    new ApiError(
      "The backend returned an unexpected agent response. Check the API integration.",
      502,
      "INVALID_RESPONSE"
    );

  if (!isRecord(body)) throw invalid();
  if (!isNonEmptyString(body.sessionId) || !isNonEmptyString(body.investigationId)) {
    throw invalid();
  }
  if (body.status !== "active" && body.status !== "tool_limit_reached") {
    throw invalid();
  }
  if (
    body.responseSource !== "gemini_analysis" &&
    body.responseSource !== "deterministic_limit_summary"
  ) {
    throw invalid();
  }
  if (
    !isFiniteNumber(body.toolCallsExecuted) ||
    body.toolCallsExecuted < 0 ||
    !isFiniteNumber(body.maxToolCalls) ||
    body.maxToolCalls <= 0
  ) {
    throw invalid();
  }
  if (typeof body.answer !== "string") throw invalid();
  if (parseEvidenceReferences(body.evidence) === null) throw invalid();
  if (!Array.isArray(body.traces) || !body.traces.every(isToolExecutionTrace)) {
    throw invalid();
  }
  if (body.proposal !== undefined && parseCampaignProposal(body.proposal) === null) {
    throw invalid();
  }
  let campaignComparisons: CompareCampaignsOutput[] = [];
  if (body.campaignComparisons !== undefined) {
    if (!Array.isArray(body.campaignComparisons)) throw invalid();
    for (const comparison of body.campaignComparisons) {
      const parsedComparison = parseCompareCampaignsOutput(comparison);
      if (!parsedComparison) throw invalid();
      campaignComparisons.push(parsedComparison);
    }
  }
  let salesAnalyses: AnalyzeSalesOutput[] = [];
  if (body.salesAnalyses !== undefined) {
    if (!Array.isArray(body.salesAnalyses)) throw invalid();
    for (const analysis of body.salesAnalyses) {
      const parsedAnalysis = parseAnalyzeSalesOutput(analysis);
      if (!parsedAnalysis) throw invalid();
      salesAnalyses.push(parsedAnalysis);
    }
  }
  if (parseBudgetScopeInfo(body.budgetScope) === null) {
    throw invalid();
  }

  return { ...body, campaignComparisons, salesAnalyses } as unknown as AgentQueryResponse;
}

function assertAgentApproveResponse(body: unknown): AgentApproveResponse {
  const invalid = () =>
    new ApiError(
      "The backend returned an unexpected approval response. Check the API integration.",
      502,
      "INVALID_RESPONSE"
    );

  if (
    !isRecord(body) ||
    !isNonEmptyString(body.sessionId) ||
    parseCampaignProposal(body.proposal) === null ||
    typeof body.idempotent !== "boolean" ||
    body.executed !== false ||
    parseBudgetScopeInfo(body.budgetScope) === null
  ) {
    throw invalid();
  }

  return body as unknown as AgentApproveResponse;
}

function assertAgentRejectResponse(body: unknown): AgentRejectResponse {
  const invalid = () =>
    new ApiError(
      "The backend returned an unexpected rejection response. Check the API integration.",
      502,
      "INVALID_RESPONSE"
    );

  if (
    !isRecord(body) ||
    !isNonEmptyString(body.sessionId) ||
    parseCampaignProposal(body.proposal) === null ||
    body.executed !== false ||
    parseBudgetScopeInfo(body.budgetScope) === null
  ) {
    throw invalid();
  }

  return body as unknown as AgentRejectResponse;
}

export async function postAgentQuery(
  payload: AgentQueryRequest,
  signal?: AbortSignal
): Promise<AgentQueryResponse> {
  const body = await fetchJson<unknown>("/api/agent/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  return assertAgentQueryResponse(body);
}

export async function postAgentApprove(
  sessionId: string,
  proposalId: string
): Promise<AgentApproveResponse> {
  const payload: AgentApproveRequest = { sessionId, proposalId };
  const body = await fetchJson<unknown>("/api/agent/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return assertAgentApproveResponse(body);
}

export async function postAgentReject(
  sessionId: string,
  proposalId: string,
  feedback: string
): Promise<AgentRejectResponse> {
  const payload: AgentRejectRequest = { sessionId, proposalId, feedback: feedback.trim() };
  const body = await fetchJson<unknown>("/api/agent/reject", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return assertAgentRejectResponse(body);
}

export async function postAgentConstraints(
  sessionId: string,
  campaignRules: CampaignRules
): Promise<AgentConstraintsResponse> {
  const body = await fetchJson<unknown>("/api/agent/constraints", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, campaignRules }),
  });
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.sessionId) ||
    body.sessionId !== sessionId ||
    parseCampaignRules(body.activeRules) === null ||
    !Array.isArray(body.invalidatedProposals) ||
    !body.invalidatedProposals.every((proposal) => parseCampaignProposal(proposal) !== null) ||
    parseBudgetScopeInfo(body.budgetScope) === null
  ) {
    throw new ApiError(
      "The backend returned an unexpected campaign-constraints response.",
      502,
      "INVALID_RESPONSE"
    );
  }
  return {
    sessionId: body.sessionId,
    activeRules: parseCampaignRules(body.activeRules)!,
    invalidatedProposals: body.invalidatedProposals.map(
      (proposal) => parseCampaignProposal(proposal)!
    ),
    budgetScope: parseBudgetScopeInfo(body.budgetScope)!,
  };
}
