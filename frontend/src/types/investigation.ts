import type {
  AgentResponseSource,
  AnalyzeSalesOutput,
  BudgetScopeInfo,
  CompareCampaignsOutput,
  CampaignRules,
  CampaignProposalSummary,
  EvidenceReferences,
  InvestigationStatus,
  ToolExecutionTrace,
} from "./index";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  responseSource?: AgentResponseSource;
  toolCallsExecuted?: number;
  maxToolCalls?: number;
  evidence?: EvidenceReferences;
  traces?: ToolExecutionTrace[];
  campaignComparisons?: CompareCampaignsOutput[];
  salesAnalyses?: AnalyzeSalesOutput[];
  proposal?: CampaignProposalSummary;
}

export interface StoredInvestigation {
  localId: string;
  investigationId: string | null;
  title: string;
  status: InvestigationStatus;
  toolCallsExecuted: number;
  maxToolCalls: number | null;
  messages: ChatMessage[];
  traces: ToolExecutionTrace[];
  evidence: EvidenceReferences;
  proposal?: CampaignProposalSummary;
}

export interface PersistedWorkspace {
  sessionId: string | null;
  campaignRulesSnapshot?: { sessionId: string; rules: CampaignRules } | null;
  budgetScope: BudgetScopeInfo | null;
  investigations: StoredInvestigation[];
  activeLocalId: string;
}

export interface WorkspaceError {
  message: string;
  code?: string;
}
