import type {
  BudgetScopeInfo,
  CampaignAssumptions,
  CampaignBasketItem,
  CampaignFinancials,
  CampaignProposal,
  CampaignRules,
  CampaignSimulationResult,
  AnalyzeSalesOutput,
  ChannelSalesComparison,
  Channel,
  CompareCampaignsOutput,
  CustomerSegmentName,
  DateRange,
  DayOfWeek,
  DiscountScope,
  EligibleCustomerCountSource,
  EvidenceReferences,
  PeriodSalesMetrics,
  ProposalStatus,
  ValidateCampaignOutput,
  ValidationCheck,
  ValidationViolation,
} from "../types";
import { SEGMENT_LABELS } from "../types";

const CHANNELS: ReadonlySet<Channel> = new Set(["dine_in", "takeaway", "delivery"]);

const WEEKDAYS: ReadonlySet<DayOfWeek> = new Set([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);

const PROPOSAL_STATUSES: ReadonlySet<ProposalStatus> = new Set([
  "PROPOSED",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "INVALIDATED",
]);

const ELIGIBLE_CUSTOMER_COUNT_SOURCES: ReadonlySet<EligibleCustomerCountSource> = new Set([
  "verified_segment",
  "explicit_assumption",
]);

const FINANCIAL_NUMBER_KEYS = [
  "derivedRedemptionCount",
  "grossRevenuePkr",
  "eligibleGrossRevenuePkr",
  "discountExpenditurePkr",
  "discountedRevenuePkr",
  "foodCostPkr",
  "contributionProfitPkr",
  "contributionMarginPct",
] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseDateRange(value: unknown): DateRange | null {
  if (
    !isRecord(value) ||
    typeof value.startDate !== "string" ||
    typeof value.endDate !== "string"
  ) {
    return null;
  }
  return { startDate: value.startDate, endDate: value.endDate };
}

export function parseEvidenceReferences(value: unknown): EvidenceReferences | null {
  if (!isRecord(value)) return null;
  if (value.orderIds !== undefined && !isStringArray(value.orderIds)) return null;
  if (value.customerIds !== undefined && !isStringArray(value.customerIds)) return null;
  if (value.itemIds !== undefined && !isStringArray(value.itemIds)) return null;

  let dateRanges: DateRange[] | undefined;
  if (value.dateRanges !== undefined) {
    if (!Array.isArray(value.dateRanges)) return null;
    const parsedRanges: DateRange[] = [];
    for (const range of value.dateRanges) {
      if (
        !isRecord(range) ||
        typeof range.startDate !== "string" ||
        typeof range.endDate !== "string"
      ) {
        return null;
      }
      parsedRanges.push({ startDate: range.startDate, endDate: range.endDate });
    }
    dateRanges = parsedRanges;
  }

  const evidence: EvidenceReferences = {};
  if (value.orderIds !== undefined) evidence.orderIds = [...value.orderIds];
  if (value.customerIds !== undefined) evidence.customerIds = [...value.customerIds];
  if (value.itemIds !== undefined) evidence.itemIds = [...value.itemIds];
  if (dateRanges !== undefined) evidence.dateRanges = dateRanges;
  return evidence;
}

function parsePeriodSalesMetrics(value: unknown): PeriodSalesMetrics | null {
  if (!isRecord(value)) return null;
  const dateRange = parseDateRange(value.dateRange);
  if (
    !dateRange ||
    !isFiniteNumber(value.completedRevenuePkr) ||
    !isFiniteNumber(value.completedOrderCount) ||
    !Number.isInteger(value.completedOrderCount) ||
    value.completedOrderCount < 0 ||
    !isFiniteNumber(value.cancelledOrderCount) ||
    !Number.isInteger(value.cancelledOrderCount) ||
    value.cancelledOrderCount < 0 ||
    !isFiniteNumber(value.cancelledPotentialValuePkr) ||
    !isFiniteNumber(value.averageOrderValuePkr) ||
    typeof value.zeroDenominatorFlagged !== "boolean"
  ) {
    return null;
  }
  return {
    dateRange,
    completedRevenuePkr: value.completedRevenuePkr,
    completedOrderCount: value.completedOrderCount,
    cancelledOrderCount: value.cancelledOrderCount,
    cancelledPotentialValuePkr: value.cancelledPotentialValuePkr,
    averageOrderValuePkr: value.averageOrderValuePkr,
    zeroDenominatorFlagged: value.zeroDenominatorFlagged,
  };
}

function isValidSalesDateRange(range: DateRange): boolean {
  const validIsoDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  return (
    validIsoDate(range.startDate) &&
    validIsoDate(range.endDate) &&
    range.startDate <= range.endDate
  );
}

function parseChannelSalesComparison(value: unknown): ChannelSalesComparison | null {
  if (!isRecord(value) || !isNonEmptyString(value.channel)) return null;
  const numericFields = [
    "baselineCompletedRevenuePkr",
    "currentCompletedRevenuePkr",
    "deltaRevenuePkr",
    "baselineCompletedOrders",
    "currentCompletedOrders",
    "baselineCancelledOrders",
    "currentCancelledOrders",
  ] as const;
  if (numericFields.some((field) => !isFiniteNumber(value[field]))) return null;
  if (
    numericFields.slice(3).some(
      (field) => !Number.isInteger(value[field]) || (value[field] as number) < 0
    )
  ) {
    return null;
  }
  return {
    channel: value.channel,
    baselineCompletedRevenuePkr: value.baselineCompletedRevenuePkr as number,
    currentCompletedRevenuePkr: value.currentCompletedRevenuePkr as number,
    deltaRevenuePkr: value.deltaRevenuePkr as number,
    baselineCompletedOrders: value.baselineCompletedOrders as number,
    currentCompletedOrders: value.currentCompletedOrders as number,
    baselineCancelledOrders: value.baselineCancelledOrders as number,
    currentCancelledOrders: value.currentCancelledOrders as number,
  };
}

export function parseAnalyzeSalesOutput(value: unknown): AnalyzeSalesOutput | null {
  if (!isRecord(value)) return null;
  if (
    (value.dayType !== "all" && value.dayType !== "weekend" && value.dayType !== "weekday") ||
    (value.channelFilter !== "all" && !CHANNELS.has(value.channelFilter as Channel)) ||
    !isFiniteNumber(value.deltaRevenuePkr) ||
    !isFiniteNumber(value.deltaRevenuePct) ||
    typeof value.percentageDenominatorZeroFlagged !== "boolean" ||
    !Array.isArray(value.byChannel)
  ) {
    return null;
  }
  const baseline = parsePeriodSalesMetrics(value.baseline);
  const current = parsePeriodSalesMetrics(value.current);
  const evidence = parseEvidenceReferences(value.evidence);
  if (
    !baseline ||
    !current ||
    !isValidSalesDateRange(baseline.dateRange) ||
    !isValidSalesDateRange(current.dateRange) ||
    !evidence ||
    evidence.customerIds !== undefined ||
    evidence.itemIds !== undefined ||
    !Array.isArray(evidence.dateRanges) ||
    evidence.dateRanges.length !== 2 ||
    !evidence.dateRanges.every(isValidSalesDateRange)
  ) {
    return null;
  }
  const byChannel: ChannelSalesComparison[] = [];
  for (const entry of value.byChannel) {
    const parsed = parseChannelSalesComparison(entry);
    if (!parsed) return null;
    byChannel.push(parsed);
  }
  return {
    dayType: value.dayType,
    channelFilter: value.channelFilter as AnalyzeSalesOutput["channelFilter"],
    baseline,
    current,
    deltaRevenuePkr: value.deltaRevenuePkr,
    deltaRevenuePct: value.deltaRevenuePct,
    percentageDenominatorZeroFlagged: value.percentageDenominatorZeroFlagged,
    byChannel,
    evidence,
  };
}

export function parseCampaignRules(value: unknown): CampaignRules | null {
  if (!isRecord(value)) return null;
  if (
    !isFiniteNumber(value.monthly_budget_pkr) ||
    value.monthly_budget_pkr <= 0 ||
    !isFiniteNumber(value.max_discount_pct) ||
    value.max_discount_pct < 0 ||
    value.max_discount_pct > 100 ||
    !isFiniteNumber(value.min_profit_margin_pct) ||
    value.min_profit_margin_pct < 0 ||
    value.min_profit_margin_pct > 100 ||
    !isStringArray(value.allowed_campaign_channels) ||
    value.allowed_campaign_channels.length === 0 ||
    !value.allowed_campaign_channels.every((channel) => CHANNELS.has(channel as Channel)) ||
    !isStringArray(value.excluded_days)
  ) {
    return null;
  }
  if (!value.excluded_days.every((day) => WEEKDAYS.has(day as DayOfWeek))) return null;
  return {
    monthly_budget_pkr: value.monthly_budget_pkr,
    max_discount_pct: value.max_discount_pct,
    min_profit_margin_pct: value.min_profit_margin_pct,
    allowed_campaign_channels: [...value.allowed_campaign_channels],
    excluded_days: [...value.excluded_days],
  };
}

function parseCampaignBasketItems(value: unknown): CampaignBasketItem[] | null {
  if (!Array.isArray(value)) return null;
  const items: CampaignBasketItem[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !isNonEmptyString(entry.item_id) ||
      !isFiniteNumber(entry.quantity)
    ) {
      return null;
    }
    items.push({ item_id: entry.item_id, quantity: entry.quantity });
  }
  return items;
}

