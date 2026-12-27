import type { MenuItem } from "../types/data.js";
import type {
  CampaignAssumptions,
  CampaignFinancials,
  DateRange,
  DayOfWeek,
} from "../types/agent.js";

/** Tiny IEEE-754 representation tolerance; does not conceal real budget overruns (e.g. 0.01 PKR). */
export const FLOAT_EPSILON = 1e-9;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const VALID_CHANNELS: ReadonlySet<string> = new Set([
  "dine_in",
  "takeaway",
  "delivery",
]);

const DAY_NAMES: readonly DayOfWeek[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const VALID_DAYS: ReadonlySet<string> = new Set<DayOfWeek>(DAY_NAMES);

function getWeekdaysInRange(range: DateRange): Set<string> {
  const days = new Set<string>();
  let cursor = range.startDate;
  for (let i = 0; i < 7 && cursor <= range.endDate; i++) {
    const dow = new Date(`${cursor}T00:00:00Z`).getUTCDay();
    days.add(DAY_NAMES[dow]);
    cursor = addDaysUtc(cursor, 1);
  }
  return days;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function lteWithTolerance(a: number, b: number, epsilon = FLOAT_EPSILON): boolean {
  return a <= b + epsilon;
}

export function gteWithTolerance(a: number, b: number, epsilon = FLOAT_EPSILON): boolean {
  return a + epsilon >= b;
}

export function assertValidIsoDate(dateStr: string, label: string): void {
  if (typeof dateStr !== "string" || !ISO_DATE_RE.test(dateStr)) {
    throw new Error(`Invalid ISO date for ${label}: "${dateStr}"`);
  }
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) {
    throw new Error(`Invalid calendar date for ${label}: "${dateStr}"`);
  }
}

export function assertValidDateRange(range: DateRange, label: string): void {
  if (!range || typeof range !== "object") {
    throw new Error(`${label} must be an object with startDate and endDate`);
  }
  assertValidIsoDate(range.startDate, `${label}.startDate`);
  assertValidIsoDate(range.endDate, `${label}.endDate`);
  if (range.startDate > range.endDate) {
    throw new Error(
      `Invalid date range for ${label}: startDate (${range.startDate}) is after endDate (${range.endDate})`
    );
  }
}

export function addDaysUtc(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isWeekendDate(dateStr: string): boolean {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6; // Sunday = 0, Saturday = 6
}

export function isInDateRange(dateStr: string, range: DateRange): boolean {
  return dateStr >= range.startDate && dateStr <= range.endDate;
}

export function deriveRedemptionCount(
  eligibleCustomerCount: number,
  expectedRedemptionRate: number
): number {
  return Math.round(eligibleCustomerCount * expectedRedemptionRate);
}

export function computeContributionMarginPct(
  contributionProfitPkr: number,
  discountedRevenuePkr: number
): { marginPct: number; zeroDenominatorFlagged: boolean } {
  if (discountedRevenuePkr === 0) {
    return { marginPct: 0, zeroDenominatorFlagged: true };
  }
  return {
    marginPct: (contributionProfitPkr / discountedRevenuePkr) * 100,
    zeroDenominatorFlagged: false,
  };
}

export function validateAssumptionsStructure(
  assumptions: CampaignAssumptions,
  menuMap: Map<string, MenuItem>
): string[] {
  const errors: string[] = [];
  if (!assumptions || typeof assumptions !== "object") {
    return ["assumptions object is required"];
  }

  // Reject caller-supplied expectedRedemptionCount (must be derived internally)
  if ("expectedRedemptionCount" in assumptions) {
    errors.push(
      "expectedRedemptionCount must not be supplied by callers; it is derived from eligibleCustomerCount and expectedRedemptionRate"
    );
  }

  if (
    typeof assumptions.eligibleCustomerCount !== "number" ||
    !Number.isFinite(assumptions.eligibleCustomerCount) ||
    !Number.isSafeInteger(assumptions.eligibleCustomerCount) ||
    assumptions.eligibleCustomerCount < 0
  ) {
    errors.push("eligibleCustomerCount must be a non-negative safe integer");
  }

  if (
    typeof assumptions.expectedRedemptionRate !== "number" ||
    !Number.isFinite(assumptions.expectedRedemptionRate) ||
    assumptions.expectedRedemptionRate < 0 ||
    assumptions.expectedRedemptionRate > 1
  ) {
    errors.push("expectedRedemptionRate must be a finite number between 0 and 1");
  }

  if (
    typeof assumptions.discountPct !== "number" ||
    !Number.isFinite(assumptions.discountPct) ||
    assumptions.discountPct < 0 ||
    assumptions.discountPct > 100
  ) {
    errors.push("discountPct must be a finite number between 0 and 100");
  }

  if (
    typeof assumptions.channel !== "string" ||
    !VALID_CHANNELS.has(assumptions.channel)
  ) {
    errors.push(
      `Invalid channel: "${String(assumptions.channel)}". Must be one of: dine_in, takeaway, delivery`
    );
  }

  let scheduledDaysValid = false;
  if (!Array.isArray(assumptions.scheduledDays) || assumptions.scheduledDays.length === 0) {
    errors.push("scheduledDays must be a non-empty array");
  } else {
    scheduledDaysValid = true;
    for (const day of assumptions.scheduledDays) {
      if (!VALID_DAYS.has(day)) {
        scheduledDaysValid = false;
        errors.push(`Invalid day in scheduledDays: "${day}"`);
      }
    }
  }

  try {
    assertValidIsoDate(assumptions.referenceDate, "assumptions.referenceDate");
  } catch (err) {
    errors.push((err as Error).message);
  }

  if (assumptions.simulationPeriod) {
    let periodValid = false;
    try {
      assertValidDateRange(assumptions.simulationPeriod, "assumptions.simulationPeriod");
      periodValid = true;
    } catch (err) {
      errors.push((err as Error).message);
    }

    if (periodValid && scheduledDaysValid) {
      const presentWeekdays = getWeekdaysInRange(assumptions.simulationPeriod);
      const missingDays = assumptions.scheduledDays.filter((d) => !presentWeekdays.has(d));
      if (missingDays.length > 0) {
        errors.push(
          `scheduledDays contains weekday(s) that do not occur within simulationPeriod (${assumptions.simulationPeriod.startDate} to ${assumptions.simulationPeriod.endDate}): ${missingDays.join(", ")}`
        );
      }
    }
  }

  const scope = assumptions.discountScope as Record<string, unknown> | undefined;
  if (!scope || typeof scope !== "object") {
    errors.push("discountScope is required");
    return errors;
  }

  const scopeType = scope.type;
  const basketItems = scope.basketItems;
  const basketItemIds = new Set<string>();
  const basketCategories = new Set<string>();
  const menuCategories = new Set<string>();
  for (const m of menuMap.values()) {
    menuCategories.add(m.category);
  }

  if (!Array.isArray(basketItems) || basketItems.length === 0) {
    errors.push("discountScope.basketItems must be a non-empty array");
  } else {
    for (const rawLine of basketItems) {
      const line = rawLine as { item_id?: unknown; quantity?: unknown };
      if (!line || typeof line.item_id !== "string" || !menuMap.has(line.item_id)) {
        errors.push(`Unknown menu item_id in basketItems: "${String(line?.item_id)}"`);
        continue;
      }
      if (basketItemIds.has(line.item_id)) {
        errors.push(`Duplicate item_id in basketItems: "${line.item_id}"`);
      } else {
        basketItemIds.add(line.item_id);
      }
      const item = menuMap.get(line.item_id)!;
      if (
        typeof item.selling_price_pkr !== "number" ||
        !Number.isFinite(item.selling_price_pkr) ||
        item.selling_price_pkr <= 0
      ) {
        errors.push(`Invalid selling_price_pkr for menu item "${item.item_id}"`);
      }
      if (
        typeof item.food_cost_pkr !== "number" ||
        !Number.isFinite(item.food_cost_pkr) ||
        item.food_cost_pkr <= 0
      ) {
        errors.push(`Invalid food_cost_pkr for menu item "${item.item_id}"`);
      }
      basketCategories.add(item.category);

      if (
        typeof line.quantity !== "number" ||
        !Number.isFinite(line.quantity) ||
        !Number.isInteger(line.quantity) ||
        line.quantity <= 0
      ) {
        errors.push(`Invalid quantity for item "${line.item_id}" in basketItems`);
      }
    }
  }

  if (scopeType === "full_basket") {
    if ("itemIds" in scope && scope.itemIds !== undefined) {
      errors.push("itemIds must not be provided when discountScope.type is full_basket");
    }
    if ("categories" in scope && scope.categories !== undefined) {
      errors.push("categories must not be provided when discountScope.type is full_basket");
    }
  } else if (scopeType === "selected_items") {
    if ("categories" in scope && scope.categories !== undefined) {
      errors.push("categories must not be provided when discountScope.type is selected_items");
    }
    const itemIds = scope.itemIds;
    if (!Array.isArray(itemIds) || itemIds.length === 0) {
      errors.push("discountScope.itemIds must be a non-empty array when type is selected_items");
    } else {
      const seen = new Set<string>();
      for (const id of itemIds) {
        if (typeof id !== "string" || !menuMap.has(id)) {
          errors.push(`Unknown menu item_id in discountScope.itemIds: "${String(id)}"`);
          continue;
        }
        if (seen.has(id)) {
          errors.push(`Duplicate item_id in discountScope.itemIds: "${id}"`);
        }
        seen.add(id);
        if (basketItemIds.size > 0 && !basketItemIds.has(id)) {
          errors.push(`Selected item_id "${id}" is not present in basketItems`);
        }
      }
    }
  } else if (scopeType === "category") {
    if ("itemIds" in scope && scope.itemIds !== undefined) {
      errors.push("itemIds must not be provided when discountScope.type is category");
    }
    const categories = scope.categories;
    if (!Array.isArray(categories) || categories.length === 0) {
      errors.push("discountScope.categories must be a non-empty array when type is category");
    } else {
      const seen = new Set<string>();
      for (const cat of categories) {
        if (typeof cat !== "string" || !menuCategories.has(cat)) {
          errors.push(`Unknown menu category in discountScope.categories: "${String(cat)}"`);
          continue;
        }
        if (seen.has(cat)) {
          errors.push(`Duplicate category in discountScope.categories: "${cat}"`);
        }
        seen.add(cat);
        if (basketCategories.size > 0 && !basketCategories.has(cat)) {
          errors.push(`Selected category "${cat}" is not represented in basketItems`);
        }
      }
    }
  } else {
    errors.push(`Invalid discountScope.type: "${String(scopeType)}"`);
  }

  return errors;
}

export function calculateCampaignFinancials(
  assumptions: CampaignAssumptions,
  menuMap: Map<string, MenuItem>
): {
  rawFinancials: CampaignFinancials;
  financials: CampaignFinancials;
  menuItemsUsed: Array<{ itemId: string; sellingPricePkr: number; foodCostPkr: number }>;
  itemIds: string[];
} {
  const validationErrors = validateAssumptionsStructure(assumptions, menuMap);
  if (validationErrors.length > 0) {
    throw new Error(`Invalid campaign assumptions: ${validationErrors.join("; ")}`);
  }

  const scope = assumptions.discountScope;
  const selectedIds = new Set(scope.type === "selected_items" ? scope.itemIds : []);
  const selectedCategories = new Set(scope.type === "category" ? scope.categories : []);

  let grossPerOrder = 0;
  let eligibleGrossPerOrder = 0;
  let foodCostPerOrder = 0;
  const usedMap = new Map<string, { itemId: string; sellingPricePkr: number; foodCostPkr: number }>();

  for (const line of scope.basketItems) {
    const item = menuMap.get(line.item_id)!;
    const lineGross = item.selling_price_pkr * line.quantity;
    const lineFoodCost = item.food_cost_pkr * line.quantity;
    grossPerOrder += lineGross;
    foodCostPerOrder += lineFoodCost;

    const isEligible =
      scope.type === "full_basket" ||
      (scope.type === "selected_items" && selectedIds.has(item.item_id)) ||
      (scope.type === "category" && selectedCategories.has(item.category));

    if (isEligible) {
      eligibleGrossPerOrder += lineGross;
    }

    usedMap.set(item.item_id, {
      itemId: item.item_id,
      sellingPricePkr: item.selling_price_pkr,
      foodCostPkr: item.food_cost_pkr,
    });
  }

  const derivedRedemptionCount = deriveRedemptionCount(
    assumptions.eligibleCustomerCount,
    assumptions.expectedRedemptionRate
  );

  const grossRevenuePkr = grossPerOrder * derivedRedemptionCount;
  const eligibleGrossRevenuePkr = eligibleGrossPerOrder * derivedRedemptionCount;
  const discountExpenditurePkr = eligibleGrossRevenuePkr * (assumptions.discountPct / 100);
  const discountedRevenuePkr = grossRevenuePkr - discountExpenditurePkr;
  const foodCostPkr = foodCostPerOrder * derivedRedemptionCount;
  const contributionProfitPkr = discountedRevenuePkr - foodCostPkr;
  const { marginPct, zeroDenominatorFlagged } = computeContributionMarginPct(
    contributionProfitPkr,
    discountedRevenuePkr
  );

  // Safeguard against non-finite or invalid negative revenue/cost results
  const nonNegativeValues = [
    grossRevenuePkr,
    eligibleGrossRevenuePkr,
    discountExpenditurePkr,
    discountedRevenuePkr,
    foodCostPkr,
  ];
  for (const val of nonNegativeValues) {
    if (!Number.isFinite(val) || val < 0) {
      throw new Error(`Invalid computed financial value: ${val}`);
    }
  }
  if (!Number.isFinite(contributionProfitPkr) || !Number.isFinite(marginPct)) {
    throw new Error("Non-finite contribution profit or margin calculated");
  }

  const rawFinancials: CampaignFinancials = {
    derivedRedemptionCount,
    grossRevenuePkr,
    eligibleGrossRevenuePkr,
    discountExpenditurePkr,
    discountedRevenuePkr,
    foodCostPkr,
    contributionProfitPkr,
    contributionMarginPct: marginPct,
    zeroDenominatorFlagged,
  };

  const financials: CampaignFinancials = {
    derivedRedemptionCount,
    grossRevenuePkr: round2(grossRevenuePkr),
    eligibleGrossRevenuePkr: round2(eligibleGrossRevenuePkr),
    discountExpenditurePkr: round2(discountExpenditurePkr),
    discountedRevenuePkr: round2(discountedRevenuePkr),
    foodCostPkr: round2(foodCostPkr),
    contributionProfitPkr: round2(contributionProfitPkr),
    contributionMarginPct: round2(marginPct),
    zeroDenominatorFlagged,
  };

  return {
    rawFinancials,
    financials,
    menuItemsUsed: [...usedMap.values()],
    itemIds: [...usedMap.keys()],
  };
}
