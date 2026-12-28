import type { CampaignRules, DatasetBundle, MenuItem } from "../types/data.js";
import type {
  AnalyzeCustomerInput,
  AnalyzeMenuPerformanceInput,
  AnalyzeSalesInput,
  CampaignAssumptions,
  CompareCampaignsInput,
  CustomerSegmentName,
  DatasetCoverage,
  DateRange,
  EvidenceReferences,
  SegmentCustomersInput,
  ToolError,
  ValidateCampaignInput,
} from "../types/agent.js";
import { validateCampaignRules } from "../validation/validateData.js";
import { calculateDatasetCoverage } from "../services/datasetCoverage.js";
import {
  assertValidDateRange,
  assertValidIsoDate,
  validateAssumptionsStructure,
} from "./finance.js";
import { analyzeSales } from "./analyzeSales.js";
import { segmentCustomers } from "./segmentCustomers.js";
import { analyzeCustomer } from "./analyzeCustomer.js";
import { analyzeMenuPerformance } from "./analyzeMenuPerformance.js";
import { compareCampaigns } from "./compareCampaigns.js";
import { validateCampaign } from "./validateCampaign.js";
import {
  ExecutionTracer,
  normalizeError,
  sanitizeArgs,
  sanitizeErrorMessage,
  type ToolExecutionTrace,
} from "../agent/executionTrace.js";

export type RegisteredToolName =
  | "analyzeSales"
  | "segmentCustomers"
  | "analyzeCustomer"
  | "analyzeMenuPerformance"
  | "compareCampaigns"
  | "validateCampaign";

export interface RegisteredToolDefinition {
  name: RegisteredToolName;
  description: string;
}

export interface ToolExecutionResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: ToolError;
  evidence: EvidenceReferences;
  trace: ToolExecutionTrace;
}

export class ArgumentValidationError extends Error {
  readonly details?: string[];

  constructor(message: string, details?: string[]) {
    super(message);
    this.name = "ArgumentValidationError";
    this.details = details;
  }
}

const VALID_DAY_TYPES = new Set(["all", "weekend", "weekday"]);
const VALID_CHANNELS = new Set(["dine_in", "takeaway", "delivery"]);
const VALID_WEEKDAYS = new Set([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);
const VALID_SEGMENTS = new Set<CustomerSegmentName>([
  "new",
  "never_purchased",
  "recently_inactive_high_ticket",
  "recently_inactive_low_ticket",
  "frequent",
  "high_ticket_active",
  "occasional",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: string[],
  label: string
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new ArgumentValidationError(`Unexpected property "${key}" in ${label}`);
    }
  }
}

function validateDateRangeValue(value: unknown, label: string): DateRange {
  if (!isPlainObject(value)) {
    throw new ArgumentValidationError(`${label} must be an object with startDate and endDate`);
  }
  assertAllowedKeys(value, ["startDate", "endDate"], label);
  if (typeof value.startDate !== "string") {
    throw new ArgumentValidationError(`${label}.startDate must be a string`);
  }
  if (typeof value.endDate !== "string") {
    throw new ArgumentValidationError(`${label}.endDate must be a string`);
  }
  const range: DateRange = {
    startDate: value.startDate,
    endDate: value.endDate,
  };
  try {
    assertValidDateRange(range, label);
  } catch (err) {
    throw new ArgumentValidationError((err as Error).message);
  }
  return range;
}

function formatDateRange(range: DateRange): string {
  return `${range.startDate} through ${range.endDate}`;
}

function requireUsableSalesCoverage(
  coverage: DatasetCoverage,
  field: string,
  requestedKind: "period" | "reference date",
  requestedValue: string
): { earliestOrderDate: string; latestOrderDate: string } {
  if (
    !coverage.hasUsableSalesDateCoverage ||
    coverage.earliestOrderDate === null ||
    coverage.latestOrderDate === null
  ) {
    const requestedLabel =
      requestedKind === "period" ? "Requested historical period" : "Requested reference date";
    throw new ArgumentValidationError(
      `${field}: ${requestedLabel} ${requestedValue} cannot be validated because usable sales-date coverage is unavailable (available coverage: UNAVAILABLE; the sales dataset has no orders).`,
      [
        `field: ${field}`,
        `${requestedKind === "period" ? "requested period" : "requested reference date"}: ${requestedValue}`,
        "available coverage: UNAVAILABLE",
        "reason: usable sales-date coverage is unavailable because the sales dataset has no orders",
      ]
    );
  }
  return {
    earliestOrderDate: coverage.earliestOrderDate,
    latestOrderDate: coverage.latestOrderDate,
  };
}