export function parseDiscountScope(value: unknown): DiscountScope | null {
  if (!isRecord(value)) return null;
  const basketItems = parseCampaignBasketItems(value.basketItems);
  if (!basketItems) return null;

  if (value.type === "full_basket") {
    return { type: "full_basket", basketItems };
  }
  if (value.type === "selected_items") {
    if (!isStringArray(value.itemIds)) return null;
    return { type: "selected_items", itemIds: [...value.itemIds], basketItems };
  }
  if (value.type === "category") {
    if (!isStringArray(value.categories)) return null;
    return { type: "category", categories: [...value.categories], basketItems };
  }
  return null;
}

export function parseCampaignAssumptions(value: unknown): CampaignAssumptions | null {
  if (!isRecord(value)) return null;
  if (
    !isFiniteNumber(value.eligibleCustomerCount) ||
    !isFiniteNumber(value.expectedRedemptionRate) ||
    !isFiniteNumber(value.discountPct) ||
    typeof value.channel !== "string" ||
    !CHANNELS.has(value.channel as Channel) ||
    !Array.isArray(value.scheduledDays) ||
    !value.scheduledDays.every(
      (day) => typeof day === "string" && WEEKDAYS.has(day as DayOfWeek)
    ) ||
    !isNonEmptyString(value.referenceDate)
  ) {
    return null;
  }

  const discountScope = parseDiscountScope(value.discountScope);
  if (!discountScope) return null;

  const assumptions: CampaignAssumptions = {
    eligibleCustomerCount: value.eligibleCustomerCount,
    expectedRedemptionRate: value.expectedRedemptionRate,
    discountPct: value.discountPct,
    discountScope,
    channel: value.channel as Channel,
    scheduledDays: [...value.scheduledDays] as DayOfWeek[],
    referenceDate: value.referenceDate,
  };

  if (value.simulationPeriod !== undefined) {
    const simulationPeriod = parseDateRange(value.simulationPeriod);
    if (!simulationPeriod) return null;
    assumptions.simulationPeriod = simulationPeriod;
  }

  return assumptions;
}

