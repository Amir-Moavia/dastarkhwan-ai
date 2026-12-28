import type { PersistedWorkspace, StoredInvestigation } from "../../types/investigation";
import { INVESTIGATION_STATUS_LABELS } from "../../utils/investigationWorkspace";

interface InvestigationSidebarProps {
  workspace: PersistedWorkspace;
  activeInv: StoredInvestigation;
  loading: boolean;
  sessionUnavailable: boolean;
  confirmNew: boolean;
  confirmReset: boolean;
  storageWarning: boolean;
  onRequestNew: () => void;
  onConfirmNew: () => void;
  onCancelNew: () => void;
  onSelectInvestigation: (localId: string) => void;
  onRequestReset: () => void;
  onConfirmReset: () => void;
  onCancelReset: () => void;
}

export function InvestigationSidebar({
  workspace,
  activeInv,
  loading,
  sessionUnavailable,
  confirmNew,
  confirmReset,
  storageWarning,
  onRequestNew,
  onConfirmNew,
  onCancelNew,
  onSelectInvestigation,
  onRequestReset,
  onConfirmReset,
  onCancelReset,
}: InvestigationSidebarProps) {
  const busyTitle = loading ? "Wait for the current request to finish" : undefined;

  return (
    <aside className="panel inv-sidebar" aria-label="Investigation history">
      <button
        type="button"
        className="btn-primary inv-new-btn"
        onClick={onRequestNew}
        disabled={loading}
        title={busyTitle}
      >
        + New investigation
      </button>

      {confirmNew && (
        <div className="inv-confirm" role="group" aria-label="Confirm new investigation">
          <p>
            Start a new investigation? Your current investigation stays in history. The first
            message starts a new backend investigation with a fresh tool-call budget; the current
            budget is not reset.
          </p>
          <div className="inv-confirm-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={onConfirmNew}
              disabled={loading}
            >
              Start new investigation
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={onCancelNew}
              disabled={loading}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="eyebrow inv-section-label">INVESTIGATION HISTORY</div>
      <div className="inv-list">
        {workspace.investigations.map((inv) => {
          const isActive = inv.localId === activeInv.localId;
          return (
            <button
              key={inv.localId}
              type="button"
              className={`inv-list-item ${isActive ? "active" : ""}`}
              aria-current={isActive ? "true" : undefined}
              onClick={() => onSelectInvestigation(inv.localId)}
              disabled={loading}
              title={busyTitle ?? inv.title}
            >
              <strong className="inv-item-title">
                {isActive ? "Current · " : ""}
                {inv.title}
              </strong>
              <span className="inv-item-meta">
                <span>{INVESTIGATION_STATUS_LABELS[inv.status]}</span>
                <span>
                  {inv.maxToolCalls === null
                    ? "Budget pending"
                    : `${inv.toolCallsExecuted}/${inv.maxToolCalls} calls`}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="inv-session-footer">
        <div className="eyebrow">SESSION STATUS</div>
        <div className="inv-session-line">
          <span
            className={`status-dot ${
              workspace.sessionId && !sessionUnavailable ? "online" : ""
            }`}
          />
          <span>
            {!workspace.sessionId
              ? "Not started"
              : sessionUnavailable
                ? "Expired or unavailable"
                : "Active session"}
          </span>
        </div>
        <p className="inv-note">
          Session and investigation IDs stay in this tab&apos;s sessionStorage so follow-ups
          continue the same investigation. sessionStorage is not backend persistence: it does not
          keep the in-memory backend session alive after expiry or a server restart.
        </p>
        {storageWarning && (
          <p className="inv-storage-warning" role="status">
            Workspace changes could not be saved in this tab. History may be lost on reload.
          </p>
        )}
        {workspace.sessionId && !confirmReset && (
          <button
            type="button"
            className="btn-secondary inv-reset-btn"
            onClick={onRequestReset}
            disabled={loading}
            title={busyTitle}
          >
            Reset session
          </button>
        )}
        {confirmReset && (
          <div className="inv-confirm warning" role="group" aria-label="Confirm session reset">
            <p>
              This clears the workspace IDs and transcripts on this screen and starts a new backend
              session on your next message. It does not change backend history or budgets already
              used.
            </p>
            <div className="inv-confirm-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={onConfirmReset}
                disabled={loading}
              >
                Clear workspace
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={onCancelReset}
                disabled={loading}
              >
                Keep session
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
