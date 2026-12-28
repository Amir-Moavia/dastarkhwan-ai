import { useEffect, useRef, useState } from "react";
import type { AgentQueryRequest, AgentQueryResponse } from "../types";
import type {
  ChatMessage,
  PersistedWorkspace,
  WorkspaceError,
} from "../types/investigation";
import { ApiError, postAgentQuery } from "../services/api";
import {
  BACKEND_MAX_TOOL_CALLS,
  findReusableDraft,
  hasInvestigationContent,
  loadWorkspace,
  makeDraftInvestigation,
  makeMessageId,
  makeInvestigationTitle,
  mergeEvidence,
  saveWorkspace,
} from "../utils/investigationWorkspace";
import { InvestigationSidebar } from "../components/investigation/InvestigationSidebar";
import { ConversationPanel } from "../components/investigation/ConversationPanel";
import { InvestigationDetailsPanel } from "../components/investigation/InvestigationDetailsPanel";

function isSessionErrorCode(code: string | undefined): boolean {
  return code === "SESSION_NOT_FOUND_OR_EXPIRED" || code === "SESSION_EXPIRED_PROTECTED";
}

export function Investigation() {
  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() => loadWorkspace());
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<WorkspaceError | null>(null);
  const [sessionFailure, setSessionFailure] = useState<WorkspaceError | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);

  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const activeInv =
    workspace.investigations.find((inv) => inv.localId === workspace.activeLocalId) ??
    workspace.investigations[0];

  useEffect(() => {
    const saved = saveWorkspace(workspace);
    setStorageWarning(!saved);
  }, [workspace]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function activateNewDraft() {
    setError(null);
    setConfirmNew(false);
    setConfirmReset(false);
    setWorkspace((prev) => {
      const current = prev.investigations.find((inv) => inv.localId === prev.activeLocalId);
      if (current && !hasInvestigationContent(current)) {
        return prev;
      }
      const existingDraft = findReusableDraft(prev);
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

  function requestNewInvestigation() {
    if (loading || inFlightRef.current) return;
    if (sessionFailure) {
      // The current backend session is gone; starting over requires a fresh session.
      setConfirmNew(false);
      setConfirmReset(true);
      return;
    }
    if (!hasInvestigationContent(activeInv)) {
      activateNewDraft();
      return;
    }
    setError(null);
    setConfirmReset(false);
    setConfirmNew(true);
  }

  function confirmNewInvestigation() {
    if (loading || inFlightRef.current) return;
    activateNewDraft();
  }

  function startNewInvestigationInSession() {
    if (loading || inFlightRef.current) return;
    activateNewDraft();
  }

  function selectInvestigation(localId: string) {
    if (loading || inFlightRef.current || localId === workspace.activeLocalId) return;
    setConfirmNew(false);
    setConfirmReset(false);
    setError(sessionFailure);
    setWorkspace((prev) => ({ ...prev, activeLocalId: localId }));
  }

  function startFreshSession(options?: { prefillLastQuestion?: boolean }) {
    if (loading || inFlightRef.current) return;
    if (options?.prefillLastQuestion) {
      const lastMessage = activeInv.messages[activeInv.messages.length - 1];
      if (lastMessage?.role === "user") {
        setInput((current) => (current.trim().length > 0 ? current : lastMessage.text));
      }
    }
    setError(null);
    setSessionFailure(null);
    setConfirmReset(false);
    setConfirmNew(false);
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
    if (sessionFailure) {
      setError(sessionFailure);
      return;
    }
    const lastMessage = activeInv.messages[activeInv.messages.length - 1];
    const retrying = options?.retry === true && lastMessage?.role === "user";
    const trimmed = (retrying ? lastMessage.text : (overrideText ?? input)).trim();
    if (!trimmed) return;
    if (activeInv.status === "tool_limit_reached") {
      const maxToolCalls = activeInv.maxToolCalls ?? BACKEND_MAX_TOOL_CALLS;
      setError({
        code: "INVESTIGATION_TOOL_LIMIT_REACHED",
        message: `This investigation has reached its backend tool-call limit (${activeInv.toolCallsExecuted}/${maxToolCalls}). Start a new investigation for a fresh budget. The limit was not reset here.`,
      });
      return;
    }

    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    setConfirmNew(false);
    setConfirmReset(false);

    const targetLocalId = activeInv.localId;
    const targetInvestigationId = activeInv.investigationId;

    // Exact backend request matrix:
    // 1) no session -> new session + investigation
    // 2) session + draft -> new investigation in the existing session
    // 3) session + existing investigation -> continue that investigation
    let payload: AgentQueryRequest;
    if (!workspace.sessionId) {
      payload = { message: trimmed };
    } else if (targetInvestigationId === null) {
      payload = {
        sessionId: workspace.sessionId,
        newInvestigation: true,
        message: trimmed,
      };
    } else {
      payload = {
        sessionId: workspace.sessionId,
        investigationId: targetInvestigationId,
        message: trimmed,
      };
    }

    if (!retrying) {
      const userMessage: ChatMessage = {
        id: makeMessageId("user"),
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
                title:
                  inv.messages.length === 0 ? makeInvestigationTitle(trimmed) : inv.title,
                messages: [...inv.messages, userMessage],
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

      const assistantMessage: ChatMessage = {
        id: makeMessageId("assistant"),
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

      setSessionFailure(null);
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
                messages: [...inv.messages, assistantMessage],
                traces: [...inv.traces, ...res.traces],
                evidence: mergeEvidence(inv.evidence, res.evidence),
                proposal: res.proposal ?? inv.proposal,
              }
            : inv
        ),
      }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      let nextError: WorkspaceError;
      if (err instanceof ApiError) {
        nextError = { message: err.message, code: err.code };
        if (isSessionErrorCode(err.code)) {
          setSessionFailure(nextError);
        }
        if (err.code === "INVESTIGATION_TOOL_LIMIT_REACHED") {
          setWorkspace((prev) => ({
            ...prev,
            investigations: prev.investigations.map((inv) =>
              inv.localId === targetLocalId
                ? { ...inv, status: "tool_limit_reached" }
                : inv
            ),
          }));
        }
      } else if (err instanceof TypeError) {
        nextError = {
          message: "Could not reach the backend server. Check the connection and try again.",
        };
      } else {
        nextError = {
          message:
            err instanceof Error
              ? err.message
              : "Failed to communicate with the backend agent.",
        };
      }
      setError(nextError);
      // Completed messages and the last question stay in place for retry.
    } finally {
      inFlightRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      setLoading(false);
    }
  }

  const lastMessage = activeInv.messages[activeInv.messages.length - 1];
  const canRetry =
    !loading &&
    !sessionFailure &&
    lastMessage?.role === "user" &&
    activeInv.status !== "tool_limit_reached" &&
    error?.code !== "INVESTIGATION_NOT_FOUND" &&
    error?.code !== "INVESTIGATION_TOOL_LIMIT_REACHED" &&
    !isSessionErrorCode(error?.code);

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
          aria-expanded={detailsOpen}
          aria-controls="investigation-details"
        >
          {detailsOpen ? "Hide details" : "Show details"}
        </button>
      </section>

      <div className={`investigation-layout ${detailsOpen ? "with-details" : "no-details"}`}>
        <InvestigationSidebar
          workspace={workspace}
          activeInv={activeInv}
          loading={loading}
          sessionUnavailable={sessionFailure !== null}
          confirmNew={confirmNew}
          confirmReset={confirmReset}
          storageWarning={storageWarning}
          onRequestNew={requestNewInvestigation}
          onConfirmNew={confirmNewInvestigation}
          onCancelNew={() => setConfirmNew(false)}
          onSelectInvestigation={selectInvestigation}
          onRequestReset={() => {
            setConfirmNew(false);
            setConfirmReset(true);
          }}
          onConfirmReset={() => startFreshSession()}
          onCancelReset={() => setConfirmReset(false)}
        />

        <ConversationPanel
          activeInv={activeInv}
          input={input}
          loading={loading}
          error={error}
          canRetry={canRetry}
          sessionId={workspace.sessionId}
          onInputChange={setInput}
          onSend={() => void sendMessage()}
          onExample={(question) => void sendMessage(question)}
          onRetry={() => void sendMessage(undefined, { retry: true })}
          onStartFreshSession={() => startFreshSession({ prefillLastQuestion: true })}
          onStartNewInSession={startNewInvestigationInSession}
          onRequestNew={requestNewInvestigation}
        />

        {detailsOpen && (
          <InvestigationDetailsPanel
            activeInv={activeInv}
            workspace={workspace}
            loading={loading}
            onRequestNew={requestNewInvestigation}
          />
        )}
      </div>
    </>
  );
}