function validateDateRangeWithinSalesCoverage(
  range: DateRange,
  field: string,
  coverage: DatasetCoverage
): void {
  const requestedPeriod = formatDateRange(range);
  const coverageBounds = requireUsableSalesCoverage(
    coverage,
    field,
    "period",
    requestedPeriod
  );
  if (
    range.startDate < coverageBounds.earliestOrderDate ||
    range.endDate > coverageBounds.latestOrderDate
  ) {
    const availableCoverage = `${coverageBounds.earliestOrderDate} through ${coverageBounds.latestOrderDate}`;
    throw new ArgumentValidationError(
      `${field}: Requested historical period ${requestedPeriod} is outside available sales coverage ${availableCoverage}.`,
      [
        `field: ${field}`,
        `requested period: ${requestedPeriod}`,
        `available coverage: ${availableCoverage}`,
        "reason: requested historical period is outside available sales coverage",
      ]
    );
  }
}

function validateReferenceDateWithinSalesCoverage(
  date: string,
  field: string,
  coverage: DatasetCoverage
): void {
  const coverageBounds = requireUsableSalesCoverage(
    coverage,
    field,
    "reference date",
    date
  );
  if (
    date < coverageBounds.earliestOrderDate ||
    date > coverageBounds.latestOrderDate
  ) {
    const availableCoverage = `${coverageBounds.earliestOrderDate} through ${coverageBounds.latestOrderDate}`;
    throw new ArgumentValidationError(
      `${field}: Requested reference date ${date} is outside available sales coverage ${availableCoverage}.`,
      [
        `field: ${field}`,
        `requested reference date: ${date}`,
        `available coverage: ${availableCoverage}`,
        "reason: requested reference date is outside available sales coverage",
      ]
    );
  }
}

function validateNestedAssumptions(
  value: unknown,
  menuMap: Map<string, MenuItem>,
  label: string,
  coverage: DatasetCoverage
): CampaignAssumptions {
  if (!isPlainObject(value)) {
    throw new ArgumentValidationError(`${label} must be an object`);
  }
  assertAllowedKeys(
    value,
    [
      "eligibleCustomerCount",
      "expectedRedemptionRate",
      "discountPct",
      "discountScope",
      "channel",
      "scheduledDays",
      "referenceDate",
      "simulationPeriod",
    ],
    label
  );

  if (value.simulationPeriod !== undefined) {
    validateDateRangeValue(value.simulationPeriod, `${label}.simulationPeriod`);
  }

  const errors = validateAssumptionsStructure(value as unknown as CampaignAssumptions, menuMap);
  if (errors.length > 0) {
    throw new ArgumentValidationError(`Invalid ${label}: ${errors.join("; ")}`);
  }

  const assumptions = value as unknown as CampaignAssumptions;
  validateReferenceDateWithinSalesCoverage(
    assumptions.referenceDate,
    `${label}.referenceDate`,
    coverage
  );
  return assumptions;
}

