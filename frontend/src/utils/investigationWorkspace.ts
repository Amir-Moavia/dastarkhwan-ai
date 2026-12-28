import type {
  AgentQueryResponse,
  AgentConstraintsResponse,
  AgentResponseSource,
  AnalyzeSalesOutput,
  BudgetScopeInfo,
  CampaignProposal,
  CompareCampaignsOutput,
  DateRange,
  EvidenceReferences,
  InvestigationStatus,
  ToolExecutionTrace,
} from "../types";
import type {
  ChatMessage,
  PersistedWorkspace,
  StoredInvestigation,
} from "../types/investigation";
import {
  parseBudgetScopeInfo,
  parseCampaignRules,
  parseCampaignProposal,
  parseCompareCampaignsOutput,
  parseAnalyzeSalesOutput,
} from "./campaignContract";

export const STORAGE_KEY = "dastarkhwan_investigation_workspace_v1";

/** Mirrors the backend's session-wide invalidation reason when a newer proposal is created. */
export const SUPERSEDED_PROPOSAL_REASON =
  "Superseded by newly validated campaign proposal";

/** Backend-enforced per-investigation cap. Each response confirms the actual maxToolCalls. */
export const BACKEND_MAX_TOOL_CALLS = 8;

export const INVESTIGATION_STATUS_LABELS: Record<InvestigationStatus, string> = {
  draft: "Draft",
  active: "Active",
  tool_limit_reached: "Limit reached",
};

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
    campaignRulesSnapshot: null,
    budgetScope: null,
    investigations: [draft],
    activeLocalId: draft.localId,
  };
}

