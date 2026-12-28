import type {
  AgentResponseSource,
  CampaignAssumptions,
  CampaignBasketItem,
  CampaignProposalSummary,
  CustomerSegmentName,
  DateRange,
  DiscountScope,
  EvidenceReferences,
  InvestigationStatus,
  ProposalFinancials,
  ProposalStatus,
  ToolExecutionTrace,
} from "../types";
import { SEGMENT_LABELS } from "../types";
import type {
  ChatMessage,
  PersistedWorkspace,
  StoredInvestigation,
} from "../types/investigation";

export const STORAGE_KEY = "dastarkhwan_investigation_workspace_v1";

/** Backend-enforced per-investigation cap. Each response confirms the actual maxToolCalls. */
export const BACKEND_MAX_TOOL_CALLS = 8;

export const INVESTIGATION_STATUS_LABELS: Record<InvestigationStatus, string> = {
  draft: "Draft",
  active: "Active",
  tool_limit_reached: "Limit reached",
};

const PROPOSAL_STATUSES: ReadonlySet<ProposalStatus> = new Set([
  "PROPOSED",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "INVALIDATED",
]);

const FINANCIAL_KEYS = [
  "derivedRedemptionCount",
  "grossRevenuePkr",
  "eligibleGrossRevenuePkr",
  "discountExpenditurePkr",
  "discountedRevenuePkr",
  "foodCostPkr",
  "contributionProfitPkr",
  "contributionMarginPct",
] as const;

function randomToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createLocalId(prefix: string): string {
  return `${prefix}_${randomToken()}`;
}

export function makeMessageId(role: "user" | "assistant"): string {
  return `msg_${role[0]}_${randomToken()}`;
}

export function makeInvestigationTitle(text: string): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= 56) return compact;
  return `${compact.slice(0, 55).trimEnd()}…`;
}

export function makeDraftInvestigation(): StoredInvestigation {
  return {
    localId: createLocalId("draft"),
    investigationId: null,
    title: "New investigation",
    status: "draft",
    toolCallsExecuted: 0,
    maxToolCalls: null,
    messages: [],
    traces: [],
    evidence: {},
  };
}

export function createEmptyWorkspace(): PersistedWorkspace {
  const draft = makeDraftInvestigation();
  return {
    sessionId: null,
    budgetScope: null,
    investigations: [draft],
    activeLocalId: draft.localId,
  };
}

export function mergeEvidence(
  target: EvidenceReferences,
  incoming: EvidenceReferences
): EvidenceReferences {
  const orderIds = [...new Set([...(target.orderIds ?? []), ...(incoming.orderIds ?? [])])];
  const customerIds = [...new Set([...(target.customerIds ?? []), ...(incoming.customerIds ?? [])])];
  const itemIds = [...new Set([...(target.itemIds ?? []), ...(incoming.itemIds ?? [])])];
  const dateRanges = [...(target.dateRanges ?? []), ...(incoming.dateRanges ?? [])];
  return {
    ...(orderIds.length > 0 ? { orderIds } : {}),
    ...(customerIds.length > 0 ? { customerIds } : {}),
    ...(itemIds.length > 0 ? { itemIds } : {}),
    ...(dateRanges.length > 0 ? { dateRanges } : {}),
  };
}

export function hasInvestigationContent(inv: StoredInvestigation): boolean {
  return inv.investigationId !== null || inv.messages.length > 0 || inv.toolCallsExecuted > 0;
}

export function findReusableDraft(workspace: PersistedWorkspace): StoredInvestigation | undefined {
  return workspace.investigations.find(
    (inv) =>
      inv.investigationId === null &&
      inv.messages.length === 0 &&
      inv.toolCallsExecuted === 0
  );
}

function getSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function normalizeDateRange(value: unknown): DateRange | null {
  if (
    !isRecord(value) ||
    typeof value.startDate !== "string" ||
    typeof value.endDate !== "string"
  ) {
    return null;
  }
  return { startDate: value.startDate, endDate: value.endDate };
}