function validateCampaignRulesArg(value: unknown, label: string): CampaignRules {
  if (!isPlainObject(value)) {
    throw new ArgumentValidationError(`${label} must be an object`);
  }
  assertAllowedKeys(
    value,
    [
      "monthly_budget_pkr",
      "max_discount_pct",
      "min_profit_margin_pct",
      "allowed_campaign_channels",
      "excluded_days",
    ],
    label
  );
  if (
    typeof value.monthly_budget_pkr !== "number" ||
    !Number.isFinite(value.monthly_budget_pkr) ||
    value.monthly_budget_pkr <= 0
  ) {
    throw new ArgumentValidationError(`Invalid ${label}: monthly_budget_pkr must be a finite positive number`);
  }
  if (
    typeof value.max_discount_pct !== "number" ||
    !Number.isFinite(value.max_discount_pct) ||
    value.max_discount_pct < 0 ||
    value.max_discount_pct > 100
  ) {
    throw new ArgumentValidationError(`Invalid ${label}: max_discount_pct must be a finite number between 0 and 100`);
  }
  if (
    typeof value.min_profit_margin_pct !== "number" ||
    !Number.isFinite(value.min_profit_margin_pct) ||
    value.min_profit_margin_pct < 0 ||
    value.min_profit_margin_pct > 100
  ) {
    throw new ArgumentValidationError(`Invalid ${label}: min_profit_margin_pct must be a finite number between 0 and 100`);
  }
  if (!Array.isArray(value.allowed_campaign_channels) || value.allowed_campaign_channels.length === 0) {
    throw new ArgumentValidationError(`Invalid ${label}: allowed_campaign_channels must be a non-empty array`);
  }
  if (!Array.isArray(value.excluded_days)) {
    throw new ArgumentValidationError(`Invalid ${label}: excluded_days must be an array`);
  }

  try {
    validateCampaignRules(value as unknown as CampaignRules);
  } catch (err) {
    throw new ArgumentValidationError(`Invalid ${label}: ${(err as Error).message}`);
  }
  const rules = value as unknown as CampaignRules;
  for (const ch of rules.allowed_campaign_channels) {
    if (typeof ch !== "string" || !VALID_CHANNELS.has(ch)) {
      throw new ArgumentValidationError(
        `Invalid channel "${String(ch)}" in ${label}.allowed_campaign_channels`
      );
    }
  }
  for (const day of rules.excluded_days) {
    if (typeof day !== "string" || !VALID_WEEKDAYS.has(day)) {
      throw new ArgumentValidationError(
        `Invalid weekday "${String(day)}" in ${label}.excluded_days`
      );
    }
  }
  return rules;
}

function validateAnalyzeSalesArgs(
  args: unknown,
  coverage: DatasetCoverage
): AnalyzeSalesInput {
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("analyzeSales arguments must be an object");
  }
  assertAllowedKeys(args, ["baselinePeriod", "currentPeriod", "dayType", "channel"], "analyzeSales");
  const baselinePeriod = validateDateRangeValue(args.baselinePeriod, "baselinePeriod");
  const currentPeriod = validateDateRangeValue(args.currentPeriod, "currentPeriod");
  validateDateRangeWithinSalesCoverage(baselinePeriod, "baselinePeriod", coverage);
  validateDateRangeWithinSalesCoverage(currentPeriod, "currentPeriod", coverage);

  if (args.dayType !== undefined && (typeof args.dayType !== "string" || !VALID_DAY_TYPES.has(args.dayType))) {
    throw new ArgumentValidationError(`Invalid dayType: "${String(args.dayType)}"`);
  }
  if (args.channel !== undefined && (typeof args.channel !== "string" || !VALID_CHANNELS.has(args.channel))) {
    throw new ArgumentValidationError(`Invalid channel: "${String(args.channel)}"`);
  }

  return {
    baselinePeriod,
    currentPeriod,
    dayType: args.dayType as AnalyzeSalesInput["dayType"],
    channel: args.channel as AnalyzeSalesInput["channel"],
  };
}

function validateSegmentCustomersArgs(
  args: unknown,
  coverage: DatasetCoverage
): SegmentCustomersInput {
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("segmentCustomers arguments must be an object");
  }
  assertAllowedKeys(
    args,
    ["referenceDate", "windowDays", "highTicketThresholdPkr", "frequentMinOrders"],
    "segmentCustomers"
  );
  if (typeof args.referenceDate !== "string") {
    throw new ArgumentValidationError("referenceDate must be a string");
  }
  try {
    assertValidIsoDate(args.referenceDate, "referenceDate");
  } catch (err) {
    throw new ArgumentValidationError((err as Error).message);
  }
  validateReferenceDateWithinSalesCoverage(args.referenceDate, "referenceDate", coverage);

  if (args.windowDays !== undefined) {
    if (
      typeof args.windowDays !== "number" ||
      !Number.isFinite(args.windowDays) ||
      !Number.isInteger(args.windowDays) ||
      args.windowDays <= 0
    ) {
      throw new ArgumentValidationError("windowDays must be a finite positive integer");
    }
  }
  if (args.highTicketThresholdPkr !== undefined) {
    if (
      typeof args.highTicketThresholdPkr !== "number" ||
      !Number.isFinite(args.highTicketThresholdPkr) ||
      args.highTicketThresholdPkr < 0
    ) {
      throw new ArgumentValidationError("highTicketThresholdPkr must be a finite non-negative number");
    }
  }
  if (args.frequentMinOrders !== undefined) {
    if (
      typeof args.frequentMinOrders !== "number" ||
      !Number.isFinite(args.frequentMinOrders) ||
      !Number.isInteger(args.frequentMinOrders) ||
      args.frequentMinOrders < 3
    ) {
      throw new ArgumentValidationError("frequentMinOrders must be a finite integer >= 3");
    }
  }

  return {
    referenceDate: args.referenceDate,
    windowDays: args.windowDays as number | undefined,
    highTicketThresholdPkr: args.highTicketThresholdPkr as number | undefined,
    frequentMinOrders: args.frequentMinOrders as number | undefined,
  };
}

