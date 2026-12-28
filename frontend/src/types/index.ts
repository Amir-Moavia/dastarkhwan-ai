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

export interface CampaignBasketItem {
  item_id: string;
  quantity: number;
}

export type DiscountScope =
  | { type: "full_basket"; basketItems: CampaignBasketItem[] }
  | { type: "selected_items"; itemIds: string[]; basketItems: CampaignBasketItem[] }
  | { type: "category"; categories: string[]; basketItems: CampaignBasketItem[] };

export interface CampaignAssumptions {
  eligibleCustomerCount: number;
  expectedRedemptionRate: number;
  discountPct: number;
  discountScope: DiscountScope;
  channel: string;
  scheduledDays: string[];
  referenceDate: string;
  simulationPeriod?: DateRange;
}

export interface ProposalFinancials {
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

export interface CampaignProposalSummary {
  proposalId: string;
  campaignId: string;
  investigationId: string;
  targetSegment?: CustomerSegmentName;
  status: ProposalStatus;
  executed: false;
  createdAt: string;
  assumptions?: CampaignAssumptions;
  validation?: {
    valid: boolean;
    eligibleCustomerCountSource?: "verified_segment" | "explicit_assumption";
    recalculatedFinancials: ProposalFinancials | null;
  };
}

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
  proposal?: CampaignProposalSummary;
  budgetScope: BudgetScopeInfo;
}

export type Page =
  | "Overview"
  | "Sales Analysis"
  | "Customers"
  | "Menu Performance"
  | "AI Investigation"
  | "Campaigns";