function normalizeEvidence(value: unknown): EvidenceReferences {
  if (!isRecord(value)) return {};
  const result: EvidenceReferences = {};
  const orderIds = isStringArray(value.orderIds) ? value.orderIds : [];
  const customerIds = isStringArray(value.customerIds) ? value.customerIds : [];
  const itemIds = isStringArray(value.itemIds) ? value.itemIds : [];
  const dateRanges = Array.isArray(value.dateRanges)
    ? value.dateRanges
        .map((range) => normalizeDateRange(range))
        .filter((range): range is DateRange => range !== null)
    : [];
  if (orderIds.length > 0) result.orderIds = orderIds;
  if (customerIds.length > 0) result.customerIds = customerIds;
  if (itemIds.length > 0) result.itemIds = itemIds;
  if (dateRanges.length > 0) result.dateRanges = dateRanges;
  return result;
}

function normalizeTrace(value: unknown): ToolExecutionTrace | null {
  if (!isRecord(value)) return null;
  if (typeof value.traceId !== "string" || value.traceId.trim().length === 0) return null;
  if (typeof value.toolName !== "string" || value.toolName.trim().length === 0) return null;
  if (value.status !== "success" && value.status !== "error") return null;
  const durationMs =
    isFiniteNumber(value.durationMs) && value.durationMs >= 0 ? value.durationMs : 0;
  const trace: ToolExecutionTrace = {
    traceId: value.traceId,
    toolName: value.toolName,
    status: value.status,
    startedAt: typeof value.startedAt === "string" ? value.startedAt : "",
    completedAt: typeof value.completedAt === "string" ? value.completedAt : "",
    durationMs,
    sanitizedArgs: value.sanitizedArgs ?? {},
  };
  if (typeof value.resultSummary === "string") trace.resultSummary = value.resultSummary;
  if (typeof value.error === "string") trace.error = value.error;
  if (isRecord(value.evidence)) trace.evidence = normalizeEvidence(value.evidence);
  return trace;
}

function normalizeDiscountScope(value: unknown): DiscountScope | null {
  if (!isRecord(value) || !Array.isArray(value.basketItems)) return null;
  const basketItems: CampaignBasketItem[] = [];
  for (const entry of value.basketItems) {
    if (
      !isRecord(entry) ||
      typeof entry.item_id !== "string" ||
      !isFiniteNumber(entry.quantity)
    ) {
      return null;
    }
    basketItems.push({ item_id: entry.item_id, quantity: entry.quantity });
  }
  if (value.type === "full_basket") {
    return { type: "full_basket", basketItems };
  }
  if (value.type === "selected_items" && isStringArray(value.itemIds)) {
    return { type: "selected_items", itemIds: value.itemIds, basketItems };
  }
  if (value.type === "category" && isStringArray(value.categories)) {
    return { type: "category", categories: value.categories, basketItems };
  }
  return null;
}

function normalizeAssumptions(value: unknown): CampaignAssumptions | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !isFiniteNumber(value.eligibleCustomerCount) ||
    !isFiniteNumber(value.expectedRedemptionRate) ||
    !isFiniteNumber(value.discountPct) ||
    typeof value.channel !== "string" ||
    !isStringArray(value.scheduledDays) ||
    typeof value.referenceDate !== "string"
  ) {
    return undefined;
  }
  const discountScope = normalizeDiscountScope(value.discountScope);
  if (!discountScope) return undefined;
  const assumptions: CampaignAssumptions = {
    eligibleCustomerCount: value.eligibleCustomerCount,
    expectedRedemptionRate: value.expectedRedemptionRate,
    discountPct: value.discountPct,
    discountScope,
    channel: value.channel,
    scheduledDays: value.scheduledDays,
    referenceDate: value.referenceDate,
  };
  if (value.simulationPeriod !== undefined) {
    const period = normalizeDateRange(value.simulationPeriod);
    if (!period) return undefined;
    assumptions.simulationPeriod = period;
  }
  return assumptions;
}