function validateAnalyzeCustomerArgs(args: unknown): AnalyzeCustomerInput {
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("analyzeCustomer arguments must be an object");
  }
  assertAllowedKeys(args, ["customerId"], "analyzeCustomer");
  if (typeof args.customerId !== "string" || args.customerId.trim().length === 0) {
    throw new ArgumentValidationError("customerId must be a non-empty string");
  }
  return { customerId: args.customerId };
}

function validateAnalyzeMenuPerformanceArgs(
  args: unknown,
  bundle: DatasetBundle,
  coverage: DatasetCoverage
): AnalyzeMenuPerformanceInput {
  if (args === undefined) return {};
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("analyzeMenuPerformance arguments must be an object");
  }
  assertAllowedKeys(args, ["dateRange", "category"], "analyzeMenuPerformance");
  const dateRange = args.dateRange !== undefined ? validateDateRangeValue(args.dateRange, "dateRange") : undefined;
  if (dateRange !== undefined) {
    validateDateRangeWithinSalesCoverage(dateRange, "dateRange", coverage);
  }

  let category: string | undefined;
  if (args.category !== undefined) {
    if (typeof args.category !== "string" || args.category.trim().length === 0) {
      throw new ArgumentValidationError("category must be a non-empty string");
    }
    const requestedCategory = args.category;
    const availableCategories = [...new Set(bundle.menu.map((item) => item.category))].sort();
    const canonicalCategory = bundle.menu.find(
      (item) => item.category.toLowerCase() === requestedCategory.toLowerCase()
    )?.category;
    if (canonicalCategory === undefined) {
      const availableText = availableCategories.length > 0
        ? availableCategories.join(", ")
        : "none";
      throw new ArgumentValidationError(
        `category: Unknown menu category "${requestedCategory}". Available categories: ${availableText}.`,
        [
          "field: category",
          `rejected category: ${requestedCategory}`,
          `available categories: ${availableText}`,
        ]
      );
    }
    category = canonicalCategory;
  }

  return {
    dateRange,
    category,
  };
}

function validateCompareCampaignsArgs(
  args: unknown,
  bundle: DatasetBundle,
  coverage: DatasetCoverage
): CompareCampaignsInput {
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("compareCampaigns arguments must be an object");
  }
  assertAllowedKeys(args, ["candidates"], "compareCampaigns");
  if (!Array.isArray(args.candidates) || args.candidates.length < 2) {
    throw new ArgumentValidationError("candidates must contain at least 2 campaign candidates for comparison");
  }
  const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
  const candidates: CompareCampaignsInput["candidates"] = [];

  for (const [idx, cand] of args.candidates.entries()) {
    if (!isPlainObject(cand)) {
      throw new ArgumentValidationError(`candidates[${idx}] must be an object`);
    }
    assertAllowedKeys(cand, ["campaignId", "name", "targetSegment", "assumptions"], `candidates[${idx}]`);
    if (typeof cand.campaignId !== "string" || cand.campaignId.trim().length === 0) {
      throw new ArgumentValidationError(`candidates[${idx}].campaignId must be a non-empty string`);
    }
    if (typeof cand.name !== "string" || cand.name.trim().length === 0) {
      throw new ArgumentValidationError(`candidates[${idx}].name must be a non-empty string`);
    }
    if (
      cand.targetSegment !== undefined &&
      (typeof cand.targetSegment !== "string" || !VALID_SEGMENTS.has(cand.targetSegment as CustomerSegmentName))
    ) {
      throw new ArgumentValidationError(
        `Invalid targetSegment in candidates[${idx}]: "${String(cand.targetSegment)}"`
      );
    }
    const assumptions = validateNestedAssumptions(
      cand.assumptions,
      menuMap,
      `candidates[${idx}].assumptions`,
      coverage
    );
    candidates.push({
      campaignId: cand.campaignId,
      name: cand.name,
      targetSegment: cand.targetSegment as CustomerSegmentName | undefined,
      assumptions,
    });
  }
  return { candidates };
}

