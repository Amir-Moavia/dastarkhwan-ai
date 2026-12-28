import type {
  AgentQueryRequest,
  AgentQueryResponse,
  CampaignRules,
  Customer,
  DashboardData,
  EvidenceReferences,
  MenuItem,
  SaleOrder,
} from "../types";

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const errObj =
      body && typeof body === "object" && "error" in body
        ? (body as { error?: unknown }).error
        : undefined;
    if (errObj && typeof errObj === "object" && "message" in errObj) {
      const typed = errObj as { code?: string; message?: string };
      throw new ApiError(
        typed.message || "The backend returned an error.",
        res.status,
        typed.code
      );
    }
    throw new ApiError(
      typeof errObj === "string"
        ? errObj
        : `Request failed with status ${res.status}.`,
      res.status
    );
  }

  return body as T;
}

export async function fetchDashboardData(signal?: AbortSignal): Promise<DashboardData> {
  const [customers, sales, menu, campaignRules] = await Promise.all([
    fetchJson<{ count: number; data: Customer[] }>("/api/customers", { signal }),
    fetchJson<{ count: number; data: SaleOrder[] }>("/api/sales", { signal }),
    fetchJson<{ count: number; data: MenuItem[] }>("/api/menu", { signal }),
    fetchJson<{ data: CampaignRules }>("/api/campaign-rules", { signal }),
  ]);

  return {
    customers: customers.data,
    sales: sales.data,
    menu: menu.data,
    campaignRules: campaignRules.data,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isEvidenceReferences(value: unknown): value is EvidenceReferences {
  if (!isRecord(value)) return false;
  if (value.orderIds !== undefined && !isStringArray(value.orderIds)) return false;
  if (value.customerIds !== undefined && !isStringArray(value.customerIds)) return false;
  if (value.itemIds !== undefined && !isStringArray(value.itemIds)) return false;
  if (value.dateRanges !== undefined) {
    if (
      !Array.isArray(value.dateRanges) ||
      !value.dateRanges.every(
        (range) =>
          isRecord(range) &&
          typeof range.startDate === "string" &&
          typeof range.endDate === "string"
      )
    ) {
      return false;
    }
  }
  return true;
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
    (value.evidence === undefined || isEvidenceReferences(value.evidence))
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
  if (!isEvidenceReferences(body.evidence)) throw invalid();
  if (!Array.isArray(body.traces) || !body.traces.every(isToolExecutionTrace)) {
    throw invalid();
  }
  if (body.proposal !== undefined) {
    if (
      !isRecord(body.proposal) ||
      !isNonEmptyString(body.proposal.proposalId) ||
      !isNonEmptyString(body.proposal.campaignId) ||
      typeof body.proposal.status !== "string"
    ) {
      throw invalid();
    }
  }
  if (
    !isRecord(body.budgetScope) ||
    body.budgetScope.scope !== "session_in_memory_only" ||
    !isFiniteNumber(body.budgetScope.sessionApprovedDiscountSpendPkr) ||
    !isFiniteNumber(body.budgetScope.monthlyBudgetLimitPkr) ||
    typeof body.budgetScope.note !== "string"
  ) {
    throw invalid();
  }

  return body as unknown as AgentQueryResponse;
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
