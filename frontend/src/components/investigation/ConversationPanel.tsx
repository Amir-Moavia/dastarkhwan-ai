import { useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";
import type { StoredInvestigation, WorkspaceError } from "../../types/investigation";
import { CampaignComparison } from "../CampaignComparison";
import { EvidenceDisplay } from "../ui/EvidenceDisplay";
import { SalesAnalysis } from "../SalesAnalysis";
import { MessageText } from "./MessageText";

const EXAMPLE_QUESTIONS = [
  "Our weekend sales fell by 20%. Find the actual reason using verified data.",
  "Segment our customers as of 2026-12-25 and identify which inactive group spent the most.",
  "Which menu categories generate the highest contribution profit and margin?",
];

interface ConversationPanelProps {
  activeInv: StoredInvestigation;
  input: string;
  loading: boolean;
  error: WorkspaceError | null;
  canRetry: boolean;
  sessionId: string | null;
  onInputChange: (value: string) => void;
  onSend: () => void;
  onExample: (question: string) => void;
  onRetry: () => void;
  onStartFreshSession: () => void;
  onStartNewInSession: () => void;
  onRequestNew: () => void;
}

function isSessionErrorCode(code: string | undefined): boolean {
  return code === "SESSION_NOT_FOUND_OR_EXPIRED" || code === "SESSION_EXPIRED_PROTECTED";
}

function describeErrorTitle(error: WorkspaceError): string {
  if (error.code?.startsWith("GEMINI_")) return `Gemini request failed (${error.code})`;
  if (isSessionErrorCode(error.code)) return `Session unavailable (${error.code})`;
  if (error.code === "INVESTIGATION_TOOL_LIMIT_REACHED") {
    return `Tool-call limit reached (${error.code})`;
  }
  return error.code ? `Request failed (${error.code})` : "Request failed";
}

export function ConversationPanel({
  activeInv,
  input,
  loading,
  error,
  canRetry,
  sessionId,
  onInputChange,
  onSend,
  onExample,
  onRetry,
  onStartFreshSession,
  onStartNewInSession,
  onRequestNew,
}: ConversationPanelProps) {
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const isLimitReached = activeInv.status === "tool_limit_reached";

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior: ScrollBehavior = prefersReducedMotion ? "auto" : "smooth";
    if (container.scrollHeight > container.clientHeight + 1) {
      container.scrollTo({ top: container.scrollHeight, behavior });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior, block: "nearest" });
    }
  }, [activeInv.localId, activeInv.messages.length, loading]);

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (loading || isLimitReached) return;
    e.preventDefault();
    if (input.trim().length > 0) onSend();
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading || isLimitReached || input.trim().length === 0) return;
    onSend();
  }

  const errorIsSession = error ? isSessionErrorCode(error.code) : false;
  const errorIsNotFound = error?.code === "INVESTIGATION_NOT_FOUND";
  const errorIsToolLimit = error?.code === "INVESTIGATION_TOOL_LIMIT_REACHED";
  const showUnansweredNotice = !error && canRetry;

  return (
    <section className="panel inv-chat-panel" aria-label="Investigation conversation">
      <div className="inv-messages" ref={messagesContainerRef}>
        {activeInv.messages.length === 0 && !loading && (
          <div className="inv-empty">
            <div className="eyebrow">START AN INVESTIGATION</div>
            <h2>Investigate your restaurant performance</h2>
            <p>
              Every figure must come from deterministic backend tools. Contribution profit
              excludes rent, salaries, and operating expenses.
            </p>
            <div className="inv-examples">
              {EXAMPLE_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  className="inv-example-btn"
                  onClick={() => onExample(question)}
                  disabled={loading || isLimitReached}
                >
                  {question}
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
                {typeof msg.toolCallsExecuted === "number" &&
                typeof msg.maxToolCalls === "number"
                  ? ` (${msg.toolCallsExecuted}/${msg.maxToolCalls})`
                  : ""}
                . The backend returned a deterministic summary and did not make another Gemini
                request. This screen did not reset the budget.
              </div>
            )}

            <div className="chat-bubble-text">
              {msg.role === "assistant" && msg.responseSource === "gemini_analysis" && (
                <div className="eyebrow chat-answer-label">AI INTERPRETATION</div>
              )}
              <MessageText text={msg.text} role={msg.role} />
            </div>

            {msg.role === "assistant" && msg.salesAnalyses && msg.salesAnalyses.length > 0 && (
              <SalesAnalysis analyses={msg.salesAnalyses} />
            )}

            {msg.role === "assistant" && msg.campaignComparisons && msg.campaignComparisons.length > 0 && (
              <CampaignComparison comparisons={msg.campaignComparisons} />
            )}

            {msg.role === "assistant" && msg.traces && msg.traces.length > 0 && (
              <div className="turn-tools">
                <div className="eyebrow">TOOLS EXECUTED THIS TURN</div>
                {msg.traces.map((trace, index) => (
                  <div
                    key={`${trace.traceId}-${index}`}
                    className={`turn-tool-line ${trace.status === "error" ? "has-error" : ""}`}
                  >
                    <strong>{trace.toolName}</strong>
                    <span>
                      {trace.status} · {trace.durationMs} ms
                      {trace.error ? ` · ${trace.error}` : ""}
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
          <div className="chat-loading" role="status" aria-live="polite">
            Running Gemini orchestration and deterministic backend tools. This can take several
            seconds...
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {error && (
        <div className="error-notice inv-error" role="alert">
          <strong>{describeErrorTitle(error)}</strong>
          <p>{error.message}</p>
          {errorIsSession && (
            <p className="inv-error-note">
              The backend session is no longer available. Completed messages remain on screen
              until you start a fresh session; a fresh session clears this tab&apos;s transcript
              and prefills your unanswered question if there is one.
            </p>
          )}
          <div className="inv-error-actions">
            {errorIsSession && (
              <button type="button" onClick={onStartFreshSession} disabled={loading}>
                Start fresh session
              </button>
            )}
            {errorIsNotFound && sessionId && (
              <button type="button" onClick={onStartNewInSession} disabled={loading}>
                Start a new investigation in this session
              </button>
            )}
            {errorIsToolLimit && (
              <button type="button" onClick={onRequestNew} disabled={loading}>
                Start a new investigation
              </button>
            )}
            {canRetry && (
              <button type="button" onClick={onRetry} disabled={loading}>
                Retry last question
              </button>
            )}
          </div>
        </div>
      )}

      {showUnansweredNotice && (
        <div className="error-notice inv-error" role="status">
          <strong>Previous question was not answered</strong>
          <p>
            The last request did not complete (for example, the page was reloaded while it was
            running). Earlier completed messages are still here.
          </p>
          <div className="inv-error-actions">
            <button type="button" onClick={onRetry} disabled={loading}>
              Retry last question
            </button>
          </div>
        </div>
      )}

      <form className="inv-composer" onSubmit={handleSubmit}>
        <div className="inv-composer-field">
          <textarea
            rows={2}
            aria-label="Investigation question"
            placeholder={
              isLimitReached
                ? "Tool-call limit reached. Start a new investigation to continue."
                : "Ask a question about sales, customer segments, or menu contribution profit... (Enter to send, Shift+Enter for newline)"
            }
            value={input}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isLimitReached}
          />
          <div className="inv-composer-hint">
            {isLimitReached
              ? "Tool-call limit reached. Start a new investigation to continue."
              : loading
                ? "Request in progress. You can keep typing; sending is disabled until it finishes."
                : "Enter to send · Shift+Enter for a new line"}
          </div>
        </div>
        <button
          type="submit"
          className="btn-primary"
          disabled={loading || isLimitReached || input.trim().length === 0}
        >
          {loading ? "Sending..." : "Send"}
        </button>
      </form>
    </section>
  );
}