function validateValidateCampaignArgs(
  args: unknown,
  bundle: DatasetBundle,
  coverage: DatasetCoverage
): ValidateCampaignInput {
  if (!isPlainObject(args)) {
    throw new ArgumentValidationError("validateCampaign arguments must be an object");
  }
  assertAllowedKeys(
    args,
    ["campaignId", "targetSegment", "assumptions", "campaignRules", "previouslyApprovedDiscountSpendPkr"],
    "validateCampaign"
  );
  if (typeof args.campaignId !== "string" || args.campaignId.trim().length === 0) {
    throw new ArgumentValidationError("campaignId must be a non-empty string");
  }
  if (
    args.targetSegment !== undefined &&
    (typeof args.targetSegment !== "string" || !VALID_SEGMENTS.has(args.targetSegment as CustomerSegmentName))
  ) {
    throw new ArgumentValidationError(`Invalid targetSegment: "${String(args.targetSegment)}"`);
  }
  const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
  const assumptions = validateNestedAssumptions(
    args.assumptions,
    menuMap,
    "assumptions",
    coverage
  );
  const campaignRules = validateCampaignRulesArg(args.campaignRules, "campaignRules");

  if (args.previouslyApprovedDiscountSpendPkr !== undefined) {
    if (
      typeof args.previouslyApprovedDiscountSpendPkr !== "number" ||
      !Number.isFinite(args.previouslyApprovedDiscountSpendPkr) ||
      args.previouslyApprovedDiscountSpendPkr < 0
    ) {
      throw new ArgumentValidationError(
        "previouslyApprovedDiscountSpendPkr must be a non-negative finite number"
      );
    }
  }
  return {
    campaignId: args.campaignId,
    targetSegment: args.targetSegment as CustomerSegmentName | undefined,
    assumptions,
    campaignRules,
    previouslyApprovedDiscountSpendPkr: args.previouslyApprovedDiscountSpendPkr as number | undefined,
  };
}

interface InternalToolEntry {
  name: RegisteredToolName;
  description: string;
  execute: (bundle: DatasetBundle, rawArgs: unknown) => {
    data: unknown;
    summary: string;
    evidence: EvidenceReferences;
  };
}

const REGISTRY: ReadonlyArray<InternalToolEntry> = [
  {
    name: "analyzeSales",
    description:
      "Compare completed revenue, cancelled orders, AOV, and channel breakdowns across two inclusive date ranges.",
    execute: (bundle, rawArgs) => {
      const coverage = calculateDatasetCoverage(bundle.sales);
      const args = validateAnalyzeSalesArgs(rawArgs, coverage);
      const data = analyzeSales(bundle, args);
      return {
        data,
        summary: `Delta ${data.deltaRevenuePkr} PKR (${data.deltaRevenuePct}%) across ${data.dayType} orders`,
        evidence: data.evidence,
      };
    },
  },
  {
    name: "segmentCustomers",
    description:
      "Deterministically segment all customers from sales.json using an explicit referenceDate and documented precedence.",
    execute: (bundle, rawArgs) => {
      const coverage = calculateDatasetCoverage(bundle.sales);
      const args = validateSegmentCustomersArgs(rawArgs, coverage);
      const data = segmentCustomers(bundle, args);
      return {
        data,
        summary: `Segmented ${data.totalCustomers} customers totaling ${data.totalCompletedRevenuePkr} PKR completed revenue`,
        evidence: {
          customerIds: data.evidence.customerIds,
          orderIds: data.evidence.historyWindowOrderIds,
          dateRanges: data.evidence.dateRanges,
        },
      };
    },
  },
  {
    name: "analyzeCustomer",
    description:
      "Inspect a single customer's transaction-derived order counts, completed spend, AOV, channels, and purchased items.",
    execute: (bundle, rawArgs) => {
      const args = validateAnalyzeCustomerArgs(rawArgs);
      const data = analyzeCustomer(bundle, args);
      return {
        data,
        summary: `${data.customer.customer_id}: ${data.completedOrderCount} completed, ${data.completedSpendPkr} PKR`,
        evidence: data.evidence,
      };
    },
  },
  {
    name: "analyzeMenuPerformance",
    description:
      "Analyze item-level and category-level units sold, gross revenue, food cost, contribution profit, and margin.",
    execute: (bundle, rawArgs) => {
      const coverage = calculateDatasetCoverage(bundle.sales);
      const args = validateAnalyzeMenuPerformanceArgs(rawArgs, bundle, coverage);
      const data = analyzeMenuPerformance(bundle, args);
      return {
        data,
        summary: `Analyzed ${data.items.length} menu items; total contribution profit ${data.totalContributionProfitPkr} PKR`,
        evidence: data.evidence,
      };
    },
  },
  {
    name: "compareCampaigns",
    description:
      "Deterministically simulate candidate marketing campaigns using actual menu prices, food costs, and explicit assumptions.",
    execute: (bundle, rawArgs) => {
      const coverage = calculateDatasetCoverage(bundle.sales);
      const args = validateCompareCampaignsArgs(rawArgs, bundle, coverage);
      const data = compareCampaigns(bundle, args);
      return {
        data,
        summary: `Simulated ${data.simulations.length} campaign candidate(s)`,
        evidence: data.evidence,
      };
    },
  },
  {
    name: "validateCampaign",
    description:
      "Independently recalculate campaign financials and enforce active CampaignRules and cumulative monthly budget.",
    execute: (bundle, rawArgs) => {
      const coverage = calculateDatasetCoverage(bundle.sales);
      const args = validateValidateCampaignArgs(rawArgs, bundle, coverage);
      const data = validateCampaign(bundle, args);
      return {
        data,
        summary: `Campaign ${data.campaignId} valid=${data.valid} (${data.violations.length} violation(s))`,
        evidence: data.evidence,
      };
    },
  },
];