export function parseCampaignFinancials(value: unknown): CampaignFinancials | null {
  if (!isRecord(value)) return null;
  if (typeof value.zeroDenominatorFlagged !== "boolean") return null;
  for (const key of FINANCIAL_NUMBER_KEYS) {
    if (!isFiniteNumber(value[key])) return null;
  }
  return {
    derivedRedemptionCount: value.derivedRedemptionCount as number,
    grossRevenuePkr: value.grossRevenuePkr as number,
    eligibleGrossRevenuePkr: value.eligibleGrossRevenuePkr as number,
    discountExpenditurePkr: value.discountExpenditurePkr as number,
    discountedRevenuePkr: value.discountedRevenuePkr as number,
    foodCostPkr: value.foodCostPkr as number,
    contributionProfitPkr: value.contributionProfitPkr as number,
    contributionMarginPct: value.contributionMarginPct as number,
    zeroDenominatorFlagged: value.zeroDenominatorFlagged,
  };
}

export function parseCampaignSimulationResult(value: unknown): CampaignSimulationResult | null {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.campaignId) ||
    !isNonEmptyString(value.name) ||
    typeof value.eligibleCustomerCountSource !== "string" ||
    !ELIGIBLE_CUSTOMER_COUNT_SOURCES.has(
      value.eligibleCustomerCountSource as EligibleCustomerCountSource
    )
  ) {
    return null;
  }
  if (
    value.targetSegment !== undefined &&
    !isCustomerSegmentName(value.targetSegment)
  ) {
    return null;
  }

  const assumptions = parseCampaignAssumptions(value.assumptions);
  const projectedFinancials = parseCampaignFinancials(value.projectedFinancials);
  const evidence = parseEvidenceReferences(value.evidence);
  if (
    !assumptions ||
    !Number.isSafeInteger(assumptions.eligibleCustomerCount) ||
    assumptions.eligibleCustomerCount < 0 ||
    assumptions.expectedRedemptionRate < 0 ||
    assumptions.expectedRedemptionRate > 1 ||
    assumptions.discountPct < 0 ||
    assumptions.discountPct > 100 ||
    assumptions.scheduledDays.length === 0 ||
    !projectedFinancials ||
    !evidence ||
    !isRecord(value.pricingReference)
  ) {
    return null;
  }

  const pricingReference = value.pricingReference;
  if (
    !isNonEmptyString(pricingReference.referenceDate) ||
    !Array.isArray(pricingReference.menuItemsUsed)
  ) {
    return null;
  }
  const menuItemsUsed: CampaignSimulationResult["pricingReference"]["menuItemsUsed"] = [];
  for (const item of pricingReference.menuItemsUsed) {
    if (
      !isRecord(item) ||
      !isNonEmptyString(item.itemId) ||
      !isFiniteNumber(item.sellingPricePkr) ||
      !isFiniteNumber(item.foodCostPkr)
    ) {
      return null;
    }
    menuItemsUsed.push({
      itemId: item.itemId,
      sellingPricePkr: item.sellingPricePkr,
      foodCostPkr: item.foodCostPkr,
    });
  }

  return {
    campaignId: value.campaignId,
    name: value.name,
    ...(value.targetSegment !== undefined
      ? { targetSegment: value.targetSegment }
      : {}),
    eligibleCustomerCountSource:
      value.eligibleCustomerCountSource as EligibleCustomerCountSource,
    assumptions,
    pricingReference: { referenceDate: pricingReference.referenceDate, menuItemsUsed },
    projectedFinancials,
    evidence,
  };
}

