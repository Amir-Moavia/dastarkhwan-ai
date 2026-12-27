import type { DatasetBundle } from "../types/data.js";
import type {
  EligibleCustomerCountSource,
  ValidateCampaignInput,
  ValidateCampaignOutput,
  ValidationCheck,
  ValidationViolation,
} from "../types/agent.js";
import { validateCampaignRules } from "../validation/validateData.js";
import {
  calculateCampaignFinancials,
  gteWithTolerance,
  lteWithTolerance,
  round2,
  validateAssumptionsStructure,
} from "./finance.js";
import { segmentCustomers } from "./segmentCustomers.js";

export function validateCampaign(
  bundle: DatasetBundle,
  input: ValidateCampaignInput
): ValidateCampaignOutput {
  if (!input || !input.campaignId) {
    throw new Error("campaignId is required for validateCampaign");
  }

  validateCampaignRules(input.campaignRules);

  const previouslyApproved = input.previouslyApprovedDiscountSpendPkr ?? 0;
  if (
    typeof previouslyApproved !== "number" ||
    !Number.isFinite(previouslyApproved) ||
    previouslyApproved < 0
  ) {
    throw new Error("previouslyApprovedDiscountSpendPkr must be a non-negative finite number");
  }

  const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
  const rules = input.campaignRules;
  const checks: ValidationCheck[] = [];
  const violations: ValidationViolation[] = [];
  const remainingBudgetBeforeRaw = rules.monthly_budget_pkr - previouslyApproved;
  let eligibleCustomerCountSource: EligibleCustomerCountSource = "explicit_assumption";

  // 1. Assumptions completeness & validity
  const assumptionErrors = validateAssumptionsStructure(input.assumptions, menuMap);
  const assumptionsValid = assumptionErrors.length === 0;
  checks.push({
    name: "assumptions_valid",
    passed: assumptionsValid,
    actualValue: assumptionsValid ? "valid" : assumptionErrors.length,
    limitValue: "all required assumptions valid",
    message: assumptionsValid
      ? "All required campaign assumptions are present and valid"
      : `Invalid assumptions: ${assumptionErrors.join("; ")}`,
  });

  if (!assumptionsValid) {
    for (const msg of assumptionErrors) {
      violations.push({ code: "INVALID_ASSUMPTION", message: msg });
    }
    return {
      campaignId: input.campaignId,
      valid: false,
      eligibleCustomerCountSource,
      checks,
      violations,
      recalculatedFinancials: null,
      assumptionsUsed: input.assumptions,
      remainingBudgetBeforePkr: round2(remainingBudgetBeforeRaw),
      remainingBudgetAfterPkr: null,
      evidence: {},
    };
  }

  // 2. Reconcile target segment count if targetSegment is supplied
  if (input.targetSegment) {
    const segResult = segmentCustomers(bundle, {
      referenceDate: input.assumptions.referenceDate,
    });
    const target = segResult.segments.find((s) => s.segment === input.targetSegment);
    const segmentExists = Boolean(target);
    const matches = segmentExists && input.assumptions.eligibleCustomerCount === target!.customerCount;
    if (matches) {
      eligibleCustomerCountSource = "verified_segment";
    }
    checks.push({
      name: "target_segment_count",
      passed: matches,
      actualValue: input.assumptions.eligibleCustomerCount,
      limitValue: segmentExists ? target!.customerCount : "unknown_segment",
      message: matches
        ? `eligibleCustomerCount (${input.assumptions.eligibleCustomerCount}) matches ${input.targetSegment} segment count`
        : `eligibleCustomerCount (${input.assumptions.eligibleCustomerCount}) does not match actual ${input.targetSegment} segment count (${segmentExists ? target!.customerCount : "unknown"})`,
    });
    if (!matches) {
      violations.push({
        code: "SEGMENT_COUNT_MISMATCH",
        message: `eligibleCustomerCount (${input.assumptions.eligibleCustomerCount}) does not match actual ${input.targetSegment} segment count (${segmentExists ? target!.customerCount : "unknown"})`,
      });
    }
  }

  // 3. Independent recalculation from original menu data & assumptions
  const { rawFinancials, financials, itemIds } = calculateCampaignFinancials(
    input.assumptions,
    menuMap
  );

  // 4. Cumulative monthly budget check using UNROUNDED discount expenditure
  const cumulativeSpendRaw = previouslyApproved + rawFinancials.discountExpenditurePkr;
  const budgetPassed = lteWithTolerance(cumulativeSpendRaw, rules.monthly_budget_pkr);
  checks.push({
    name: "monthly_budget_pkr",
    passed: budgetPassed,
    actualValue: round2(cumulativeSpendRaw),
    limitValue: rules.monthly_budget_pkr,
    message: budgetPassed
      ? `Cumulative discount expenditure (${round2(cumulativeSpendRaw)} PKR) is within monthly budget (${rules.monthly_budget_pkr} PKR)`
      : `Cumulative discount expenditure (${round2(cumulativeSpendRaw)} PKR) exceeds monthly budget (${rules.monthly_budget_pkr} PKR)`,
  });
  if (!budgetPassed) {
    violations.push({
      code: "BUDGET_EXCEEDED",
      message: `Unrounded discount expenditure (${rawFinancials.discountExpenditurePkr} PKR) plus previously approved (${previouslyApproved} PKR) exceeds monthly_budget_pkr (${rules.monthly_budget_pkr} PKR)`,
    });
  }

  // 5. Max discount %
  const discountPassed = lteWithTolerance(input.assumptions.discountPct, rules.max_discount_pct);
  checks.push({
    name: "max_discount_pct",
    passed: discountPassed,
    actualValue: input.assumptions.discountPct,
    limitValue: rules.max_discount_pct,
    message: discountPassed
      ? `Discount (${input.assumptions.discountPct}%) is within max_discount_pct (${rules.max_discount_pct}%)`
      : `Discount (${input.assumptions.discountPct}%) exceeds max_discount_pct (${rules.max_discount_pct}%)`,
  });
  if (!discountPassed) {
    violations.push({
      code: "MAX_DISCOUNT_EXCEEDED",
      message: `discountPct (${input.assumptions.discountPct}%) exceeds max_discount_pct (${rules.max_discount_pct}%)`,
    });
  }

  // 6. Min contribution margin % using UNROUNDED margin
  const marginPassed =
    !rawFinancials.zeroDenominatorFlagged &&
    gteWithTolerance(rawFinancials.contributionMarginPct, rules.min_profit_margin_pct);
  checks.push({
    name: "min_profit_margin_pct",
    passed: marginPassed,
    actualValue: rawFinancials.zeroDenominatorFlagged
      ? "zero_denominator"
      : financials.contributionMarginPct,
    limitValue: rules.min_profit_margin_pct,
    message: rawFinancials.zeroDenominatorFlagged
      ? "Contribution margin cannot be verified because discounted revenue is zero"
      : marginPassed
      ? `Contribution margin (${financials.contributionMarginPct}%) meets minimum (${rules.min_profit_margin_pct}%)`
      : `Contribution margin (${financials.contributionMarginPct}%) is below minimum (${rules.min_profit_margin_pct}%)`,
  });
  if (!marginPassed) {
    violations.push({
      code: rawFinancials.zeroDenominatorFlagged ? "ZERO_DENOMINATOR_MARGIN" : "MIN_MARGIN_NOT_MET",
      message: rawFinancials.zeroDenominatorFlagged
        ? "Cannot verify contribution margin when discounted revenue is zero"
        : `contributionMarginPct (${financials.contributionMarginPct}%) is below min_profit_margin_pct (${rules.min_profit_margin_pct}%)`,
    });
  }

  // 7. Allowed campaign channels
  const channelPassed = rules.allowed_campaign_channels.includes(input.assumptions.channel);
  checks.push({
    name: "allowed_campaign_channels",
    passed: channelPassed,
    actualValue: input.assumptions.channel,
    limitValue: rules.allowed_campaign_channels.join(", "),
    message: channelPassed
      ? `Channel "${input.assumptions.channel}" is permitted`
      : `Channel "${input.assumptions.channel}" is not in allowed_campaign_channels`,
  });
  if (!channelPassed) {
    violations.push({
      code: "CHANNEL_NOT_ALLOWED",
      message: `Channel "${input.assumptions.channel}" is not permitted`,
    });
  }

  // 8. Excluded days
  const excludedSet = new Set(rules.excluded_days.map((d) => d.toLowerCase()));
  const conflictingDays = input.assumptions.scheduledDays.filter((d) =>
    excludedSet.has(d.toLowerCase())
  );
  const daysPassed = conflictingDays.length === 0;
  checks.push({
    name: "excluded_days",
    passed: daysPassed,
    actualValue: conflictingDays.length > 0 ? conflictingDays.join(", ") : "none",
    limitValue: rules.excluded_days.join(", "),
    message: daysPassed
      ? "Scheduled days do not include excluded days"
      : `Scheduled days include excluded day(s): ${conflictingDays.join(", ")}`,
  });
  if (!daysPassed) {
    violations.push({
      code: "EXCLUDED_DAY_CONFLICT",
      message: `Campaign schedules excluded day(s): ${conflictingDays.join(", ")}`,
    });
  }

  return {
    campaignId: input.campaignId,
    valid: violations.length === 0,
    eligibleCustomerCountSource,
    checks,
    violations,
    recalculatedFinancials: financials,
    assumptionsUsed: input.assumptions,
    remainingBudgetBeforePkr: round2(remainingBudgetBeforeRaw),
    remainingBudgetAfterPkr: round2(rules.monthly_budget_pkr - cumulativeSpendRaw),
    evidence: {
      itemIds,
      dateRanges: input.assumptions.simulationPeriod
        ? [input.assumptions.simulationPeriod]
        : undefined,
    },
  };
}
