import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type {
  AgentQueryRequest,
  AgentQueryResponse,
  BudgetScopeInfo,
  CampaignProposalSummary,
  EvidenceReferences,
  ToolExecutionTrace,
} from "../types";
import { ApiError, postAgentQuery } from "../services/api";
import { formatPkr } from "../utils/format";
import { EvidenceDisplay } from "../components/ui/EvidenceDisplay";

const STORAGE_KEY = "dastarkhwan_investigation_workspace_v1";

const EXAMPLE_QUESTIONS = [
  "Our weekend sales fell by 20%. Find the actual reason using verified data.",
  "Segment our customers as of 2026-12-25 and identify which inactive group spent the most.",
  "Which menu categories generate the highest contribution profit and margin?",
];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  responseSource?: "gemini_analysis" | "deterministic_limit_summary";
  toolCallsExecuted?: number;
  maxToolCalls?: number;
  evidence?: EvidenceReferences;
  traces?: ToolExecutionTrace[];
  proposal?: CampaignProposalSummary;
}

interface StoredInvestigation {
  localId: string;
  investigationId: string | null;
  title: string;
  status: "draft" | "active" | "tool_limit_reached";
  toolCallsExecuted: number;
  maxToolCalls: number | null;
  messages: ChatMessage[];
  traces: ToolExecutionTrace[];
  evidence: EvidenceReferences;
  proposal?: CampaignProposalSummary;
}

interface PersistedWorkspace {
  sessionId: string | null;
  budgetScope: BudgetScopeInfo | null;
  investigations: StoredInvestigation[];
  activeLocalId: string;
}

