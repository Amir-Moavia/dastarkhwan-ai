import type { CampaignRules, Customer, SaleOrder } from "./data.js";
import type { ExecutionTracer, ToolExecutionTrace } from "../agent/executionTrace.js";

export type DayType = "all" | "weekend" | "weekday";
export type Channel = "dine_in" | "takeaway" | "delivery";
export type DayOfWeek =
  | "Sunday"
  | "Monday"
  | "Tuesday"
  | "Wednesday"
  | "Thursday"
  | "Friday"
  | "Saturday";

export interface DateRange {
  startDate: string; // YYYY-MM-DD (inclusive)
  endDate: string; // YYYY-MM-DD (inclusive)
}

export interface DatasetCoverage {
  hasUsableSalesDateCoverage: boolean;
  earliestOrderDate: string | null;
  latestOrderDate: string | null;
  totalOrderCount: number;
  completedOrderCount: number;
  cancelledOrderCount: number;
}

export interface EvidenceReferences {
  orderIds?: string[];
  customerIds?: string[];
  itemIds?: string[];
  dateRanges?: DateRange[];
}

export interface ToolError {
  code: string;
  message: string;
  details?: string[];
}

export interface ToolResult<T> {
  ok: boolean;
  data?: T;
  error?: ToolError;
  evidence: EvidenceReferences;
}

// 1. analyzeSales
export interface AnalyzeSalesInput {
  baselinePeriod: DateRange;
  currentPeriod: DateRange;
  dayType?: DayType;
  channel?: Channel;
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
  dayType: DayType;
  channelFilter: Channel | "all";
  baseline: PeriodSalesMetrics;
  current: PeriodSalesMetrics;
  deltaRevenuePkr: number;
  deltaRevenuePct: number;
  percentageDenominatorZeroFlagged: boolean;
  byChannel: ChannelSalesComparison[];
  evidence: EvidenceReferences;
}

// 2. segmentCustomers
export type CustomerSegmentName =
  | "new"
  | "never_purchased"
  | "recently_inactive_high_ticket"
  | "recently_inactive_low_ticket"
  | "frequent"
  | "high_ticket_active"
  | "occasional";

export interface SegmentCustomersInput {
  referenceDate: string; // YYYY-MM-DD
  windowDays?: number; // default 28
  highTicketThresholdPkr?: number; // default 2500
  frequentMinOrders?: number; // default 3 (minimum allowed: 3)
}

export interface SegmentCustomerDetail {
  customerId: string;
  name: string;
  city: string;
  registrationDate: string;
  completedOrderCount: number;
  cancelledOrderCount: number;
  completedSpendPkr: number;
  averageTicketPkr: number;
  lastCompletedOrderDate: string | null;
  channelsUsed: string[];
  primarySegment: CustomerSegmentName;
}

export interface CustomerSegmentSummary {
  segment: CustomerSegmentName;
  customerCount: number;
  totalCompletedSpendPkr: number;
  averageTicketPkr: number;
  customerIds: string[];
}

export interface SegmentCustomersOutput {
  referenceDate: string;
  currentWindow: DateRange;
  historyWindow: DateRange;
  totalCustomers: number;
  totalCompletedRevenuePkr: number;
  segments: CustomerSegmentSummary[];
  customers: SegmentCustomerDetail[];
  evidence: {
    customerIds: string[];
    lifetimeOrderIds: string[];
    historyWindowOrderIds: string[];
    dateRanges: DateRange[];
  };
}

// 3. analyzeCustomer
export interface AnalyzeCustomerInput {
  customerId: string;
}

export interface PurchasedMenuItemSummary {
  itemId: string;
  name: string;
  category: string;
  quantity: number;
  grossRevenuePkr: number;
}

export interface AnalyzeCustomerOutput {
  customer: Customer;
  completedOrderCount: number;
  cancelledOrderCount: number;
  completedSpendPkr: number;
  averageCompletedOrderValuePkr: number;
  zeroDenominatorFlagged: boolean;
  lastCompletedOrderDate: string | null;
  channelDistribution: Record<string, number>;
  purchasedItems: PurchasedMenuItemSummary[];
  orders: SaleOrder[];
  evidence: EvidenceReferences;
}