function normalizeValidation(
  value: unknown
): CampaignProposalSummary["validation"] | undefined {
  if (!isRecord(value) || typeof value.valid !== "boolean") return undefined;
  const source = value.eligibleCustomerCountSource;
  if (
    source !== undefined &&
    source !== "verified_segment" &&
    source !== "explicit_assumption"
  ) {
    return undefined;
  }
  let financials: ProposalFinancials | null;
  if (value.recalculatedFinancials === null) {
    financials = null;
  } else if (isRecord(value.recalculatedFinancials)) {
    const rawFinancials = value.recalculatedFinancials;
    const hasAllNumbers = FINANCIAL_KEYS.every((key) =>
      isFiniteNumber(rawFinancials[key])
    );
    if (!hasAllNumbers || typeof rawFinancials.zeroDenominatorFlagged !== "boolean") {
      return undefined;
    }
    financials = rawFinancials as unknown as ProposalFinancials;
  } else {
    return undefined;
  }
  return {
    valid: value.valid,
    ...(source !== undefined ? { eligibleCustomerCountSource: source } : {}),
    recalculatedFinancials: financials,
  };
}

function normalizeProposal(value: unknown): CampaignProposalSummary | undefined {
  if (!isRecord(value)) return undefined;
  if (
    typeof value.proposalId !== "string" ||
    value.proposalId.trim().length === 0 ||
    typeof value.campaignId !== "string" ||
    value.campaignId.trim().length === 0 ||
    typeof value.status !== "string" ||
    !PROPOSAL_STATUSES.has(value.status as ProposalStatus) ||
    typeof value.createdAt !== "string"
  ) {
    return undefined;
  }
  const proposal: CampaignProposalSummary = {
    proposalId: value.proposalId,
    campaignId: value.campaignId,
    investigationId: typeof value.investigationId === "string" ? value.investigationId : "",
    status: value.status as ProposalStatus,
    executed: false,
    createdAt: value.createdAt,
  };
  if (
    typeof value.targetSegment === "string" &&
    Object.prototype.hasOwnProperty.call(SEGMENT_LABELS, value.targetSegment)
  ) {
    proposal.targetSegment = value.targetSegment as CustomerSegmentName;
  }
  const assumptions = normalizeAssumptions(value.assumptions);
  if (assumptions) proposal.assumptions = assumptions;
  const validation = normalizeValidation(value.validation);
  if (validation) proposal.validation = validation;
  return proposal;
}

function normalizeMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.trim().length === 0) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  if (typeof value.text !== "string") return null;
  const message: ChatMessage = {
    id: value.id,
    role: value.role,
    text: value.text,
    timestamp: typeof value.timestamp === "string" ? value.timestamp : "",
  };
  if (
    value.responseSource === "gemini_analysis" ||
    value.responseSource === "deterministic_limit_summary"
  ) {
    message.responseSource = value.responseSource as AgentResponseSource;
  }
  if (isFiniteNumber(value.toolCallsExecuted) && value.toolCallsExecuted >= 0) {
    message.toolCallsExecuted = Math.floor(value.toolCallsExecuted);
  }
  if (isFiniteNumber(value.maxToolCalls) && value.maxToolCalls > 0) {
    message.maxToolCalls = Math.floor(value.maxToolCalls);
  }
  if (isRecord(value.evidence)) message.evidence = normalizeEvidence(value.evidence);
  if (Array.isArray(value.traces)) {
    message.traces = value.traces
      .map((trace) => normalizeTrace(trace))
      .filter((trace): trace is ToolExecutionTrace => trace !== null);
  }
  const proposal = normalizeProposal(value.proposal);
  if (proposal) message.proposal = proposal;
  return message;
}

