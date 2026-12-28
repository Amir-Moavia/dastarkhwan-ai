import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import { calculateDatasetCoverage } from "../backend/dist/services/datasetCoverage.js";
import { executeRegisteredTool } from "../backend/dist/tools/registry.js";
import { addDaysUtc } from "../backend/dist/tools/finance.js";
import { segmentCustomers } from "../backend/dist/tools/segmentCustomers.js";
import { analyzeMenuPerformance } from "../backend/dist/tools/analyzeMenuPerformance.js";

const BASE_DATE = "2031-01-17";
const MIDDLE_DATE = addDaysUtc(BASE_DATE, 34);
const END_DATE = addDaysUtc(BASE_DATE, 82);

function makeOrder(orderId, orderDate, channel, status, itemId, unitPricePkr) {
  return {
    order_id: orderId,
    customer_id: "C-1",
    order_date: orderDate,
    items: [{ item_id: itemId, quantity: 1, unit_price_pkr: unitPricePkr }],
    channel,
    order_status: status,
    total_amount_pkr: unitPricePkr,
  };
}

function makeCoverageFixture() {
  return {
    customers: [
      {
        customer_id: "C-1",
        name: "Coverage Test Customer",
        registration_date: "2030-12-01",
        city: "Lahore",
        total_orders: 2,
        favourite_category: "BBQ",
        last_order_date: END_DATE,
        customer_status: "active",
      },
    ],
    menu: [
      {
        item_id: "M-BBQ",
        name: "BBQ Platter",
        category: "BBQ",
        selling_price_pkr: 1000,
        food_cost_pkr: 400,
        is_available: true,
      },
      {
        item_id: "M-DRINK",
        name: "Mint Drink",
        category: "Drinks",
        selling_price_pkr: 200,
        food_cost_pkr: 50,
        is_available: true,
      },
    ],
    sales: [
      makeOrder("O-EARLY", BASE_DATE, "dine_in", "completed", "M-BBQ", 1000),
      makeOrder("O-MIDDLE", MIDDLE_DATE, "takeaway", "cancelled", "M-DRINK", 200),
      makeOrder("O-LATE", END_DATE, "dine_in", "completed", "M-BBQ", 1000),
    ],
    campaignRules: {
      monthly_budget_pkr: 10000,
      max_discount_pct: 20,
      min_profit_margin_pct: 25,
      allowed_campaign_channels: ["dine_in", "takeaway", "delivery"],
      excluded_days: ["Friday"],
    },
  };
}

function makeCampaignAssumptions(referenceDate) {
  return {
    eligibleCustomerCount: 10,
    expectedRedemptionRate: 0.5,
    discountPct: 10,
    discountScope: {
      type: "full_basket",
      basketItems: [{ item_id: "M-BBQ", quantity: 1 }],
    },
    channel: "dine_in",
    scheduledDays: ["Saturday", "Sunday"],
    referenceDate,
  };
}

function assertInvalidArgument(res, pattern) {
  assert.equal(res.ok, false);
  assert.equal(res.data, undefined);
  assert.equal(res.error.code, "INVALID_ARGUMENTS");
  assert.match(res.error.message, pattern);
  assert.equal(res.trace.status, "error");
}

function assertCoverageError(res, { field, requestedText, earliest, latest }) {
  assertInvalidArgument(res, /outside available sales coverage/);
  assert.ok(res.error.message.includes(`${field}:`));
  assert.ok(res.error.message.includes(requestedText));
  assert.ok(
    res.error.message.includes(`available sales coverage ${earliest} through ${latest}`)
  );
  assert.ok(res.error.details.includes(`field: ${field}`));
  assert.ok(res.error.details.some((detail) => detail.includes(requestedText)));
  assert.ok(
    res.error.details.includes(`available coverage: ${earliest} through ${latest}`)
  );
}

function assertUnavailableCoverageError(res, field) {
  assertInvalidArgument(res, /usable sales-date coverage is unavailable/);
  assert.ok(res.error.message.includes(`${field}:`));
  assert.ok(res.error.message.includes("available coverage: UNAVAILABLE"));
  assert.ok(res.error.details.includes(`field: ${field}`));
  assert.ok(res.error.details.includes("available coverage: UNAVAILABLE"));
  assert.doesNotMatch(res.error.message, /Cannot read|TypeError|null/i);
}