const REGISTRY_MAP = new Map<string, InternalToolEntry>(
  REGISTRY.map((entry) => [entry.name, entry])
);

export function listRegisteredTools(): RegisteredToolDefinition[] {
  return REGISTRY.map(({ name, description }) => ({ name, description }));
}

export function getRegisteredTool(name: string): RegisteredToolDefinition | undefined {
  const found = REGISTRY_MAP.get(name);
  return found ? { name: found.name, description: found.description } : undefined;
}

export function executeRegisteredTool<T = unknown>(
  toolName: string,
  bundle: DatasetBundle,
  args: unknown,
  tracer: ExecutionTracer = new ExecutionTracer()
): ToolExecutionResult<T> {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const sanitizedArgs = sanitizeArgs(args);

  const entry = REGISTRY_MAP.get(toolName);
  if (!entry) {
    const message = sanitizeErrorMessage(`Unknown tool: "${toolName}"`);
    const completedMs = Date.now();
    const trace = tracer.record({
      toolName,
      status: "error",
      startedAt,
      completedAt: new Date(completedMs).toISOString(),
      durationMs: Math.max(0, completedMs - startedMs),
      sanitizedArgs,
      error: message,
    });
    return {
      ok: false,
      error: { code: "UNKNOWN_TOOL", message },
      evidence: {},
      trace,
    };
  }

  try {
    const result = entry.execute(bundle, args);
    const completedMs = Date.now();
    const trace = tracer.record({
      toolName: entry.name,
      status: "success",
      startedAt,
      completedAt: new Date(completedMs).toISOString(),
      durationMs: Math.max(0, completedMs - startedMs),
      sanitizedArgs,
      resultSummary: result.summary,
      evidence: result.evidence,
    });
    return {
      ok: true,
      data: result.data as T,
      evidence: result.evidence,
      trace,
    };
  } catch (err) {
    const message = normalizeError(err);
    const completedMs = Date.now();
    const code = err instanceof ArgumentValidationError ? "INVALID_ARGUMENTS" : "EXECUTION_ERROR";
    const details =
      err instanceof ArgumentValidationError && err.details
        ? err.details.map((detail) => sanitizeErrorMessage(detail))
        : undefined;
    const trace = tracer.record({
      toolName: entry.name,
      status: "error",
      startedAt,
      completedAt: new Date(completedMs).toISOString(),
      durationMs: Math.max(0, completedMs - startedMs),
      sanitizedArgs,
      error: message,
    });
    return {
      ok: false,
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
      evidence: {},
      trace,
    };
  }
}
