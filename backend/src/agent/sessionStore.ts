import crypto from "node:crypto";
import type { CampaignRules } from "../types/data.js";
import type {
  BudgetScopeInfo,
  CampaignProposal,
  EvidenceReferences,
  Investigation,
  InvestigationSession,
  ProposalStatus,
} from "../types/agent.js";
import { ExecutionTracer, type ToolExecutionTrace } from "./executionTrace.js";

/**
 * In-memory session store for the hackathon prototype.
 *
 * PRODUCTION LIMITATION:
 * Sessions, investigations, traces, and `sessionApprovedDiscountSpendPkr` live
 * in process memory only. They disappear on backend restart and are NOT shared
 * across Cloud Run instances. Production enforcement across instances and
 * restarts requires durable shared storage (e.g., Firestore, PostgreSQL, or Redis).
 */

export const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_MAX_SESSIONS = 100;
export const DEFAULT_MAX_HISTORY_TURNS = 40;
export const DEFAULT_MAX_TOOL_CALLS_PER_INVESTIGATION = 8;

const PROTECTED_PROPOSAL_STATUSES: ReadonlySet<ProposalStatus> = new Set([
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
]);

export type SessionStoreErrorCode =
  | "SESSION_CAPACITY_REACHED"
  | "SESSION_NOT_FOUND_OR_EXPIRED"
  | "SESSION_EXPIRED_PROTECTED"
  | "INVESTIGATION_NOT_FOUND"
  | "INVESTIGATION_TOOL_LIMIT_REACHED"
  | "PROPOSAL_NOT_FOUND"
  | "PROPOSAL_NOT_APPROVABLE"
  | "BUDGET_EXCEEDED";

export class SessionStoreError extends Error {
  readonly code: SessionStoreErrorCode;
  readonly httpStatus: number;