// 4. analyzeMenuPerformance
export interface AnalyzeMenuPerformanceInput {
  dateRange?: DateRange;
  category?: string;
}

export interface MenuItemPerformance {
  itemId: string;
  name: string;
  category: string;
  isAvailable: boolean;
  unitsSold: number;
  grossRevenuePkr: number;
  foodCostPkr: number;
  contributionProfitPkr: number;
  contributionMarginPct: number;
  zeroDenominatorFlagged: boolean;
}

export interface MenuCategoryPerformance {
  category: string;
  unitsSold: number;
  grossRevenuePkr: number;
  foodCostPkr: number;
  contributionProfitPkr: number;
  contributionMarginPct: number;
  zeroDenominatorFlagged: boolean;
}

export interface AnalyzeMenuPerformanceOutput {
  dateRange?: DateRange;
  categoryFilter?: string;
  items: MenuItemPerformance[];
  categories: MenuCategoryPerformance[];
  totalGrossRevenuePkr: number;
  totalFoodCostPkr: number;
  totalContributionProfitPkr: number;
  totalContributionMarginPct: number;
  evidence: EvidenceReferences;
}

// 5. compareCampaigns & 6. validateCampaign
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
  expectedRedemptionRate: number; // finite number in [0, 1]
  discountPct: number; // finite number in [0, 100]
  discountScope: DiscountScope;
  channel: Channel;
  scheduledDays: DayOfWeek[];
  referenceDate: string; // YYYY-MM-DD
  /** Intended campaign period for scheduling/reference. Does not affect revenue calculations directly. */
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

export type EligibleCustomerCountSource = "verified_segment" | "explicit_assumption";

export interface CampaignCandidate {
  campaignId: string;
  name: string;
  targetSegment?: CustomerSegmentName;
  assumptions: CampaignAssumptions;
}

export interface CompareCampaignsInput {
  candidates: CampaignCandidate[];
}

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

export interface ValidateCampaignInput {
  campaignId: string;
  targetSegment?: CustomerSegmentName;
  assumptions: CampaignAssumptions;
  campaignRules: CampaignRules;
  previouslyApprovedDiscountSpendPkr?: number;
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

// ============================================================
// Phase 2C: Orchestration, Session, Investigation & Proposals
// ============================================================

export type ProposalStatus =
  | "PROPOSED"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED"
  | "INVALIDATED";

export type ResponseSource = "gemini_analysis" | "deterministic_limit_summary";

export interface BudgetScopeInfo {
  scope: "session_in_memory_only";
  sessionApprovedDiscountSpendPkr: number;
  monthlyBudgetLimitPkr: number;
  note: string;
}

export interface CampaignProposal {
  proposalId: string;
  campaignId: string;
  investigationId: string;
  targetSegment?: CustomerSegmentName;
  status: ProposalStatus;
  executed: false; // prototype never launches campaigns or sends real messages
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

export type InvestigationStatus = "active" | "tool_limit_reached";

export interface Investigation {
  investigationId: string;
  status: InvestigationStatus;
  toolCallsExecuted: number;
  maxToolCalls: number;
  conversationHistory: unknown[]; // @google/genai Content[]
  evidence: EvidenceReferences;
  traces: ToolExecutionTrace[];
  activeProposalId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvestigationSession {
  sessionId: string;
  ownerUid: string;
  createdAt: number;
  lastAccessedAt: number;
  activeRules: CampaignRules;
  sessionApprovedDiscountSpendPkr: number;
  investigations: Map<string, Investigation>;
  proposals: Map<string, CampaignProposal>;
  tracer: ExecutionTracer;
}

export interface AgentQueryRequest {
  sessionId?: string;
  investigationId?: string;
  newInvestigation?: boolean;
  message: string;
}

export interface AgentQueryResponse {
  sessionId: string;
  investigationId: string;
  status: InvestigationStatus;
  responseSource: ResponseSource;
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

export interface AgentRejectRequest {
  sessionId: string;
  proposalId: string;
  feedback: string;
}

export interface AgentConstraintsRequest {
  sessionId: string;
  campaignRules: CampaignRules;
}
