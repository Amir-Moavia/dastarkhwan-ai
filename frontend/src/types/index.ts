export interface Customer {
  customer_id: string;
  name: string;
  registration_date: string;
  city: string;
  total_orders: number;
  favourite_category: string;
  last_order_date: string;
  customer_status: string;
}

export interface MenuItem {
  item_id: string;
  name: string;
  category: string;
  selling_price_pkr: number;
  food_cost_pkr: number;
  is_available: boolean;
}

export interface OrderItem {
  item_id: string;
  quantity: number;
  unit_price_pkr: number;
}

export interface SaleOrder {
  order_id: string;
  customer_id: string;
  order_date: string;
  items: OrderItem[];
  channel: string;
  order_status: string;
  total_amount_pkr: number;
}

export interface CampaignRules {
  monthly_budget_pkr: number;
  max_discount_pct: number;
  min_profit_margin_pct: number;
  allowed_campaign_channels: string[];
  excluded_days: string[];
}

export interface DashboardData {
  customers: Customer[];
  menu: MenuItem[];
  sales: SaleOrder[];
  campaignRules: CampaignRules;
}

export type CustomerSegmentName =
  | "new"
  | "never_purchased"
  | "recently_inactive_high_ticket"
  | "recently_inactive_low_ticket"
  | "frequent"
  | "high_ticket_active"
  | "occasional";

export const SEGMENT_LABELS: Record<CustomerSegmentName, string> = {
  new: "New customers",
  never_purchased: "Never purchased",
  recently_inactive_high_ticket: "Recently inactive (high ticket)",
  recently_inactive_low_ticket: "Recently inactive (low ticket)",
  frequent: "Frequent customers",
  high_ticket_active: "High-ticket active",
  occasional: "Occasional customers",
};

export interface DateRange {
  startDate: string;
  endDate: string;
}

export interface PeriodSalesMetrics {
  dateRange: DateRange;
  completedRevenuePkr: number;
  completedOrderCount: number;
  cancelledOrderCount: number;
  cancelledPotentialValuePkr: number;
  averageOrderValuePkr: number;
  zeroDenominatorFlagged: boolean;
}

export interface ChannelSalesComparison {
  channel: string;
  baselineCompletedRevenuePkr: number;
  currentCompletedRevenuePkr: number;
  deltaRevenuePkr: number;
  baselineCompletedOrders: number;
  currentCompletedOrders: number;
  baselineCancelledOrders: number;
  currentCancelledOrders: number;
}

export interface AnalyzeSalesOutput {
  dayType: "all" | "weekend" | "weekday";
  channelFilter: Channel | "all";
  baseline: PeriodSalesMetrics;
  current: PeriodSalesMetrics;
  deltaRevenuePkr: number;
  deltaRevenuePct: number;
  percentageDenominatorZeroFlagged: boolean;
  byChannel: ChannelSalesComparison[];
  evidence: EvidenceReferences;
}

export interface EvidenceReferences {
  orderIds?: string[];
  customerIds?: string[];
  itemIds?: string[];
  dateRanges?: DateRange[];
}

export interface ToolExecutionTrace {
  traceId: string;
  toolName: string;
  status: "success" | "error";
  startedAt: string;
  completedAt: string;
  durationMs: number;
  sanitizedArgs: unknown;
  resultSummary?: string;
  evidence?: EvidenceReferences;
  error?: string;
}

export interface BudgetScopeInfo {
  scope: "session_in_memory_only";
  sessionApprovedDiscountSpendPkr: number;
  monthlyBudgetLimitPkr: number;
  note: string;
}

export interface AgentQueryRequest {
  sessionId?: string;
  investigationId?: string;
  newInvestigation?: boolean;
  message: string;
}

export type InvestigationStatus = "draft" | "active" | "tool_limit_reached";

export type AgentResponseSource = "gemini_analysis" | "deterministic_limit_summary";

export type ProposalStatus =
  | "PROPOSED"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "INVALIDATED";

export type Channel = "dine_in" | "takeaway" | "delivery";

export type DayOfWeek =
  | "Sunday"
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday";

export interface CampaignBasketItem {
  item_id: string;
  quantity: number;
}

export type DiscountScope =
  | {
      type: "full_basket";
      basketItems: CampaignBasketItem[];
    }
  | {
      type: "selected_items";
      itemIds: string[];
      basketItems: CampaignBasketItem[];
    }
  | {
      type: "category";
      categories: string[];
      basketItems: CampaignBasketItem[];
    };