export function parseCompareCampaignsOutput(value: unknown): CompareCampaignsOutput | null {
  if (!isRecord(value) || !Array.isArray(value.simulations) || value.simulations.length < 2) {
    return null;
  }
  const evidence = parseEvidenceReferences(value.evidence);
  if (!evidence) return null;
  const simulations: CampaignSimulationResult[] = [];
  for (const item of value.simulations) {
    const simulation = parseCampaignSimulationResult(item);
    if (!simulation) return null;
    simulations.push(simulation);
  }
  return { simulations, evidence };
}

function isValidationValue(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "boolean" || isFiniteNumber(value);
}

export function parseValidationCheck(value: unknown): ValidationCheck | null {
  if (!isRecord(value)) return null;
  if (
    !isNonEmptyString(value.name) ||
    typeof value.passed !== "boolean" ||
    !isValidationValue(value.actualValue) ||
    !isValidationValue(value.limitValue) ||
    typeof value.message !== "string"
  ) {
    return null;
  }
  return {
    name: value.name,
    passed: value.passed,
    actualValue: value.actualValue as string | number | boolean,
    limitValue: value.limitValue as string | number | boolean,
    message: value.message,
  };
}

export function parseValidationViolation(value: unknown): ValidationViolation | null {
  if (!isRecord(value)) return null;
  if (typeof value.code !== "string" || value.code.trim().length === 0) return null;
  if (typeof value.message !== "string") return null;
  return { code: value.code, message: value.message };
}

export function parseValidateCampaignOutput(value: unknown): ValidateCampaignOutput | null {
  if (!isRecord(value)) return null;
  if (
    !isNonEmptyString(value.campaignId) ||
    typeof value.valid !== "boolean" ||
    typeof value.eligibleCustomerCountSource !== "string" ||
    !ELIGIBLE_CUSTOMER_COUNT_SOURCES.has(
      value.eligibleCustomerCountSource as EligibleCustomerCountSource
    ) ||
    !Array.isArray(value.checks) ||
    !Array.isArray(value.violations) ||
    !isFiniteNumber(value.remainingBudgetBeforePkr)
  ) {
    return null;
  }

  const checks: ValidationCheck[] = [];
  for (const check of value.checks) {
    const parsedCheck = parseValidationCheck(check);
    if (!parsedCheck) return null;
    checks.push(parsedCheck);
  }

  const violations: ValidationViolation[] = [];
  for (const violation of value.violations) {
    const parsedViolation = parseValidationViolation(violation);
    if (!parsedViolation) return null;
    violations.push(parsedViolation);
  }

  let recalculatedFinancials: CampaignFinancials | null;
  if (value.recalculatedFinancials === null) {
    recalculatedFinancials = null;
  } else {
    const parsedFinancials = parseCampaignFinancials(value.recalculatedFinancials);
    if (!parsedFinancials) return null;
    recalculatedFinancials = parsedFinancials;
  }

  const assumptionsUsed = parseCampaignAssumptions(value.assumptionsUsed);
  if (!assumptionsUsed) return null;

  let remainingBudgetAfterPkr: number | null;
  if (value.remainingBudgetAfterPkr === null) {
    remainingBudgetAfterPkr = null;
  } else if (isFiniteNumber(value.remainingBudgetAfterPkr)) {
    remainingBudgetAfterPkr = value.remainingBudgetAfterPkr;
  } else {
    return null;
  }

  const evidence = parseEvidenceReferences(value.evidence);
  if (!evidence) return null;

  return {
    campaignId: value.campaignId,
    valid: value.valid,
    eligibleCustomerCountSource: value.eligibleCustomerCountSource as EligibleCustomerCountSource,
    checks,
    violations,
    recalculatedFinancials,
    assumptionsUsed,
    remainingBudgetBeforePkr: value.remainingBudgetBeforePkr,
    remainingBudgetAfterPkr,
    evidence,
  };
}