function normalizeInvestigation(value: unknown): StoredInvestigation | null {
  if (!isRecord(value)) return null;
  const investigationId =
    typeof value.investigationId === "string" && value.investigationId.trim().length > 0
      ? value.investigationId
      : null;
  const messages = Array.isArray(value.messages)
    ? value.messages
        .map((message) => normalizeMessage(message))
        .filter((message): message is ChatMessage => message !== null)
    : [];
  const traces = Array.isArray(value.traces)
    ? value.traces
        .map((trace) => normalizeTrace(trace))
        .filter((trace): trace is ToolExecutionTrace => trace !== null)
    : [];
  const toolCallsExecuted =
    isFiniteNumber(value.toolCallsExecuted) && value.toolCallsExecuted >= 0
      ? Math.floor(value.toolCallsExecuted)
      : 0;
  const isEmptyDraft =
    investigationId === null && messages.length === 0 && toolCallsExecuted === 0;
  const rawMax = value.maxToolCalls;
  const maxToolCalls =
    !isEmptyDraft && isFiniteNumber(rawMax) && rawMax > 0 ? Math.floor(rawMax) : null;

  let status: InvestigationStatus;
  if (isEmptyDraft) {
    status = "draft";
  } else if (value.status === "tool_limit_reached") {
    status = "tool_limit_reached";
  } else if (investigationId !== null) {
    status = "active";
  } else {
    status = "draft";
  }

  const firstUserMessage = messages.find((message) => message.role === "user");
  const title =
    typeof value.title === "string" && value.title.trim().length > 0
      ? value.title
      : firstUserMessage
        ? makeInvestigationTitle(firstUserMessage.text)
        : "New investigation";

  const investigation: StoredInvestigation = {
    localId:
      typeof value.localId === "string" && value.localId.trim().length > 0
        ? value.localId
        : createLocalId("draft"),
    investigationId,
    title,
    status,
    toolCallsExecuted: isEmptyDraft ? 0 : toolCallsExecuted,
    maxToolCalls,
    messages,
    traces,
    evidence: normalizeEvidence(value.evidence),
  };
  const proposal = normalizeProposal(value.proposal);
  if (proposal) investigation.proposal = proposal;
  return investigation;
}

function normalizeBudgetScope(value: unknown): PersistedWorkspace["budgetScope"] {
  if (!isRecord(value)) return null;
  if (
    value.scope !== "session_in_memory_only" ||
    !isFiniteNumber(value.sessionApprovedDiscountSpendPkr) ||
    !isFiniteNumber(value.monthlyBudgetLimitPkr) ||
    typeof value.note !== "string"
  ) {
    return null;
  }
  return {
    scope: "session_in_memory_only",
    sessionApprovedDiscountSpendPkr: value.sessionApprovedDiscountSpendPkr,
    monthlyBudgetLimitPkr: value.monthlyBudgetLimitPkr,
    note: value.note,
  };
}

function normalizeWorkspace(value: unknown): PersistedWorkspace | null {
  if (!isRecord(value) || !Array.isArray(value.investigations)) return null;
  const investigations: StoredInvestigation[] = [];
  const seenIds = new Set<string>();
  for (const rawInvestigation of value.investigations) {
    const investigation = normalizeInvestigation(rawInvestigation);
    if (!investigation) continue;
    if (seenIds.has(investigation.localId)) {
      investigation.localId = createLocalId("draft");
    }
    seenIds.add(investigation.localId);
    investigations.push(investigation);
  }
  if (investigations.length === 0) return null;

  const activeLocalId =
    typeof value.activeLocalId === "string" &&
    investigations.some((investigation) => investigation.localId === value.activeLocalId)
      ? value.activeLocalId
      : investigations[0].localId;
  const sessionId =
    typeof value.sessionId === "string" && value.sessionId.trim().length > 0
      ? value.sessionId
      : null;

  return {
    sessionId,
    budgetScope: normalizeBudgetScope(value.budgetScope),
    investigations,
    activeLocalId,
  };
}

export function loadWorkspace(storage: Storage | null = getSessionStorage()): PersistedWorkspace {
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const normalized = normalizeWorkspace(JSON.parse(raw) as unknown);
        if (normalized) return normalized;
      }
    } catch {
      // Malformed or unavailable sessionStorage falls back to a clean workspace.
    }
  }
  return createEmptyWorkspace();
}

export function saveWorkspace(
  workspace: PersistedWorkspace,
  storage: Storage | null = getSessionStorage()
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    return true;
  } catch {
    return false;
  }
}