export interface CampaignAssumptions {
  eligibleCustomerCount: number;
  expectedRedemptionRate: number;
  discountPct: number;
  discountScope: DiscountScope;
  channel: Channel;
  scheduledDays: DayOfWeek[];
  referenceDate: string;
  simulationPeriod?: DateRange;
}

export interface CampaignFinancials {
  derivedRedemptionCount: number;
  grossRevenuePkr: number;
  eligibleGrossRevenuePkr: number;
  discountExpenditurePkr: number;
  discountedRevenuePkr: number;
  foodCostPkr: number;
  contributionProfitPkr: number;
  contributionMarginPct: number;
  zeroDenominatorFlagged: boolean;
}

/** Kept as an alias for existing imports; the backend calls this CampaignFinancials. */
export type ProposalFinancials = CampaignFinancials;

export type EligibleCustomerCountSource = "verified_segment" | "explicit_assumption";

export interface CampaignSimulationResult {
  campaignId: string;
  name: string;
  targetSegment?: CustomerSegmentName;
  eligibleCustomerCountSource: EligibleCustomerCountSource;
  assumptions: CampaignAssumptions;
  pricingReference: {
    referenceDate: string;
    menuItemsUsed: Array<{
      itemId: string;
      sellingPricePkr: number;
      foodCostPkr: number;
    }>;
  };
  projectedFinancials: CampaignFinancials;
  evidence: EvidenceReferences;
}

export interface CompareCampaignsOutput {
  simulations: CampaignSimulationResult[];
  evidence: EvidenceReferences;
}

export interface ValidationCheck {
  name: string;
  passed: boolean;
  actualValue: string | number | boolean;
  limitValue: string | number | boolean;
  message: string;
}

export interface ValidationViolation {
  code: string;
  message: string;
}

export interface ValidateCampaignOutput {
  campaignId: string;
  valid: boolean;
  eligibleCustomerCountSource: EligibleCustomerCountSource;
  checks: ValidationCheck[];
  violations: ValidationViolation[];
  recalculatedFinancials: CampaignFinancials | null;
  assumptionsUsed: CampaignAssumptions;
  remainingBudgetBeforePkr: number;
  remainingBudgetAfterPkr: number | null;
  evidence: EvidenceReferences;
}

export interface CampaignProposal {
  proposalId: string;
  campaignId: string;
  investigationId: string;
  targetSegment?: CustomerSegmentName;
  status: ProposalStatus;
  executed: false;
  createdAt: string;
  decidedAt?: string;
  rejectionFeedback?: string;
  invalidationReason?: string;
  supersededByProposalId?: string;
  assumptions: CampaignAssumptions;
  validation: ValidateCampaignOutput;
  rulesSnapshot: CampaignRules;
  sessionApprovedSpendAtCreationPkr: number;
}

/** Kept as an alias for existing imports; the backend calls this CampaignProposal. */
export type CampaignProposalSummary = CampaignProposal;

export interface AgentQueryResponse {
  sessionId: string;
  investigationId: string;
  status: "active" | "tool_limit_reached";
  responseSource: AgentResponseSource;
  toolCallsExecuted: number;
  maxToolCalls: number;
  answer: string;
  evidence: EvidenceReferences;
  traces: ToolExecutionTrace[];
  campaignComparisons: CompareCampaignsOutput[];
  salesAnalyses: AnalyzeSalesOutput[];
  proposal?: CampaignProposal;
  budgetScope: BudgetScopeInfo;
}

export interface AgentApproveRequest {
  sessionId: string;
  proposalId: string;
}

export interface AgentApproveResponse {
  sessionId: string;
  proposal: CampaignProposal;
  idempotent: boolean;
  executed: false;
  budgetScope: BudgetScopeInfo;
}

export interface AgentRejectRequest {
  sessionId: string;
  proposalId: string;
  feedback: string;
}

export interface AgentRejectResponse {
  sessionId: string;
  proposal: CampaignProposal;
  executed: false;
  budgetScope: BudgetScopeInfo;
}

export interface AgentConstraintsResponse {
  sessionId: string;
  activeRules: CampaignRules;
  invalidatedProposals: CampaignProposal[];
  budgetScope: BudgetScopeInfo;
}

export type Page =
  | "Overview"
  | "Sales Analysis"
  | "Customers"
  | "Menu Performance"
  | "AI Investigation"
  | "Campaigns";