describe("Stage 2 — Sales analysis date coverage validation", () => {
  it("accepts valid in-coverage baseline and current periods and calculates correctly", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);

    const res = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.earliestOrderDate,
      },
      currentPeriod: {
        startDate: coverage.latestOrderDate,
        endDate: coverage.latestOrderDate,
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.data.baseline.completedRevenuePkr, 1000);
    assert.equal(res.data.baseline.completedOrderCount, 1);
    assert.equal(res.data.current.completedRevenuePkr, 1000);
    assert.equal(res.data.current.completedOrderCount, 1);
    assert.equal(res.data.deltaRevenuePkr, 0);
  });

  it("preserves the existing weekend comparison regression on the loaded dataset", () => {
    const actualBundle = loadDatasets();
    const res = executeRegisteredTool("analyzeSales", actualBundle, {
      baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
      currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
      dayType: "weekend",
    });

    assert.equal(res.ok, true);
    assert.equal(res.data.baseline.completedRevenuePkr, 336300);
    assert.equal(res.data.current.completedRevenuePkr, 269040);
    assert.equal(res.data.deltaRevenuePkr, -67260);
    assert.equal(res.data.deltaRevenuePct, -20);
  });

  it("rejects a baseline period entirely before coverage", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const beforeStart = addDaysUtc(coverage.earliestOrderDate, -10);
    const beforeEnd = addDaysUtc(coverage.earliestOrderDate, -1);

    const res = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: { startDate: beforeStart, endDate: beforeEnd },
      currentPeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
    });

    assertCoverageError(res, {
      field: "baselinePeriod",
      requestedText: `${beforeStart} through ${beforeEnd}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("rejects a current period entirely after coverage", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const afterStart = addDaysUtc(coverage.latestOrderDate, 1);
    const afterEnd = addDaysUtc(coverage.latestOrderDate, 10);

    const res = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
      currentPeriod: { startDate: afterStart, endDate: afterEnd },
    });

    assertCoverageError(res, {
      field: "currentPeriod",
      requestedText: `${afterStart} through ${afterEnd}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("rejects partially overlapping periods at either coverage boundary", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const beforeEarliest = addDaysUtc(coverage.earliestOrderDate, -2);
    const afterLatest = addDaysUtc(coverage.latestOrderDate, 2);

    const startsBefore = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: { startDate: beforeEarliest, endDate: coverage.earliestOrderDate },
      currentPeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
    });
    assertCoverageError(startsBefore, {
      field: "baselinePeriod",
      requestedText: `${beforeEarliest} through ${coverage.earliestOrderDate}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });

    const endsAfter = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
      currentPeriod: { startDate: coverage.latestOrderDate, endDate: afterLatest },
    });
    assertCoverageError(endsAfter, {
      field: "currentPeriod",
      requestedText: `${coverage.latestOrderDate} through ${afterLatest}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("continues to reject invalid calendar dates", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);

    const res = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: { startDate: "2031-02-30", endDate: "2031-03-01" },
      currentPeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
    });

    assertInvalidArgument(res, /Invalid calendar date/);
    assert.ok(res.error.message.includes("baselinePeriod.startDate"));
  });

  it("preserves valid in-coverage zero results when a selected filter matches no orders", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);

    const res = executeRegisteredTool("analyzeSales", bundle, {
      baselinePeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
      currentPeriod: {
        startDate: coverage.earliestOrderDate,
        endDate: coverage.latestOrderDate,
      },
      channel: "delivery",
    });

    assert.equal(res.ok, true);
    assert.equal(res.data.baseline.completedOrderCount, 0);
    assert.equal(res.data.baseline.completedRevenuePkr, 0);
    assert.equal(res.data.baseline.zeroDenominatorFlagged, true);
    assert.equal(res.data.current.completedOrderCount, 0);
    assert.equal(res.data.current.completedRevenuePkr, 0);
    assert.equal(res.data.current.zeroDenominatorFlagged, true);
    assert.equal(res.error, undefined);
  });
});