function makeDraftInvestigation(): StoredInvestigation {
  return {
    localId: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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

function mergeEvidence(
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

function loadInitialWorkspace(): PersistedWorkspace {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedWorkspace;
      if (
        Array.isArray(parsed.investigations) &&
        parsed.investigations.length > 0 &&
        typeof parsed.activeLocalId === "string"
      ) {
        return {
          ...parsed,
          investigations: parsed.investigations.map((inv) =>
            !inv.investigationId && inv.messages.length === 0 && inv.toolCallsExecuted === 0
              ? { ...inv, maxToolCalls: null, status: "draft" }
              : inv
          ),
        };
      }
    }
  } catch {
    // Ignore malformed sessionStorage
  }
  const draft = makeDraftInvestigation();
  return {
    sessionId: null,
    budgetScope: null,
    investigations: [draft],
    activeLocalId: draft.localId,
  };
}

export function Investigation() {
  const [workspace, setWorkspace] = useState<PersistedWorkspace>(loadInitialWorkspace);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);

  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeInv =
    workspace.investigations.find((i) => i.localId === workspace.activeLocalId) ??
    workspace.investigations[0];

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
    } catch {
      // Ignore storage quota errors
    }
  }, [workspace]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeInv.messages.length, loading]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function startNewInvestigation() {
    if (loading || inFlightRef.current) return;
    setError(null);
    setConfirmReset(false);
    setWorkspace((prev) => {
      const current = prev.investigations.find((inv) => inv.localId === prev.activeLocalId);
      if (current && current.investigationId === null && current.messages.length === 0) {
        return prev;
      }
      const existingDraft = prev.investigations.find(
        (inv) => inv.investigationId === null && inv.messages.length === 0
      );
      if (existingDraft) {
        return { ...prev, activeLocalId: existingDraft.localId };
      }
      const draft = makeDraftInvestigation();
      return {
        ...prev,
        investigations: [draft, ...prev.investigations],
        activeLocalId: draft.localId,
      };
    });
  }

  function startFreshSession() {
    if (loading || inFlightRef.current) return;
    setError(null);
    setConfirmReset(false);
    const draft = makeDraftInvestigation();
    setWorkspace({
      sessionId: null,
      budgetScope: null,
      investigations: [draft],
      activeLocalId: draft.localId,
    });
  }

  async function sendMessage(overrideText?: string, options?: { retry?: boolean }) {
    if (inFlightRef.current || loading) return;
    const lastMessage = activeInv.messages[activeInv.messages.length - 1];
    const retrying = options?.retry === true && lastMessage?.role === "user";
    const trimmed = (retrying ? lastMessage.text : (overrideText ?? input)).trim();
    if (!trimmed) return;
    if (activeInv.status === "tool_limit_reached") {
      setError({
        code: "INVESTIGATION_TOOL_LIMIT_REACHED",
        message:
          "This investigation has reached the backend tool-call limit. Start a new investigation for a fresh budget. The limit was not reset here.",
      });
      return;
    }

    inFlightRef.current = true;
    setLoading(true);
    setError(null);

    const targetLocalId = activeInv.localId;
    const isFirstMessage = activeInv.investigationId === null;

    // Follow exact backend request semantics matrix
    let payload: AgentQueryRequest;
    if (!workspace.sessionId) {
      payload = { message: trimmed };
    } else if (isFirstMessage) {
      payload = {
        sessionId: workspace.sessionId,
        newInvestigation: true,
        message: trimmed,
      };
    } else {
      payload = {
        sessionId: workspace.sessionId,
        investigationId: activeInv.investigationId!,
        message: trimmed,
      };
    }

    if (!retrying) {
      const userMsg: ChatMessage = {
        id: `msg_u_${Date.now()}`,
        role: "user",
        text: trimmed,
        timestamp: new Date().toLocaleTimeString(),
      };

      setWorkspace((prev) => ({
        ...prev,
        investigations: prev.investigations.map((inv) =>
          inv.localId === targetLocalId
            ? {
                ...inv,
                title: inv.messages.length === 0 ? trimmed.slice(0, 56) : inv.title,
                messages: [...inv.messages, userMsg],
              }
            : inv
        ),
      }));
      if (overrideText === undefined) setInput("");
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res: AgentQueryResponse = await postAgentQuery(payload, controller.signal);

      const assistantMsg: ChatMessage = {
        id: `msg_a_${Date.now()}`,
        role: "assistant",
        text: res.answer,
        timestamp: new Date().toLocaleTimeString(),
        responseSource: res.responseSource,
        toolCallsExecuted: res.toolCallsExecuted,
        maxToolCalls: res.maxToolCalls,
        evidence: res.evidence,
        traces: res.traces,
        proposal: res.proposal,
      };

      setWorkspace((prev) => ({
        ...prev,
        sessionId: res.sessionId,
        budgetScope: res.budgetScope,
        investigations: prev.investigations.map((inv) =>
          inv.localId === targetLocalId
            ? {
                ...inv,
                investigationId: res.investigationId,
                status: res.status,
                toolCallsExecuted: res.toolCallsExecuted,
                maxToolCalls: res.maxToolCalls,
                messages: [...inv.messages, assistantMsg],
                traces: [...inv.traces, ...res.traces],
                evidence: mergeEvidence(inv.evidence, res.evidence),
                proposal: res.proposal ?? inv.proposal,
              }
            : inv
        ),
      }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (err instanceof ApiError) {
        setError({ message: err.message, code: err.code });
        if (err.code === "INVESTIGATION_TOOL_LIMIT_REACHED") {
          setWorkspace((prev) => ({
            ...prev,
            investigations: prev.investigations.map((inv) =>
              inv.localId === targetLocalId ? { ...inv, status: "tool_limit_reached" } : inv
            ),
          }));
        }
      } else {
        setError({
          message:
            err instanceof Error
              ? err.message
              : "Failed to communicate with the backend agent.",
        });
      }
      // Completed messages remain preserved on failure.
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  }

  const budgetKnown = typeof activeInv.maxToolCalls === "number";
  const remainingBudget = budgetKnown
    ? Math.max(0, activeInv.maxToolCalls! - activeInv.toolCallsExecuted)
    : null;
  const isSessionExpiredError =
    error?.code === "SESSION_NOT_FOUND_OR_EXPIRED" ||
    error?.code === "SESSION_EXPIRED_PROTECTED";
  const isGeminiError = error?.code?.startsWith("GEMINI_") === true;
  const lastMessage = activeInv.messages[activeInv.messages.length - 1];
  const canRetry =
    !loading &&
    lastMessage?.role === "user" &&
    !isSessionExpiredError &&
    error?.code !== "INVESTIGATION_NOT_FOUND" &&
    activeInv.status !== "tool_limit_reached";

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">MULTI-TURN INVESTIGATION WORKSPACE</div>
          <h1>AI Investigation</h1>
          <p>
            Ask business questions backed by deterministic backend tools, full execution traces,
            and cited dataset evidence.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setDetailsOpen((prev) => !prev)}
        >
          {detailsOpen ? "Hide details" : "Show details"}
        </button>
      </section>

      <div className={`investigation-layout ${detailsOpen ? "with-details" : "no-details"}`}>
        {/* LEFT PANEL — Investigation Navigation */}
        <aside className="panel inv-sidebar">
          <button
            type="button"
            className="btn-primary inv-new-btn"
            onClick={startNewInvestigation}
            disabled={loading}
          >
            + New investigation
          </button>

          <div className="eyebrow" style={{ marginTop: 18 }}>
            SESSION INVESTIGATIONS
          </div>
          <div className="inv-list">
            {workspace.investigations.map((inv) => (
              <button
                key={inv.localId}
                type="button"
                className={`inv-list-item ${inv.localId === activeInv.localId ? "active" : ""}`}
                onClick={() => {
                  setError(null);
                  setWorkspace((prev) => ({ ...prev, activeLocalId: inv.localId }));
                }}
              >
                <strong className="inv-item-title">
                  {inv.localId === activeInv.localId ? "Current · " : ""}
                  {inv.title}
                </strong>
                <div className="inv-item-meta">
                  <span>{inv.status === "tool_limit_reached" ? "Limit reached" : inv.status}</span>
                  <span>
                    {inv.maxToolCalls === null
                      ? "Budget pending"
                      : `${inv.toolCallsExecuted}/${inv.maxToolCalls}`}
                  </span>
                </div>
              </button>
            ))}
          </div>

          <div className="inv-session-footer">
            <div className="eyebrow">SESSION STATUS</div>
            <div className="inv-session-line">
              <span
                className={`status-dot ${
                  workspace.sessionId && !isSessionExpiredError ? "online" : ""
                }`}
              />
              <span>
                {!workspace.sessionId
                  ? "Not started"
                  : isSessionExpiredError
                    ? "Expired or unavailable"
                    : "Active session"}
              </span>
            </div>
            <p className="inv-note">
              Session and investigation IDs stay in this browser tab so follow-up questions
              continue the same investigation. sessionStorage does not keep the backend session
              alive after a server restart.
            </p>
            {workspace.sessionId && !confirmReset && (
              <button
                type="button"
                className="btn-secondary"
                style={{ width: "100%", marginTop: 8 }}
                onClick={() => setConfirmReset(true)}
                disabled={loading}
              >
                Reset session
              </button>
            )}
            {confirmReset && (
              <div className="reset-confirm">
                <p>This clears the workspace IDs and transcripts on this screen. It does not change backend history.</p>
                <button type="button" className="btn-secondary" onClick={startFreshSession} disabled={loading}>
                  Clear workspace
                </button>
                <button type="button" className="btn-secondary" onClick={() => setConfirmReset(false)}>
                  Keep session
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* CENTER PANEL — Conversation */}
        <section className="panel inv-chat-panel">
          <div className="inv-messages">
            {activeInv.messages.length === 0 && !loading && (
              <div className="inv-empty">
                <div className="eyebrow">START AN INVESTIGATION</div>
                <h2>Investigate your restaurant performance</h2>
                <p>
                  Every figure must come from deterministic backend tools. Contribution profit
                  excludes rent, salaries, and operating expenses.
                </p>
                <div className="inv-examples">
                  {EXAMPLE_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="inv-example-btn"
                      onClick={() => void sendMessage(q)}
                      disabled={loading || activeInv.status === "tool_limit_reached"}
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeInv.messages.map((msg) => (
              <article
                key={msg.id}
                className={`chat-bubble ${msg.role === "user" ? "user" : "assistant"}`}
              >
                <div className="chat-bubble-meta">
                  <strong>{msg.role === "user" ? "Merchant" : "Dastarkhwan AI"}</strong>
                  <span>{msg.timestamp}</span>
                </div>

                {msg.responseSource === "deterministic_limit_summary" && (
                  <div className="limit-banner">
                    Tool-call limit reached
                    {typeof msg.toolCallsExecuted === "number" && typeof msg.maxToolCalls === "number"
                      ? ` (${msg.toolCallsExecuted}/${msg.maxToolCalls})`
                      : ""}
                    . The backend returned a deterministic summary and did not make another Gemini
                    request. This screen did not reset the budget.
                  </div>
                )}

                <div className="chat-bubble-text">{msg.text}</div>

                {msg.role === "assistant" && msg.traces && msg.traces.length > 0 && (
                  <div className="turn-tools">
                    <div className="eyebrow">TOOL EXECUTION</div>
                    {msg.traces.map((tr) => (
                      <div key={tr.traceId} className="turn-tool-line">
                        <strong>{tr.toolName}</strong>
                        <span>
                          {tr.status} · {tr.durationMs} ms
                          {tr.error ? ` · ${tr.error}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.role === "assistant" && (
                  <EvidenceDisplay
                    evidence={msg.evidence ?? {}}
                    responseSource={msg.responseSource}
                    traces={msg.traces}
                    proposal={msg.proposal}
                    compact
                  />
                )}
              </article>
            ))}

            {loading && (
              <div className="chat-loading">
                Running Gemini orchestration and deterministic backend tools...
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="error-notice" style={{ margin: "0 18px 12px" }}>
              <strong>
                {isGeminiError
                  ? `Gemini request failed (${error.code})`
                  : isSessionExpiredError
                    ? `Session unavailable (${error.code})`
                    : error.code
                      ? `Request failed (${error.code})`
                      : "Request failed"}
              </strong>
              <p>{error.message}</p>
              {isSessionExpiredError && (
                <button type="button" onClick={startFreshSession}>
                  Start fresh session
                </button>
              )}
              {error.code === "INVESTIGATION_NOT_FOUND" && workspace.sessionId && (
                <button type="button" onClick={startNewInvestigation}>
                  Start a new investigation in this session
                </button>
              )}
              {canRetry && (
                <button type="button" onClick={() => void sendMessage(undefined, { retry: true })}>
                  Retry last question
                </button>
              )}
            </div>
          )}

          <div className="inv-composer">
            <textarea
              rows={2}
              placeholder={
                activeInv.status === "tool_limit_reached"
                  ? "Tool-call limit reached. Start a new investigation to continue."
                  : "Ask a question about sales, customer segments, or menu contribution profit... (Enter to send, Shift+Enter for newline)"
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={loading || activeInv.status === "tool_limit_reached"}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={() => void sendMessage()}
              disabled={loading || !input.trim() || activeInv.status === "tool_limit_reached"}
            >
              {loading ? "Sending..." : "Send"}
            </button>
          </div>
        </section>

        {/* RIGHT PANEL — Investigation Details & Traces */}
        {detailsOpen && (
          <aside className="panel inv-details-panel">
            <div className="eyebrow">INVESTIGATION DETAILS</div>
            <div className="record-row">
              <span>Status</span>
              <span
                className={`order-status ${
                  activeInv.status === "tool_limit_reached" ? "cancelled" : "completed"
                }`}
              >
                {activeInv.status}
              </span>
            </div>
            <div className="record-row">
              <span>Tool calls used</span>
              <strong>
                {budgetKnown ? `${activeInv.toolCallsExecuted} / ${activeInv.maxToolCalls}` : "—"}
              </strong>
            </div>
            <div className="record-row">
              <span>Maximum tool calls</span>
              <strong>{budgetKnown ? activeInv.maxToolCalls : "—"}</strong>
            </div>
            <div className="record-row">
              <span>Remaining budget</span>
              <strong>{remainingBudget === null ? "—" : remainingBudget}</strong>
            </div>
            <p className="inv-note">
              Used, maximum, and remaining calls come from the latest backend response. This
              screen does not calculate or reset the investigation budget.
            </p>
            {budgetKnown && (
              <div className="activity-track" style={{ margin: "8px 0 14px" }}>
                <div
                  className={`activity-fill ${remainingBudget === 0 ? "cancelled" : ""}`}
                  style={{
                    width: `${Math.min(
                      100,
                      (activeInv.toolCallsExecuted / activeInv.maxToolCalls!) * 100
                    )}%`,
                  }}
                />
              </div>
            )}
            <div className="record-row">
              <span>Investigation ID</span>
              <strong className="mono-small" title={activeInv.investigationId ?? undefined}>
                {activeInv.investigationId ?? "—"}
              </strong>
            </div>
            <div className="record-row">
              <span>Session ID</span>
              <strong className="mono-small" title={workspace.sessionId ?? undefined}>
                {workspace.sessionId ?? "—"}
              </strong>
            </div>

            {workspace.budgetScope && (
              <div className="budget-scope-box">
                <div className="eyebrow" style={{ marginBottom: 6 }}>
                  SESSION BUDGET SCOPE
                </div>
                <div className="budget-scope-line">
                  Approved spend:{" "}
                  <strong>{formatPkr(workspace.budgetScope.sessionApprovedDiscountSpendPkr)}</strong>{" "}
                  / {formatPkr(workspace.budgetScope.monthlyBudgetLimitPkr)}
                </div>
                <p>{workspace.budgetScope.note}</p>
              </div>
            )}

            <div className="eyebrow" style={{ marginTop: 18, marginBottom: 8 }}>
              EXECUTION TRACES ({activeInv.traces.length})
            </div>
            {activeInv.traces.length === 0 ? (
              <p className="empty-state">No deterministic tools executed yet.</p>
            ) : (
              <div className="trace-list" style={{ borderTop: 0, paddingTop: 0 }}>
                {activeInv.traces.map((tr) => (
                  <div key={tr.traceId} className="trace-item">
                    <div className="trace-item-top">
                      <strong>{tr.toolName}</strong>
                      <span
                        className={`order-status ${tr.status === "success" ? "completed" : "cancelled"}`}
                      >
                        {tr.status} · {tr.durationMs}ms
                      </span>
                    </div>
                    <div className="trace-summary">
                      {tr.status === "success"
                        ? (tr.resultSummary ?? "Completed. No result summary was returned.")
                        : (tr.error ?? "Failed. No error message was returned.")}
                    </div>
                    <EvidenceDisplay evidence={tr.evidence ?? {}} variant="records" compact />
                    <details className="trace-details">
                      <summary>View arguments</summary>
                      <pre>{JSON.stringify(tr.sanitizedArgs ?? {}, null, 2)}</pre>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </>
  );
}
