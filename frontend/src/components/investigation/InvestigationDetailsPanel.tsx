import type { PersistedWorkspace, StoredInvestigation } from "../../types/investigation";
import {
  BACKEND_MAX_TOOL_CALLS,
  INVESTIGATION_STATUS_LABELS,
} from "../../utils/investigationWorkspace";
import { formatPkr } from "../../utils/format";
import { EvidenceDisplay } from "../ui/EvidenceDisplay";

interface InvestigationDetailsPanelProps {
  activeInv: StoredInvestigation;
  workspace: PersistedWorkspace;
  loading: boolean;
  onRequestNew: () => void;
}

export function InvestigationDetailsPanel({
  activeInv,
  workspace,
  loading,
  onRequestNew,
}: InvestigationDetailsPanelProps) {
  const maxToolCalls = activeInv.maxToolCalls ?? BACKEND_MAX_TOOL_CALLS;
  const used = activeInv.toolCallsExecuted;
  const remainingBudget = Math.max(0, maxToolCalls - used);
  const usedPct = maxToolCalls > 0 ? Math.min(100, (used / maxToolCalls) * 100) : 0;
  const isLimitReached =
    activeInv.status === "tool_limit_reached" || remainingBudget === 0;
  const statusClass =
    activeInv.status === "tool_limit_reached"
      ? "cancelled"
      : activeInv.status === "active"
        ? "completed"
        : "draft";

  return (
    <aside
      className="panel inv-details-panel"
      id="investigation-details"
      aria-label="Investigation details"
    >
      <div className="eyebrow">INVESTIGATION DETAILS</div>

      <div className="record-row">
        <span>Status</span>
        <span className={`order-status ${statusClass}`}>
          {INVESTIGATION_STATUS_LABELS[activeInv.status]}
        </span>
      </div>
      <div className="record-row">
        <span>Tool calls executed</span>
        <strong>{used} / {maxToolCalls}</strong>
      </div>
      <div className="record-row">
        <span>Maximum tool calls</span>
        <strong>{maxToolCalls}</strong>
      </div>
      <div className="record-row">
        <span>Remaining budget</span>
        <strong>{remainingBudget}</strong>
      </div>

      <p className="inv-note">
        The backend enforces an 8-call maximum per investigation. Tool calls executed and maximum
        come from the latest backend response; before the first response, the 8-call backend cap
        is shown. Remaining budget is maximum minus executed, and nothing on this screen resets
        the backend limit.
      </p>

      <div
        className="activity-track inv-budget-track"
        role="progressbar"
        aria-label="Tool-call budget used"
        aria-valuemin={0}
        aria-valuemax={maxToolCalls}
        aria-valuenow={Math.min(used, maxToolCalls)}
      >
        <div
          className={`activity-fill ${isLimitReached ? "cancelled" : ""}`}
          style={{ width: `${usedPct}%` }}
        />
      </div>

      {isLimitReached && (
        <div className="budget-limit-box" role="status">
          <p>
            Tool-call limit reached ({used}/{maxToolCalls}). This investigation cannot accept
            further questions. Start a new investigation for a fresh budget — the backend limit
            was not reset.
          </p>
          <button
            type="button"
            className="btn-secondary inv-small-btn"
            onClick={onRequestNew}
            disabled={loading}
          >
            Start new investigation
          </button>
        </div>
      )}

      <div className="inv-id-block">
        <div className="inv-id-label">Investigation ID</div>
        {activeInv.investigationId ? (
          <code className="inv-id-value">{activeInv.investigationId}</code>
        ) : (
          <span className="inv-id-value unassigned">
            Not assigned yet — created on first message
          </span>
        )}
      </div>
      <div className="inv-id-block">
        <div className="inv-id-label">Session ID</div>
        {workspace.sessionId ? (
          <code className="inv-id-value">{workspace.sessionId}</code>
        ) : (
          <span className="inv-id-value unassigned">
            Not assigned yet — created on first message
          </span>
        )}
      </div>

      {workspace.budgetScope && (
        <div className="budget-scope-box">
          <div className="eyebrow inv-budget-scope-label">CAMPAIGN SPEND SCOPE</div>
          <div className="budget-scope-line">
            Approved spend:{" "}
            <strong>{formatPkr(workspace.budgetScope.sessionApprovedDiscountSpendPkr)}</strong> /{" "}
            {formatPkr(workspace.budgetScope.monthlyBudgetLimitPkr)}
          </div>
          <p>{workspace.budgetScope.note}</p>
          <p>
            Campaign discount spend is reported by the backend and is separate from the tool-call
            budget above.
          </p>
        </div>
      )}

      <div className="eyebrow inv-trace-heading">
        EXECUTION TRACES ({activeInv.traces.length})
      </div>
      {activeInv.traces.length === 0 ? (
        <p className="empty-state">No deterministic tools executed yet.</p>
      ) : (
        <div className="trace-list inv-trace-list">
          {activeInv.traces.map((trace, index) => (
            <div key={`${trace.traceId}-${index}`} className="trace-item inv-trace-item">
              <div className="trace-item-top">
                <span className="inv-trace-title">
                  <span className="inv-trace-index">#{index + 1}</span>
                  <strong>{trace.toolName}</strong>
                </span>
                <span
                  className={`order-status ${
                    trace.status === "success" ? "completed" : "cancelled"
                  }`}
                >
                  {trace.status === "success" ? "Success" : "Error"} · {trace.durationMs} ms
                </span>
              </div>
              <div className="trace-meta">
                <code className="trace-id">{trace.traceId}</code>
                <span>
                  {trace.startedAt || "start unknown"} → {trace.completedAt || "end unknown"}
                </span>
              </div>
              {trace.status === "success" ? (
                <div className="trace-summary">
                  {trace.resultSummary ?? "Completed. No result summary was returned."}
                </div>
              ) : (
                <div className="trace-summary trace-error">
                  {trace.error ?? "Failed. No error message was returned."}
                </div>
              )}
              <EvidenceDisplay evidence={trace.evidence ?? {}} variant="records" compact />
              <details className="trace-details">
                <summary>View sanitized arguments</summary>
                <pre>{JSON.stringify(trace.sanitizedArgs ?? {}, null, 2)}</pre>
              </details>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
