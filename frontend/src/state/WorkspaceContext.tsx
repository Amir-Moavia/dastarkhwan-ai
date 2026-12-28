import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  AgentQueryResponse,
  AgentConstraintsResponse,
  BudgetScopeInfo,
  CampaignProposal,
} from "../types";
import type { ChatMessage, PersistedWorkspace } from "../types/investigation";
import {
  applyProposalUpdateToWorkspace,
  applyConstraintsResponseToWorkspace,
  applyQueryResponseToWorkspace,
  clearRulesWhenSessionChanges,
  getWorkspaceProposals,
  loadWorkspace,
  saveWorkspace,
} from "../utils/investigationWorkspace";

export type WorkspaceUpdate =
  | PersistedWorkspace
  | ((current: PersistedWorkspace) => PersistedWorkspace);

export interface WorkspaceContextValue {
  workspace: PersistedWorkspace;
  sessionId: string | null;
  budgetScope: BudgetScopeInfo | null;
  proposals: CampaignProposal[];
  latestProposal: CampaignProposal | null;
  storageWarning: boolean;
  updateWorkspace: (update: WorkspaceUpdate) => void;
  applyQueryResponse: (
    targetLocalId: string,
    response: AgentQueryResponse,
    assistantMessage: ChatMessage
  ) => void;
  applyProposalUpdate: (
    proposal: CampaignProposal,
    budgetScope?: BudgetScopeInfo | null
  ) => void;
  applyConstraintsResponse: (response: AgentConstraintsResponse) => void;
  expiredSessionId: string | null;
  unavailableProposals: {
    sessionId: string;
    proposalIds: string[];
    reasons: Record<string, "not_found" | "not_approvable">;
  } | null;
  backendConfirmedProposals: { sessionId: string; proposalIds: string[] } | null;
  markSessionExpired: (sessionId: string) => void;
  markProposalUnavailable: (
    sessionId: string,
    proposalId: string,
    reason: "not_found" | "not_approvable"
  ) => void;
  clearProposalUnavailable: (sessionId: string, proposalId: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [workspace, setWorkspace] = useState<PersistedWorkspace>(() => loadWorkspace());
  const [storageWarning, setStorageWarning] = useState(false);
  const [expiredSessionId, setExpiredSessionId] = useState<string | null>(null);
  const [unavailableProposals, setUnavailableProposals] = useState<{
    sessionId: string;
    proposalIds: string[];
    reasons: Record<string, "not_found" | "not_approvable">;
  } | null>(null);
  const [backendConfirmedProposals, setBackendConfirmedProposals] = useState<{
    sessionId: string;
    proposalIds: string[];
  } | null>(null);

  useEffect(() => {
    setStorageWarning(!saveWorkspace(workspace));
  }, [workspace]);

  const updateWorkspace = useCallback((update: WorkspaceUpdate) => {
    setWorkspace((current) => {
      const next = typeof update === "function" ? update(current) : update;
      return clearRulesWhenSessionChanges(current, next);
    });
  }, []);

  const applyQueryResponse = useCallback(
    (
      targetLocalId: string,
      response: AgentQueryResponse,
      assistantMessage: ChatMessage
    ) => {
      setWorkspace((current) =>
        applyQueryResponseToWorkspace(current, targetLocalId, response, assistantMessage)
      );
    },
    []
  );

  const applyProposalUpdate = useCallback(
    (proposal: CampaignProposal, budgetScope?: BudgetScopeInfo | null) => {
      const confirmedSessionId = workspace.sessionId ?? "";
      setBackendConfirmedProposals((confirmed) => ({
        sessionId: confirmedSessionId,
        proposalIds: confirmed?.sessionId === confirmedSessionId
          ? [...new Set([...confirmed.proposalIds, proposal.proposalId])]
          : [proposal.proposalId],
      }));
      setWorkspace((current) =>
        applyProposalUpdateToWorkspace(current, proposal, budgetScope)
      );
    },
    [workspace.sessionId]
  );

  const applyConstraintsResponse = useCallback((response: AgentConstraintsResponse) => {
    if (workspace.sessionId !== response.sessionId) return;
    setBackendConfirmedProposals((confirmed) => ({
      sessionId: response.sessionId,
      proposalIds: [...new Set([
        ...(confirmed?.sessionId === response.sessionId ? confirmed.proposalIds : []),
        ...response.invalidatedProposals.map((proposal) => proposal.proposalId),
      ])],
    }));
    setWorkspace((current) => applyConstraintsResponseToWorkspace(current, response));
  }, [workspace.sessionId]);

  const markSessionExpired = useCallback((id: string) => setExpiredSessionId(id), []);
  const markProposalUnavailable = useCallback((id: string, proposalId: string, reason: "not_found" | "not_approvable") => {
    setUnavailableProposals((current) => ({
      sessionId: id,
      proposalIds: current?.sessionId === id
        ? [...new Set([...current.proposalIds, proposalId])]
        : [proposalId],
      reasons: {
        ...(current?.sessionId === id ? current.reasons : {}),
        [proposalId]: reason,
      },
    }));
  }, []);
  const clearProposalUnavailable = useCallback((id: string, proposalId: string) => {
    setUnavailableProposals((current) => current?.sessionId !== id
      ? current
      : {
          sessionId: current.sessionId,
          proposalIds: current.proposalIds.filter((item) => item !== proposalId),
          reasons: Object.fromEntries(
            Object.entries(current.reasons).filter(([id]) => id !== proposalId)
          ),
        });
  }, []);

  const proposals = useMemo(() => getWorkspaceProposals(workspace), [workspace]);
  const latestProposal = proposals[0] ?? null;

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      workspace,
      sessionId: workspace.sessionId,
      budgetScope: workspace.budgetScope,
      proposals,
      latestProposal,
      storageWarning,
      updateWorkspace,
      applyQueryResponse,
      applyProposalUpdate,
      applyConstraintsResponse,
      expiredSessionId,
      unavailableProposals,
      backendConfirmedProposals,
      markSessionExpired,
      markProposalUnavailable,
      clearProposalUnavailable,
    }),
    [
      workspace,
      proposals,
      latestProposal,
      storageWarning,
      updateWorkspace,
      applyQueryResponse,
      applyProposalUpdate,
      applyConstraintsResponse,
      expiredSessionId,
      unavailableProposals,
      backendConfirmedProposals,
      markSessionExpired,
      markProposalUnavailable,
      clearProposalUnavailable,
    ]
  );

  return (
    <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within a WorkspaceProvider");
  }
  return context;
}
