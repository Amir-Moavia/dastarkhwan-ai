import type { AgentQueryResponse } from "../../types";

interface AgentInsightPanelProps {
  title: string;
  loading: boolean;
  error: string | null;
  response: AgentQueryResponse | null;
  onDismiss?: () => void;
}

export function AgentInsightPanel({
  title,
  loading,
  error,
  response,
  onDismiss,
}: AgentInsightPanelProps) {
  if (!loading && !error && !response) return null;

  return (
    <section className="panel agent-panel">
      <div className="panel-heading">
        <div>
          <div className="eyebrow">BACKEND AGENT EVIDENCE</div>
          <h2>{title}</h2>
        </div>
        {onDismiss && (
          <button type="button" className="btn-secondary" onClick={onDismiss}>
            Clear
          </button>
        )}
      </div>

      {loading && <div className="empty-state">Running backend tool analysis...</div>}

      {error && (
        <div className="error-notice" style={{ marginBottom: 0 }}>
          <strong>Analysis request failed</strong>
          <p>{error}</p>
        </div>
      )}

      {response && (
        <div className="agent-result">
          <div className="agent-meta-row">
            <span className="panel-tag">
              SOURCE:{" "}
              {response.responseSource === "gemini_analysis"
                ? "GEMINI ANALYSIS"
                : "DETERMINISTIC LIMIT SUMMARY"}
            </span>
            <span className="panel-tag">
              TOOL CALLS: {response.toolCallsExecuted} / {response.maxToolCalls}
            </span>
            <span className="panel-tag">
              ORDERS CITED: {response.evidence.orderIds?.length ?? 0}
            </span>
            <span className="panel-tag">
              CUSTOMERS CITED: {response.evidence.customerIds?.length ?? 0}
            </span>
          </div>

          <pre className="agent-answer">{response.answer}</pre>

          {response.traces.length > 0 && (
            <div className="trace-list">
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                TOOL EXECUTION TRACE
              </div>
              {response.traces.map((tr) => (
                <div key={tr.traceId} className="trace-item">
                  <div className="trace-item-top">
                    <strong>{tr.toolName}</strong>
                    <span className={`order-status ${tr.status === "success" ? "completed" : "cancelled"}`}>
                      {tr.status} · {tr.durationMs}ms
                    </span>
                  </div>
                  <div className="trace-summary">
                    {tr.status === "success" ? tr.resultSummary : tr.error}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