describe("Stage 2 — Segmentation reference-date coverage validation", () => {
  it("rejects a reference date before coverage", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const referenceDate = addDaysUtc(coverage.earliestOrderDate, -1);

    const res = executeRegisteredTool("segmentCustomers", bundle, { referenceDate });

    assertCoverageError(res, {
      field: "referenceDate",
      requestedText: referenceDate,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("rejects a reference date after coverage", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const referenceDate = addDaysUtc(coverage.latestOrderDate, 1);

    const res = executeRegisteredTool("segmentCustomers", bundle, { referenceDate });

    assertCoverageError(res, {
      field: "referenceDate",
      requestedText: referenceDate,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("accepts both earliest and latest coverage boundaries as reference dates", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);

    for (const referenceDate of [coverage.earliestOrderDate, coverage.latestOrderDate]) {
      const res = executeRegisteredTool("segmentCustomers", bundle, { referenceDate });
      assert.equal(res.ok, true);
      assert.equal(res.error, undefined);
      assert.equal(res.data.referenceDate, referenceDate);
    }
  });

  it("preserves existing segment counts and spend reconciliation on a valid reference date", () => {
    const actualBundle = loadDatasets();
    const coverage = calculateDatasetCoverage(actualBundle.sales);
    const referenceDate = coverage.latestOrderDate;

    const res = executeRegisteredTool("segmentCustomers", actualBundle, { referenceDate });
    assert.equal(res.ok, true);

    const direct = segmentCustomers(actualBundle, { referenceDate });
    assert.deepEqual(res.data.segments, direct.segments);

    const totalCustomerCount = res.data.segments.reduce(
      (sum, segment) => sum + segment.customerCount,
      0
    );
    assert.equal(totalCustomerCount, actualBundle.customers.length);

    const totalSegmentSpend = res.data.segments.reduce(
      (sum, segment) => sum + segment.totalCompletedSpendPkr,
      0
    );
    assert.equal(totalSegmentSpend, res.data.totalCompletedRevenuePkr);

    const expectedCompletedSpend = actualBundle.sales
      .filter((order) => order.order_status === "completed")
      .reduce((sum, order) => sum + order.total_amount_pkr, 0);
    assert.equal(res.data.totalCompletedRevenuePkr, expectedCompletedSpend);

    const neverPurchased = res.data.segments.find(
      (segment) => segment.segment === "never_purchased"
    );
    assert.equal(neverPurchased.customerCount, 0);
  });
});

describe("Stage 2 — Menu performance coverage and category validation", () => {
  it("accepts an in-coverage date range", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const dateRange = {
      startDate: coverage.earliestOrderDate,
      endDate: coverage.latestOrderDate,
    };

    const res = executeRegisteredTool("analyzeMenuPerformance", bundle, { dateRange });

    assert.equal(res.ok, true);
    assert.deepEqual(res.data.dateRange, dateRange);
    assert.equal(res.data.totalGrossRevenuePkr, 2000);
    assert.equal(res.data.totalContributionProfitPkr, 1200);
  });

  it("rejects an out-of-coverage date range", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const startDate = addDaysUtc(coverage.earliestOrderDate, -10);
    const endDate = addDaysUtc(coverage.earliestOrderDate, -1);

    const res = executeRegisteredTool("analyzeMenuPerformance", bundle, {
      dateRange: { startDate, endDate },
    });

    assertCoverageError(res, {
      field: "dateRange",
      requestedText: `${startDate} through ${endDate}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("rejects a partially overlapping date range", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const startDate = addDaysUtc(coverage.earliestOrderDate, -1);

    const res = executeRegisteredTool("analyzeMenuPerformance", bundle, {
      dateRange: { startDate, endDate: coverage.earliestOrderDate },
    });

    assertCoverageError(res, {
      field: "dateRange",
      requestedText: `${startDate} through ${coverage.earliestOrderDate}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("rejects a date range entirely after coverage", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const startDate = addDaysUtc(coverage.latestOrderDate, 1);
    const endDate = addDaysUtc(coverage.latestOrderDate, 8);

    const res = executeRegisteredTool("analyzeMenuPerformance", bundle, {
      dateRange: { startDate, endDate },
    });

    assertCoverageError(res, {
      field: "dateRange",
      requestedText: `${startDate} through ${endDate}`,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("preserves whole-dataset menu analysis when dateRange is omitted", () => {
    const actualBundle = loadDatasets();

    const res = executeRegisteredTool("analyzeMenuPerformance", actualBundle, {});

    assert.equal(res.ok, true);
    assert.equal(res.data.dateRange, undefined);
    assert.equal(res.data.items.length, actualBundle.menu.length);
    assert.deepEqual(res.data, analyzeMenuPerformance(actualBundle));
  });

  it("accepts valid menu categories case-insensitively and normalizes to canonical spelling", () => {
    const actualBundle = loadDatasets();
    const canonicalCategory = actualBundle.menu[0].category;
    const mixedCaseCategory = [...canonicalCategory]
      .map((char, index) => (index % 2 === 0 ? char.toUpperCase() : char.toLowerCase()))
      .join("");
    assert.notEqual(mixedCaseCategory, canonicalCategory);

    const res = executeRegisteredTool("analyzeMenuPerformance", actualBundle, {
      category: mixedCaseCategory,
    });
    const exactRes = executeRegisteredTool("analyzeMenuPerformance", actualBundle, {
      category: canonicalCategory,
    });

    assert.equal(res.ok, true);
    assert.equal(res.data.categoryFilter, canonicalCategory);
    assert.ok(res.data.items.length > 0);
    assert.ok(
      res.data.items.every(
        (item) => item.category === canonicalCategory
      )
    );
    assert.deepEqual(res.data.items, exactRes.data.items);
    assert.equal(res.data.totalGrossRevenuePkr, exactRes.data.totalGrossRevenuePkr);
  });

  it("rejects an unknown category instead of returning zero metrics", () => {
    const actualBundle = loadDatasets();

    const res = executeRegisteredTool("analyzeMenuPerformance", actualBundle, {
      category: "Definitely-Not-A-Menu-Category",
    });

    assertInvalidArgument(res, /Unknown menu category/);
    assert.ok(res.error.message.includes("category:"));
    assert.ok(res.error.message.includes("Definitely-Not-A-Menu-Category"));
    assert.ok(res.error.message.includes("Available categories:"));
    assert.ok(res.error.details.includes("field: category"));
    assert.ok(
      res.error.details.includes("rejected category: Definitely-Not-A-Menu-Category")
    );
    assert.ok(res.error.details.some((detail) => detail.startsWith("available categories: ")));
  });
});

describe("Stage 2 — Campaign reference-date coverage validation", () => {
  it("rejects an out-of-coverage assumptions.referenceDate for validateCampaign and compareCampaigns", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const invalidReferenceDate = addDaysUtc(coverage.earliestOrderDate, -1);

    const validateRes = executeRegisteredTool("validateCampaign", bundle, {
      campaignId: "CAMP-BEFORE",
      assumptions: makeCampaignAssumptions(invalidReferenceDate),
      campaignRules: bundle.campaignRules,
    });
    assertCoverageError(validateRes, {
      field: "assumptions.referenceDate",
      requestedText: invalidReferenceDate,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });

    const compareRes = executeRegisteredTool("compareCampaigns", bundle, {
      candidates: [
        {
          campaignId: "CAMP-1",
          name: "Before Coverage",
          assumptions: makeCampaignAssumptions(invalidReferenceDate),
        },
        {
          campaignId: "CAMP-2",
          name: "Valid Reference",
          assumptions: makeCampaignAssumptions(coverage.latestOrderDate),
        },
      ],
    });
    assertCoverageError(compareRes, {
      field: "candidates[0].assumptions.referenceDate",
      requestedText: invalidReferenceDate,
      earliest: coverage.earliestOrderDate,
      latest: coverage.latestOrderDate,
    });
  });

  it("accepts a valid in-coverage reference date for campaign validation and comparison", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const referenceDate = coverage.latestOrderDate;

    const validateRes = executeRegisteredTool("validateCampaign", bundle, {
      campaignId: "CAMP-VALID",
      assumptions: makeCampaignAssumptions(referenceDate),
      campaignRules: bundle.campaignRules,
    });
    assert.equal(validateRes.ok, true);
    assert.equal(validateRes.data.valid, true);

    const compareRes = executeRegisteredTool("compareCampaigns", bundle, {
      candidates: [
        {
          campaignId: "CAMP-A",
          name: "First Valid",
          assumptions: makeCampaignAssumptions(referenceDate),
        },
        {
          campaignId: "CAMP-B",
          name: "Second Valid",
          assumptions: {
            ...makeCampaignAssumptions(referenceDate),
            discountPct: 15,
          },
        },
      ],
    });
    assert.equal(compareRes.ok, true);
    assert.equal(compareRes.data.simulations.length, 2);
  });

  it("keeps a future simulationPeriod valid while enforcing existing campaign rules", () => {
    const bundle = makeCoverageFixture();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const futureStart = addDaysUtc(coverage.latestOrderDate, 30);
    const futureEnd = addDaysUtc(coverage.latestOrderDate, 40);
    assert.ok(futureStart > coverage.latestOrderDate);

    const res = executeRegisteredTool("validateCampaign", bundle, {
      campaignId: "CAMP-FUTURE",
      assumptions: {
        ...makeCampaignAssumptions(coverage.latestOrderDate),
        simulationPeriod: { startDate: futureStart, endDate: futureEnd },
      },
      campaignRules: bundle.campaignRules,
    });

    assert.equal(res.ok, true);
    assert.equal(res.data.valid, true);
    assert.deepEqual(res.data.evidence.dateRanges, [
      { startDate: futureStart, endDate: futureEnd },
    ]);

    const compareRes = executeRegisteredTool("compareCampaigns", bundle, {
      candidates: [
        {
          campaignId: "CAMP-FUTURE-A",
          name: "Future Period A",
          assumptions: {
            ...makeCampaignAssumptions(coverage.latestOrderDate),
            simulationPeriod: { startDate: futureStart, endDate: futureEnd },
          },
        },
        {
          campaignId: "CAMP-FUTURE-B",
          name: "Future Period B",
          assumptions: {
            ...makeCampaignAssumptions(coverage.latestOrderDate),
            discountPct: 15,
            simulationPeriod: { startDate: futureStart, endDate: futureEnd },
          },
        },
      ],
    });
    assert.equal(compareRes.ok, true);
    assert.equal(compareRes.data.simulations.length, 2);
    assert.deepEqual(compareRes.data.simulations[0].evidence.dateRanges, [
      { startDate: futureStart, endDate: futureEnd },
    ]);
  });
});

describe("Stage 2 — Empty sales coverage handling", () => {
  it("returns structured unavailable-coverage errors without null comparisons or unhandled exceptions", () => {
    const bundle = { ...makeCoverageFixture(), sales: [] };
    const coverage = calculateDatasetCoverage(bundle.sales);
    assert.equal(coverage.hasUsableSalesDateCoverage, false);
    assert.equal(coverage.earliestOrderDate, null);
    assert.equal(coverage.latestOrderDate, null);

    const requestedRange = {
      startDate: BASE_DATE,
      endDate: addDaysUtc(BASE_DATE, 7),
    };
    const cases = [
      {
        toolName: "analyzeSales",
        args: { baselinePeriod: requestedRange, currentPeriod: requestedRange },
        field: "baselinePeriod",
      },
      {
        toolName: "segmentCustomers",
        args: { referenceDate: BASE_DATE },
        field: "referenceDate",
      },
      {
        toolName: "analyzeMenuPerformance",
        args: { dateRange: requestedRange },
        field: "dateRange",
      },
      {
        toolName: "validateCampaign",
        args: {
          campaignId: "CAMP-EMPTY",
          assumptions: makeCampaignAssumptions(BASE_DATE),
          campaignRules: bundle.campaignRules,
        },
        field: "assumptions.referenceDate",
      },
      {
        toolName: "compareCampaigns",
        args: {
          candidates: [
            {
              campaignId: "CAMP-EMPTY-A",
              name: "Empty A",
              assumptions: makeCampaignAssumptions(BASE_DATE),
            },
            {
              campaignId: "CAMP-EMPTY-B",
              name: "Empty B",
              assumptions: makeCampaignAssumptions(BASE_DATE),
            },
          ],
        },
        field: "candidates[0].assumptions.referenceDate",
      },
    ];

    for (const testCase of cases) {
      let res;
      assert.doesNotThrow(() => {
        res = executeRegisteredTool(testCase.toolName, bundle, testCase.args);
      });
      assertUnavailableCoverageError(res, testCase.field);
    }
  });

  it("preserves whole-dataset menu analysis without a date filter on empty sales", () => {
    const bundle = { ...makeCoverageFixture(), sales: [] };

    const res = executeRegisteredTool("analyzeMenuPerformance", bundle, {});

    assert.equal(res.ok, true);
    assert.equal(res.data.dateRange, undefined);
    assert.equal(res.data.items.length, bundle.menu.length);
    assert.equal(res.data.totalGrossRevenuePkr, 0);
    assert.equal(res.data.totalContributionProfitPkr, 0);
  });
});