  constructor(code: SessionStoreErrorCode, message: string, httpStatus: number) {
    super(message);
    this.name = "SessionStoreError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface SessionStoreOptions {
  ttlMs?: number;
  maxSessions?: number;
  maxHistoryTurns?: number;
  maxToolCallsPerInvestigation?: number;
  now?: () => number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface FnRef {
  id?: string;
  name?: string;
}

function getFunctionCalls(content: unknown): FnRef[] {
  if (!isPlainObject(content) || !Array.isArray(content.parts)) return [];
  const calls: FnRef[] = [];
  for (const part of content.parts) {
    if (isPlainObject(part) && isPlainObject(part.functionCall)) {
      const fc = part.functionCall;
      calls.push({
        id: typeof fc.id === "string" && fc.id.trim().length > 0 ? fc.id : undefined,
        name: typeof fc.name === "string" && fc.name.trim().length > 0 ? fc.name : undefined,
      });
    }
  }
  return calls;
}

function getFunctionResponses(content: unknown): FnRef[] {
  if (!isPlainObject(content) || !Array.isArray(content.parts)) return [];
  const responses: FnRef[] = [];
  for (const part of content.parts) {
    if (isPlainObject(part) && isPlainObject(part.functionResponse)) {
      const fr = part.functionResponse;
      responses.push({
        id: typeof fr.id === "string" && fr.id.trim().length > 0 ? fr.id : undefined,
        name: typeof fr.name === "string" && fr.name.trim().length > 0 ? fr.name : undefined,
      });
    }
  }
  return responses;
}

function isPlainUserTurn(content: unknown): boolean {
  return (
    isPlainObject(content) &&
    content.role === "user" &&
    getFunctionCalls(content).length === 0 &&
    getFunctionResponses(content).length === 0
  );
}

/**
 * Validates that every functionCall in an exchange has a valid id/name and a
 * matching functionResponse (and no unmatched functionResponse exists).
 */
function isValidCompleteExchange(exchange: unknown[]): boolean {
  const pendingCalls = new Map<string, string>(); // id -> name

  for (const msg of exchange) {
    if (!isPlainObject(msg)) return false;

    const calls = getFunctionCalls(msg);
    if (calls.length > 0) {
      if (msg.role !== "model") return false;
      for (const call of calls) {
        if (!call.id || !call.name) return false; // missing id or name
        if (pendingCalls.has(call.id)) return false; // duplicate id in flight
        pendingCalls.set(call.id, call.name);
      }
      continue;
    }

    const responses = getFunctionResponses(msg);
    if (responses.length > 0) {
      if (msg.role !== "user") return false;
      for (const res of responses) {
        if (!res.id || !res.name) return false;
        const expectedName = pendingCalls.get(res.id);
        if (!expectedName || expectedName !== res.name) return false;
        pendingCalls.delete(res.id);
      }
    }
  }

  return pendingCalls.size === 0;
}

/**
 * Groups conversation history into indivisible complete user exchanges, drops
 * any exchange with missing/unmatched functionCall or functionResponse IDs,
 * and keeps the newest contiguous exchanges that fit within `maxTurns`.
 */
export function trimConversationHistory(
  history: unknown[],
  maxTurns: number
): unknown[] {
  if (!Array.isArray(history) || maxTurns <= 0) {
    return [];
  }

  const exchanges: unknown[][] = [];
  let current: unknown[] | null = null;

  for (const item of history) {
    if (isPlainUserTurn(item)) {
      if (current && current.length > 0) {
        exchanges.push(current);
      }
      current = [item];
    } else if (current) {
      current.push(item);
    }
    // Leading orphaned non-user / functionResponse messages are discarded.
  }
  if (current && current.length > 0) {
    exchanges.push(current);
  }

  const validExchanges = exchanges.filter(isValidCompleteExchange);

  const kept: unknown[][] = [];
  let totalCount = 0;
  for (let i = validExchanges.length - 1; i >= 0; i--) {
    const ex = validExchanges[i];
    if (totalCount + ex.length > maxTurns) {
      break;
    }
    kept.push(ex);
    totalCount += ex.length;
  }

  kept.reverse();
  return kept.flat();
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

export class SessionStore {
  private readonly sessions = new Map<string, InvestigationSession>();
  private readonly ttlMs: number;
  private readonly maxSessions: number;
  private readonly maxHistoryTurns: number;
  private readonly maxToolCallsPerInvestigation: number;
  private readonly now: () => number;

  constructor(options: SessionStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
    this.maxSessions = options.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.maxHistoryTurns = options.maxHistoryTurns ?? DEFAULT_MAX_HISTORY_TURNS;
    this.maxToolCallsPerInvestigation =
      options.maxToolCallsPerInvestigation ?? DEFAULT_MAX_TOOL_CALLS_PER_INVESTIGATION;
    this.now = options.now ?? (() => Date.now());
  }

  get size(): number {
    return this.sessions.size;
  }

  private hasProtectedProposals(session: InvestigationSession): boolean {
    for (const proposal of session.proposals.values()) {
      if (PROTECTED_PROPOSAL_STATUSES.has(proposal.status)) {
        return true;
      }
    }
    return false;
  }

  private isExpired(session: InvestigationSession, currentMs: number): boolean {
    return currentMs - session.lastAccessedAt > this.ttlMs;
  }

  private sweepExpiredUnprotected(currentMs: number): void {
    for (const [id, session] of this.sessions.entries()) {
      if (this.isExpired(session, currentMs) && !this.hasProtectedProposals(session)) {
        this.sessions.delete(id);
      }
    }
  }

  private ensureCapacity(currentMs: number): void {
    this.sweepExpiredUnprotected(currentMs);
    if (this.sessions.size < this.maxSessions) return;

    // Find least-recently-used unprotected session to evict safely
    let victimId: string | null = null;
    let victimLastAccess = Number.POSITIVE_INFINITY;
    for (const [id, session] of this.sessions.entries()) {
      if (this.hasProtectedProposals(session)) continue;
      if (session.lastAccessedAt < victimLastAccess) {
        victimLastAccess = session.lastAccessedAt;
        victimId = id;
      }
    }

    if (!victimId) {
      throw new SessionStoreError(
        "SESSION_CAPACITY_REACHED",
        "Session capacity reached; no sessions can be safely evicted because all hold protected proposal history.",
        503
      );
    }

    this.sessions.delete(victimId);
  }

  createSession(ownerUid: string, initialRules: CampaignRules): InvestigationSession {
    if (typeof ownerUid !== "string" || ownerUid.trim().length === 0) {
      throw new TypeError("A Firebase owner UID is required to create a session.");
    }
    const currentMs = this.now();
    this.ensureCapacity(currentMs);

    const session: InvestigationSession = {
      sessionId: `sess_${crypto.randomUUID()}`,
      ownerUid,
      createdAt: currentMs,
      lastAccessedAt: currentMs,
      activeRules: structuredClone(initialRules),
      sessionApprovedDiscountSpendPkr: 0,
      investigations: new Map(),
      proposals: new Map(),
      tracer: new ExecutionTracer(),
    };
    this.sessions.set(session.sessionId, session);
    return session;
  }

  getSession(sessionId: string): InvestigationSession | undefined {
    const currentMs = this.now();
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;

    if (this.isExpired(session, currentMs)) {
      if (!this.hasProtectedProposals(session)) {
        this.sessions.delete(sessionId);
      }
      return undefined;
    }

    session.lastAccessedAt = currentMs;
    return session;
  }

  requireSession(sessionId: string): InvestigationSession {
    const currentMs = this.now();
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new SessionStoreError(
        "SESSION_NOT_FOUND_OR_EXPIRED",
        "Session was not found or has expired.",
        404
      );
    }

    if (this.isExpired(session, currentMs)) {
      if (this.hasProtectedProposals(session)) {
        throw new SessionStoreError(
          "SESSION_EXPIRED_PROTECTED",
          `Session "${sessionId}" has expired; protected proposal history is retained, but the session is unavailable for normal operations.`,
          409
        );
      }
      this.sessions.delete(sessionId);
      throw new SessionStoreError(
        "SESSION_NOT_FOUND_OR_EXPIRED",
        "Session was not found or has expired.",
        404
      );
    }

    session.lastAccessedAt = currentMs;
    return session;
  }

  requireSessionForOwner(sessionId: string, ownerUid: string): InvestigationSession {
    const session = this.sessions.get(sessionId);
    if (!session || session.ownerUid !== ownerUid) {
      throw new SessionStoreError(
        "SESSION_NOT_FOUND_OR_EXPIRED",
        "Session was not found or has expired.",
        404
      );
    }
    return this.requireSession(sessionId);
  }

  createInvestigation(sessionId: string): Investigation {
    const session = this.requireSession(sessionId);
    const iso = new Date(this.now()).toISOString();
    const investigation: Investigation = {
      investigationId: `inv_${crypto.randomUUID()}`,
      status: "active",
      toolCallsExecuted: 0,
      maxToolCalls: this.maxToolCallsPerInvestigation,
      conversationHistory: [],
      evidence: {},
      traces: [],
      createdAt: iso,
      updatedAt: iso,
    };
    session.investigations.set(investigation.investigationId, investigation);
    return investigation;
  }

  getInvestigation(sessionId: string, investigationId: string): Investigation | undefined {
    const session = this.getSession(sessionId);
    if (!session) return undefined;
    return session.investigations.get(investigationId);
  }

  requireInvestigation(sessionId: string, investigationId: string): Investigation {
    const session = this.requireSession(sessionId);
    const investigation = session.investigations.get(investigationId);
    if (!investigation) {
      throw new SessionStoreError(
        "INVESTIGATION_NOT_FOUND",
        `Investigation "${investigationId}" was not found in session "${sessionId}".`,
        404
      );
    }
    return investigation;
  }

  recordToolAttempt(
    sessionId: string,
    investigationId: string,
    trace: ToolExecutionTrace,
    evidence: EvidenceReferences
  ): Investigation {
    const investigation = this.requireInvestigation(sessionId, investigationId);
    if (investigation.toolCallsExecuted >= investigation.maxToolCalls) {
      investigation.status = "tool_limit_reached";
      throw new SessionStoreError(
        "INVESTIGATION_TOOL_LIMIT_REACHED",
        `Investigation "${investigationId}" has reached its ${investigation.maxToolCalls}-tool-call limit.`,
        409
      );
    }

    investigation.toolCallsExecuted += 1;
    investigation.traces.push(structuredClone(trace));
    investigation.evidence = mergeEvidence(investigation.evidence, evidence);
    investigation.updatedAt = new Date(this.now()).toISOString();

    if (investigation.toolCallsExecuted >= investigation.maxToolCalls) {
      investigation.status = "tool_limit_reached";
    }

    return investigation;
  }

  commitConversationHistory(
    sessionId: string,
    investigationId: string,
    nextHistory: unknown[]
  ): void {
    const investigation = this.requireInvestigation(sessionId, investigationId);
    investigation.conversationHistory = trimConversationHistory(
      structuredClone(nextHistory),
      this.maxHistoryTurns
    );
    investigation.updatedAt = new Date(this.now()).toISOString();
  }

  getBudgetScope(sessionId: string): BudgetScopeInfo {
    const session = this.requireSession(sessionId);
    return {
      scope: "session_in_memory_only",
      sessionApprovedDiscountSpendPkr: session.sessionApprovedDiscountSpendPkr,
      monthlyBudgetLimitPkr: session.activeRules.monthly_budget_pkr,
      note: "Tracks approved campaign discount expenditure in this session only; not restaurant-wide monthly spend.",
    };
  }

  recordApprovedDiscountSpend(sessionId: string, amountPkr: number): number {
    const session = this.requireSession(sessionId);
    if (typeof amountPkr !== "number" || !Number.isFinite(amountPkr) || amountPkr < 0) {
      throw new Error("Approved discount expenditure must be a non-negative finite number");
    }
    session.sessionApprovedDiscountSpendPkr += amountPkr;
    session.lastAccessedAt = this.now();
    return session.sessionApprovedDiscountSpendPkr;
  }

  updateActiveRules(sessionId: string, nextRules: CampaignRules): CampaignRules {
    const session = this.requireSession(sessionId);
    session.activeRules = structuredClone(nextRules);
    session.lastAccessedAt = this.now();
    return structuredClone(session.activeRules);
  }

  storeProposal(sessionId: string, proposal: CampaignProposal): void {
    const session = this.requireSession(sessionId);
    session.proposals.set(proposal.proposalId, structuredClone(proposal));
    session.lastAccessedAt = this.now();
  }

  invalidatePendingProposals(
    sessionId: string,
    reason: string,
    supersededByProposalId?: string
  ): CampaignProposal[] {
    const session = this.requireSession(sessionId);
    const invalidated: CampaignProposal[] = [];
    const nowIso = new Date(this.now()).toISOString();

    for (const proposal of session.proposals.values()) {
      if (proposal.status === "PENDING_APPROVAL") {
        proposal.status = "INVALIDATED";
        proposal.decidedAt = nowIso;
        proposal.invalidationReason = reason;
        if (supersededByProposalId) {
          proposal.supersededByProposalId = supersededByProposalId;
        }
        invalidated.push(structuredClone(proposal));
      }
    }

    return invalidated;
  }
}