/** Session-scoped rules never cross a workspace session transition. */
export function clearRulesWhenSessionChanges(
  current: PersistedWorkspace,
  next: PersistedWorkspace
): PersistedWorkspace {
  return next.sessionId === current.sessionId
    ? next
    : { ...next, campaignRulesSnapshot: null };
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

function proposalTimestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function proposalMetadataScore(proposal: CampaignProposal): number {
  let score = 0;
  if (proposal.decidedAt !== undefined) score += 1;
  if (proposal.rejectionFeedback !== undefined) score += 1;
  if (proposal.invalidationReason !== undefined) score += 1;
  if (proposal.supersededByProposalId !== undefined) score += 1;
  if (proposal.status !== "PENDING_APPROVAL" && proposal.status !== "PROPOSED") score += 1;
  return score;
}

function preferProposalSnapshot(
  candidate: CampaignProposal,
  existing: CampaignProposal
): boolean {
  const candidateDecided = candidate.decidedAt ? proposalTimestamp(candidate.decidedAt) : NaN;
  const existingDecided = existing.decidedAt ? proposalTimestamp(existing.decidedAt) : NaN;
  const candidateHasDecided = Number.isFinite(candidateDecided);
  const existingHasDecided = Number.isFinite(existingDecided);
  if (candidateHasDecided !== existingHasDecided) return candidateHasDecided;
  if (candidateHasDecided && existingHasDecided && candidateDecided !== existingDecided) {
    return candidateDecided > existingDecided;
  }
  const candidateMetadata = proposalMetadataScore(candidate);
  const existingMetadata = proposalMetadataScore(existing);
  if (candidateMetadata !== existingMetadata) return candidateMetadata > existingMetadata;
  return proposalTimestamp(candidate.createdAt) >= proposalTimestamp(existing.createdAt);
}

export function getWorkspaceProposals(workspace: PersistedWorkspace): CampaignProposal[] {
  const proposals = new Map<string, { proposal: CampaignProposal; order: number }>();
  let order = 0;

  const consider = (proposal: CampaignProposal | undefined) => {
    if (!proposal) return;
    const existing = proposals.get(proposal.proposalId);
    if (!existing) {
      proposals.set(proposal.proposalId, { proposal, order: order++ });
      return;
    }
    if (preferProposalSnapshot(proposal, existing.proposal)) {
      proposals.set(proposal.proposalId, { proposal, order: existing.order });
    }
  };

  for (const investigation of workspace.investigations) {
    consider(investigation.proposal);
    for (const message of investigation.messages) {
      consider(message.proposal);
    }
  }

  return [...proposals.values()]
    .sort((a, b) => {
      const createdDiff =
        proposalTimestamp(b.proposal.createdAt) - proposalTimestamp(a.proposal.createdAt);
      if (createdDiff !== 0) return createdDiff;
      return b.order - a.order;
    })
    .map((entry) => entry.proposal);
}

/**
 * Applies an authoritative backend proposal snapshot (for example an approval,
 * rejection, or 409 revalidation response) and an optional authoritative budget
 * scope to every copy retained in the workspace.
 */
export function applyProposalUpdateToWorkspace(
  workspace: PersistedWorkspace,
  proposal: CampaignProposal,
  budgetScope?: BudgetScopeInfo | null
): PersistedWorkspace {
  const investigations = workspace.investigations.map((investigation) => {
    let changed = false;
    const messages = investigation.messages.map((message) => {
      if (message.proposal?.proposalId !== proposal.proposalId) return message;
      changed = true;
      return { ...message, proposal };
    });
    let next = changed ? { ...investigation, messages } : investigation;
    if (investigation.proposal?.proposalId === proposal.proposalId) {
      changed = true;
      next = { ...next, proposal };
    }
    return changed ? next : investigation;
  });

  return {
    ...workspace,
    ...(budgetScope !== undefined ? { budgetScope } : {}),
    investigations,
  };
}

/** Applies one successful constraints response atomically, only to its session. */
export function applyConstraintsResponseToWorkspace(
  workspace: PersistedWorkspace,
  response: AgentConstraintsResponse
): PersistedWorkspace {
  if (workspace.sessionId !== response.sessionId) return workspace;
  const replacements = new Map(
    response.invalidatedProposals.map((proposal) => [proposal.proposalId, proposal])
  );
  const investigations = workspace.investigations.map((investigation) => {
    let changed = false;
    const messages = investigation.messages.map((message) => {
      const replacement = message.proposal
        ? replacements.get(message.proposal.proposalId)
        : undefined;
      if (!replacement) return message;
      changed = true;
      return { ...message, proposal: replacement };
    });
    const replacement = investigation.proposal
      ? replacements.get(investigation.proposal.proposalId)
      : undefined;
    if (replacement) changed = true;
    return changed
      ? {
          ...investigation,
          messages,
          ...(replacement ? { proposal: replacement } : {}),
        }
      : investigation;
  });
  return {
    ...workspace,
    campaignRulesSnapshot: { sessionId: response.sessionId, rules: response.activeRules },
    budgetScope: response.budgetScope,
    investigations,
  };
}

/**
 * Applies an authoritative /api/agent/query response. A newly created pending
 * proposal mirrors the backend's session-wide invalidation of previously
 * pending proposals; all other proposal metadata changes still require a
 * backend-returned proposal.
 */
export function applyQueryResponseToWorkspace(
  workspace: PersistedWorkspace,
  targetLocalId: string,
  response: AgentQueryResponse,
  assistantMessage: ChatMessage
): PersistedWorkspace {
  const existingProposalIds = new Set(
    getWorkspaceProposals(workspace).map((proposal) => proposal.proposalId)
  );
  const incomingProposal = response.proposal;
  const isNewValidPendingProposal =
    incomingProposal !== undefined &&
    incomingProposal.status === "PENDING_APPROVAL" &&
    incomingProposal.validation.valid &&
    !existingProposalIds.has(incomingProposal.proposalId);

  const reconcileProposal = (proposal: CampaignProposal): CampaignProposal => {
    if (incomingProposal && proposal.proposalId === incomingProposal.proposalId) {
      return incomingProposal;
    }
    if (
      isNewValidPendingProposal &&
      incomingProposal &&
      proposal.status === "PENDING_APPROVAL"
    ) {
      return {
        ...proposal,
        status: "INVALIDATED",
        invalidationReason: SUPERSEDED_PROPOSAL_REASON,
        supersededByProposalId: incomingProposal.proposalId,
      };
    }
    return proposal;
  };

  const messageForStore: ChatMessage = incomingProposal
    ? { ...assistantMessage, proposal: incomingProposal }
    : assistantMessage;

  const reconciledInvestigations = workspace.investigations.map((investigation) => {
    let changed = false;
    const messages = investigation.messages.map((message) => {
      if (!message.proposal) return message;
      const proposal = reconcileProposal(message.proposal);
      if (proposal === message.proposal) return message;
      changed = true;
      return { ...message, proposal };
    });
    const proposal = investigation.proposal
      ? reconcileProposal(investigation.proposal)
      : undefined;
    if (proposal !== undefined && proposal !== investigation.proposal) {
      changed = true;
    }
    if (!changed) return investigation;
    return {
      ...investigation,
      messages,
      ...(proposal !== undefined ? { proposal } : {}),
    };
  });

  const investigations = reconciledInvestigations.map((investigation) => {
    if (investigation.localId !== targetLocalId) return investigation;
    return {
      ...investigation,
      investigationId: response.investigationId,
      status: response.status,
      toolCallsExecuted: response.toolCallsExecuted,
      maxToolCalls: response.maxToolCalls,
      messages: [...investigation.messages, messageForStore],
      traces: [...investigation.traces, ...response.traces],
      evidence: mergeEvidence(investigation.evidence, response.evidence),
      proposal: response.proposal ?? investigation.proposal,
    };
  });

  return {
    ...workspace,
    sessionId: response.sessionId,
    campaignRulesSnapshot:
      workspace.sessionId === response.sessionId
        ? workspace.campaignRulesSnapshot
        : null,
    budgetScope: response.budgetScope,
    investigations,
  };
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

function normalizeProposal(value: unknown): CampaignProposal | undefined {
  return parseCampaignProposal(value) ?? undefined;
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
  if (value.role === "assistant" && value.campaignComparisons !== undefined) {
    if (Array.isArray(value.campaignComparisons)) {
      const comparisons: CompareCampaignsOutput[] = [];
      let valid = true;
      for (const rawComparison of value.campaignComparisons) {
        const comparison = parseCompareCampaignsOutput(rawComparison);
        if (!comparison) {
          valid = false;
          break;
        }
        comparisons.push(comparison);
      }
      if (valid) message.campaignComparisons = comparisons;
    }
  }
  if (value.role === "assistant" && value.salesAnalyses !== undefined) {
    if (Array.isArray(value.salesAnalyses)) {
      const analyses: AnalyzeSalesOutput[] = [];
      let valid = true;
      for (const rawAnalysis of value.salesAnalyses) {
        const analysis = parseAnalyzeSalesOutput(rawAnalysis);
        if (!analysis) {
          valid = false;
          break;
        }
        analyses.push(analysis);
      }
      if (valid) message.salesAnalyses = analyses;
    }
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
  return parseBudgetScopeInfo(value);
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
  const rawRulesSnapshot = value.campaignRulesSnapshot;
  const rulesSnapshotSessionId =
    isRecord(rawRulesSnapshot) && typeof rawRulesSnapshot.sessionId === "string"
      ? rawRulesSnapshot.sessionId
      : null;
  const parsedRules =
    sessionId !== null &&
    rulesSnapshotSessionId === sessionId &&
    isRecord(rawRulesSnapshot)
      ? parseCampaignRules(rawRulesSnapshot.rules)
      : null;
  return {
    sessionId,
    campaignRulesSnapshot:
      parsedRules && rulesSnapshotSessionId
        ? { sessionId: rulesSnapshotSessionId, rules: parsedRules }
        : null,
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