export function parseBudgetScopeInfo(value: unknown): BudgetScopeInfo | null {
  if (!isRecord(value)) return null;
  if (
    value.scope !== "session_in_memory_only" ||
    !isFiniteNumber(value.sessionApprovedDiscountSpendPkr) ||
    !isFiniteNumber(value.monthlyBudgetLimitPkr) ||
    typeof value.note !== "string"
  ) {
    return null;
  }
  return {
    scope: "session_in_memory_only",
    sessionApprovedDiscountSpendPkr: value.sessionApprovedDiscountSpendPkr,
    monthlyBudgetLimitPkr: value.monthlyBudgetLimitPkr,
    note: value.note,
  };
}

function isCustomerSegmentName(value: unknown): value is CustomerSegmentName {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SEGMENT_LABELS, value)
  );
}

export function parseCampaignProposal(value: unknown): CampaignProposal | null {
  if (!isRecord(value)) return null;
  if (
    !isNonEmptyString(value.proposalId) ||
    !isNonEmptyString(value.campaignId) ||
    !isNonEmptyString(value.investigationId) ||
    typeof value.status !== "string" ||
    !PROPOSAL_STATUSES.has(value.status as ProposalStatus) ||
    value.executed !== false ||
    !isNonEmptyString(value.createdAt) ||
    !isFiniteNumber(value.sessionApprovedSpendAtCreationPkr)
  ) {
    return null;
  }

  if (value.targetSegment !== undefined && !isCustomerSegmentName(value.targetSegment)) {
    return null;
  }
  if (value.decidedAt !== undefined && typeof value.decidedAt !== "string") {
    return null;
  }
  if (value.rejectionFeedback !== undefined && typeof value.rejectionFeedback !== "string") {
    return null;
  }
  if (value.invalidationReason !== undefined && typeof value.invalidationReason !== "string") {
    return null;
  }
  if (value.supersededByProposalId !== undefined && !isNonEmptyString(value.supersededByProposalId)) {
    return null;
  }

  const assumptions = parseCampaignAssumptions(value.assumptions);
  if (!assumptions) return null;

  const validation = parseValidateCampaignOutput(value.validation);
  if (!validation) return null;

  const rulesSnapshot = parseCampaignRules(value.rulesSnapshot);
  if (!rulesSnapshot) return null;

  const proposal: CampaignProposal = {
    proposalId: value.proposalId,
    campaignId: value.campaignId,
    investigationId: value.investigationId,
    status: value.status as ProposalStatus,
    executed: false,
    createdAt: value.createdAt,
    assumptions,
    validation,
    rulesSnapshot,
    sessionApprovedSpendAtCreationPkr: value.sessionApprovedSpendAtCreationPkr,
  };

  if (value.targetSegment !== undefined) {
    proposal.targetSegment = value.targetSegment;
  }
  if (value.decidedAt !== undefined) proposal.decidedAt = value.decidedAt;
  if (value.rejectionFeedback !== undefined) {
    proposal.rejectionFeedback = value.rejectionFeedback;
  }
  if (value.invalidationReason !== undefined) {
    proposal.invalidationReason = value.invalidationReason;
  }
  if (value.supersededByProposalId !== undefined) {
    proposal.supersededByProposalId = value.supersededByProposalId;
  }

  return proposal;
}
