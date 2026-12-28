import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import { analyzeSales } from "../backend/dist/tools/analyzeSales.js";
import { segmentCustomers } from "../backend/dist/tools/segmentCustomers.js";
import { analyzeCustomer } from "../backend/dist/tools/analyzeCustomer.js";
import { analyzeMenuPerformance } from "../backend/dist/tools/analyzeMenuPerformance.js";
import { compareCampaigns } from "../backend/dist/tools/compareCampaigns.js";
import { validateCampaign } from "../backend/dist/tools/validateCampaign.js";

function makeFixture() {
  return {
    customers: [
      {
        customer_id: "C-NEW",
        name: "New User",
        registration_date: "2026-12-20",
        city: "Lahore",
        total_orders: 99,
        favourite_category: "BBQ",
        last_order_date: "2026-01-01",
        customer_status: "frequent",
      },
      {
        customer_id: "C-NEVER",
        name: "Never Purchased",
        registration_date: "2026-01-01",
        city: "Lahore",
        total_orders: 5,
        favourite_category: "BBQ",
        last_order_date: "2026-12-20",
        customer_status: "recently_inactive",
      },
      {
        customer_id: "C-CANCEL",
        name: "Cancelled Only",
        registration_date: "2026-01-01",
        city: "Karachi",
        total_orders: 1,
        favourite_category: "Biryani",
        last_order_date: "2026-12-10",
        customer_status: "recently_inactive",
      },
      {
        customer_id: "C-INACT-HI",
        name: "Inactive High Ticket",
        registration_date: "2026-01-01",
        city: "Lahore",
        total_orders: 1,
        favourite_category: "BBQ",
        last_order_date: "2026-11-15",
        customer_status: "active",
      },
      {
        customer_id: "C-INACT-LO",
        name: "Inactive Low Ticket",
        registration_date: "2026-01-01",
        city: "Lahore",
        total_orders: 1,
        favourite_category: "Drinks",
        last_order_date: "2026-11-15",
        customer_status: "high_value",
      },
      {
        customer_id: "C-FREQ",
        name: "Frequent Buyer",
        registration_date: "2026-01-01",
        city: "Islamabad",
        total_orders: 1,
        favourite_category: "Karahi",
        last_order_date: "2026-12-22",
        customer_status: "occasional",
      },
      {
        customer_id: "C-SINGLE",
        name: "One Order Active",
        registration_date: "2026-01-01",
        city: "Lahore",
        total_orders: 10,
        favourite_category: "Biryani",
        last_order_date: "2026-12-20",
        customer_status: "frequent",
      },
    ],
    menu: [
      {
        item_id: "M-BBQ",
        name: "BBQ Platter",
        category: "BBQ",
        selling_price_pkr: 4000,
        food_cost_pkr: 1600,
        is_available: true,
      },
      {
        item_id: "M-DRINK",
        name: "Mint Margarita",
        category: "Drinks",
        selling_price_pkr: 400,
        food_cost_pkr: 100,
        is_available: true,
      },
      {
        item_id: "M-ROUND",
        name: "Precision Dish",
        category: "Karahi",
        selling_price_pkr: 333.33,
        food_cost_pkr: 100,
        is_available: true,
      },
      {
        item_id: "M-UNUSED",
        name: "Seasonal Dish",
        category: "Handi",
        selling_price_pkr: 1500,
        food_cost_pkr: 600,
        is_available: true,
      },
    ],
    sales: [
      {
        order_id: "O-1",
        customer_id: "C-CANCEL",
        order_date: "2026-12-12",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "delivery",
        order_status: "cancelled",
        total_amount_pkr: 4000,
      },
      {
        order_id: "O-2",
        customer_id: "C-INACT-HI",
        order_date: "2026-11-15",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "dine_in",
        order_status: "completed",
        total_amount_pkr: 4000,
      },
      {
        order_id: "O-3",
        customer_id: "C-INACT-LO",
        order_date: "2026-11-14",
        items: [{ item_id: "M-DRINK", quantity: 1, unit_price_pkr: 400 }],
        channel: "dine_in",
        order_status: "completed",
        total_amount_pkr: 400,
      },
      {
        order_id: "O-4",
        customer_id: "C-FREQ",
        order_date: "2026-11-10",
        items: [{ item_id: "M-DRINK", quantity: 2, unit_price_pkr: 400 }],
        channel: "takeaway",
        order_status: "completed",
        total_amount_pkr: 800,
      },
      {
        order_id: "O-5",
        customer_id: "C-FREQ",
        order_date: "2026-12-01",
        items: [{ item_id: "M-DRINK", quantity: 1, unit_price_pkr: 400 }],
        channel: "takeaway",
        order_status: "completed",
        total_amount_pkr: 400,
      },
      {
        order_id: "O-6",
        customer_id: "C-FREQ",
        order_date: "2026-12-22",
        items: [{ item_id: "M-DRINK", quantity: 1, unit_price_pkr: 400 }],
        channel: "takeaway",
        order_status: "completed",
        total_amount_pkr: 400,
      },
      {
        order_id: "O-7",
        customer_id: "C-SINGLE",
        order_date: "2026-12-19",
        items: [{ item_id: "M-DRINK", quantity: 1, unit_price_pkr: 400 }],
        channel: "dine_in",
        order_status: "completed",
        total_amount_pkr: 400,
      },
    ],
    campaignRules: {
      monthly_budget_pkr: 10000,
      max_discount_pct: 20,
      min_profit_margin_pct: 30,
      allowed_campaign_channels: ["dine_in", "takeaway"],
      excluded_days: ["Friday"],
    },
  };
}

const baseAssumptions = {
  eligibleCustomerCount: 20,
  expectedRedemptionRate: 0.5, // derived = 10
  discountPct: 10,
  discountScope: {
    type: "full_basket",
    basketItems: [{ item_id: "M-BBQ", quantity: 1 }],
  },
  channel: "dine_in",
  scheduledDays: ["Saturday", "Sunday"],
  referenceDate: "2026-12-25",
};

describe("analyzeSales", () => {
  it("keeps increased cancellations separate from a decrease in completed revenue", () => {
    const fixture = makeFixture();
    fixture.sales = [
      {
        order_id: "BASE-COMPLETE", customer_id: "C-FREQ", order_date: "2026-11-01",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "delivery", order_status: "completed", total_amount_pkr: 1000,
      },
      {
        order_id: "CURRENT-COMPLETE", customer_id: "C-FREQ", order_date: "2026-12-01",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "delivery", order_status: "completed", total_amount_pkr: 400,
      },
      {
        order_id: "CURRENT-CANCEL-1", customer_id: "C-FREQ", order_date: "2026-12-02",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "delivery", order_status: "cancelled", total_amount_pkr: 500,
      },
      {
        order_id: "CURRENT-CANCEL-2", customer_id: "C-FREQ", order_date: "2026-12-03",
        items: [{ item_id: "M-BBQ", quantity: 1, unit_price_pkr: 4000 }],
        channel: "delivery", order_status: "cancelled", total_amount_pkr: 700,
      },
    ];

    const result = analyzeSales(fixture, {
      baselinePeriod: { startDate: "2026-11-01", endDate: "2026-11-01" },
      currentPeriod: { startDate: "2026-12-01", endDate: "2026-12-03" },
      channel: "delivery",
    });

    assert.equal(result.baseline.completedRevenuePkr, 1000);
    assert.equal(result.current.completedRevenuePkr, 400);
    assert.equal(result.deltaRevenuePkr, -600);
    assert.equal(result.baseline.cancelledOrderCount, 0);
    assert.equal(result.current.cancelledOrderCount, 2);
    assert.equal(result.current.cancelledPotentialValuePkr, 1200);
    assert.equal(result.byChannel[0].deltaRevenuePkr, -600);
  });

  it("calculates exact weekend completed revenue and excludes cancelled orders", () => {
    const fixture = makeFixture();
    const res = analyzeSales(fixture, {
      baselinePeriod: { startDate: "2026-11-14", endDate: "2026-11-15" },
      currentPeriod: { startDate: "2026-12-12", endDate: "2026-12-19" },
      dayType: "weekend",
    });

    assert.equal(res.baseline.completedRevenuePkr, 4400);
    assert.equal(res.baseline.completedOrderCount, 2);
    assert.equal(res.baseline.averageOrderValuePkr, 2200);
    assert.equal(res.current.completedRevenuePkr, 400);
    assert.equal(res.current.cancelledOrderCount, 1);
    assert.equal(res.current.cancelledPotentialValuePkr, 4000);
    assert.equal(res.deltaRevenuePkr, -4000);
  });

  it("handles weekday filtering, zero-order periods, and invalid date ranges", () => {
    const fixture = makeFixture();
    const weekday = analyzeSales(fixture, {
      baselinePeriod: { startDate: "2026-11-10", endDate: "2026-11-10" },
      currentPeriod: { startDate: "2026-10-01", endDate: "2026-10-05" },
      dayType: "weekday",
    });
    assert.equal(weekday.baseline.completedRevenuePkr, 800);
    assert.equal(weekday.current.completedOrderCount, 0);
    assert.equal(weekday.current.zeroDenominatorFlagged, true);

    assert.throws(
      () =>
        analyzeSales(fixture, {
          baselinePeriod: { startDate: "2026-12-10", endDate: "2026-12-01" },
          currentPeriod: { startDate: "2026-12-11", endDate: "2026-12-20" },
        }),
      /startDate/
    );
  });

  it("verifies synthetic dataset 20% weekend decline", () => {
    const bundle = loadDatasets();
    const res = analyzeSales(bundle, {
      baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
      currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
      dayType: "weekend",
    });
    assert.equal(res.baseline.completedRevenuePkr, 336300);
    assert.equal(res.current.completedRevenuePkr, 269040);
    assert.equal(res.deltaRevenuePkr, -67260);
    assert.equal(res.deltaRevenuePct, -20);
  });
});

describe("segmentCustomers", () => {
  it("enforces frequentMinOrders >= 3 and finite thresholds", () => {
    const fixture = makeFixture();
    assert.throws(
      () => segmentCustomers(fixture, { referenceDate: "2026-12-25", frequentMinOrders: 2 }),
      /frequentMinOrders/
    );
    assert.throws(
      () => segmentCustomers(fixture, { referenceDate: "2026-12-25", highTicketThresholdPkr: -1 }),
      /highTicketThresholdPkr/
    );
    assert.throws(
      () => segmentCustomers(fixture, { referenceDate: "2026-12-25", highTicketThresholdPkr: NaN }),
      /highTicketThresholdPkr/
    );
    assert.throws(
      () => segmentCustomers(fixture, { referenceDate: "2026-12-25", windowDays: 0 }),
      /windowDays/
    );
  });

  it("applies exact precedence, separates lifetime vs window evidence, and reconciles", () => {
    const fixture = makeFixture();
    const res = segmentCustomers(fixture, { referenceDate: "2026-12-25" });

    const byId = new Map(res.customers.map((c) => [c.customerId, c]));
    assert.equal(byId.get("C-NEW").primarySegment, "new");
    assert.equal(byId.get("C-NEVER").primarySegment, "never_purchased");
    assert.equal(byId.get("C-CANCEL").primarySegment, "never_purchased");
    assert.equal(byId.get("C-INACT-HI").primarySegment, "recently_inactive_high_ticket");
    assert.equal(byId.get("C-INACT-LO").primarySegment, "recently_inactive_low_ticket");
    assert.equal(byId.get("C-FREQ").primarySegment, "frequent");
    assert.equal(byId.get("C-SINGLE").primarySegment, "occasional");

    const sumCount = res.segments.reduce((s, seg) => s + seg.customerCount, 0);
    const sumSpend = res.segments.reduce((s, seg) => s + seg.totalCompletedSpendPkr, 0);
    assert.equal(sumCount, 7);
    assert.equal(sumSpend, 6400); // manually: 4000 + 400 + 800 + 400 + 400 + 400
    assert.ok(Array.isArray(res.evidence.lifetimeOrderIds));
    assert.ok(Array.isArray(res.evidence.historyWindowOrderIds));

    // Earlier reference date shifts C-INACT-HI to active high-ticket
    const earlier = segmentCustomers(fixture, { referenceDate: "2026-11-20" });
    const earlierById = new Map(earlier.customers.map((c) => [c.customerId, c]));
    assert.equal(earlierById.get("C-INACT-HI").primarySegment, "high_ticket_active");
  });

  it("distinguishes CUST-001..CUST-015 from CUST-016..CUST-018 in synthetic dataset", () => {
    const bundle = loadDatasets();
    const res = segmentCustomers(bundle, { referenceDate: "2026-12-25" });
    const byId = new Map(res.customers.map((c) => [c.customerId, c]));
    assert.equal(byId.get("CUST-001").primarySegment, "recently_inactive_high_ticket");
    assert.equal(byId.get("CUST-015").primarySegment, "recently_inactive_high_ticket");
    assert.equal(byId.get("CUST-016").primarySegment, "recently_inactive_low_ticket");
    assert.equal(byId.get("CUST-018").primarySegment, "recently_inactive_low_ticket");
    assert.equal(
      res.segments.reduce((s, seg) => s + seg.customerCount, 0),
      100
    );
  });
});

describe("analyzeCustomer & analyzeMenuPerformance", () => {
  it("does not expose a customer-segment-to-menu-item relationship in separate aggregate outputs", () => {
    const fixture = makeFixture();
    const segments = segmentCustomers(fixture, { referenceDate: "2026-12-25" });
    const menu = analyzeMenuPerformance(fixture);

    assert.ok(segments.segments.some((segment) => segment.segment === "recently_inactive_high_ticket"));
    assert.ok(menu.items.some((item) => item.name === "BBQ Platter"));
    assert.equal(Object.hasOwn(menu, "customerItemRelationships"), false);
    assert.equal(Object.hasOwn(menu.evidence, "customerIds"), false);
    assert.equal(Object.hasOwn(segments, "itemPerformanceBySegment"), false);
    assert.equal(Object.hasOwn(segments.evidence, "itemIds"), false);
    assert.equal(Object.hasOwn(menu.items[0], "customerIds"), false);
  });

  it("analyzes customer history and rejects unknown ID", () => {
    const fixture = makeFixture();
    const hi = analyzeCustomer(fixture, { customerId: "C-INACT-HI" });
    assert.equal(hi.completedOrderCount, 1);
    assert.equal(hi.completedSpendPkr, 4000);
    assert.equal(hi.averageCompletedOrderValuePkr, 4000);

    const cancelOnly = analyzeCustomer(fixture, { customerId: "C-CANCEL" });
    assert.equal(cancelOnly.completedOrderCount, 0);
    assert.equal(cancelOnly.cancelledOrderCount, 1);
    assert.equal(cancelOnly.zeroDenominatorFlagged, true);

    assert.throws(() => analyzeCustomer(fixture, { customerId: "C-404" }), /not found/);
  });

  it("computes menu revenue, food cost, contribution profit, margin, and unused items", () => {
    const fixture = makeFixture();
    const res = analyzeMenuPerformance(fixture);
    const bbq = res.items.find((i) => i.itemId === "M-BBQ");
    const drink = res.items.find((i) => i.itemId === "M-DRINK");
    const unused = res.items.find((i) => i.itemId === "M-UNUSED");

    assert.equal(bbq.unitsSold, 1);
    assert.equal(bbq.grossRevenuePkr, 4000);
    assert.equal(bbq.foodCostPkr, 1600);
    assert.equal(bbq.contributionProfitPkr, 2400);
    assert.equal(bbq.contributionMarginPct, 60);

    assert.equal(drink.unitsSold, 6);
    assert.equal(drink.grossRevenuePkr, 2400);
    assert.equal(drink.foodCostPkr, 600);
    assert.equal(drink.contributionProfitPkr, 1800);
    assert.equal(drink.contributionMarginPct, 75);

    assert.equal(unused.unitsSold, 0);
    assert.equal(unused.zeroDenominatorFlagged, true);
  });

  it("keeps campaign projection assumptions and validated proposal assumptions as separate snapshots", () => {
    const fixture = makeFixture();
    const comparisonDays = ["Friday", "Saturday", "Sunday"];
    const validatedDays = ["Saturday", "Sunday"];
    const comparison = compareCampaigns(fixture, {
      candidates: [
        {
          campaignId: "CAMP-FRI-WEEKEND",
          name: "Friday-inclusive scenario",
          assumptions: { ...baseAssumptions, scheduledDays: comparisonDays },
        },
        {
          campaignId: "CAMP-WEEKEND",
          name: "Weekend scenario",
          assumptions: { ...baseAssumptions, scheduledDays: validatedDays },
        },
      ],
    });

    const rejectedValidation = validateCampaign(fixture, {
      campaignId: "CAMP-FRI-WEEKEND",
      assumptions: {
        ...baseAssumptions,
        scheduledDays: comparisonDays,
        simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-27" },
      },
      campaignRules: fixture.campaignRules,
    });
    const acceptedValidation = validateCampaign(fixture, {
      campaignId: "CAMP-FRI-WEEKEND",
      assumptions: {
        ...baseAssumptions,
        scheduledDays: validatedDays,
        simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-27" },
      },
      campaignRules: fixture.campaignRules,
    });

    assert.deepEqual(comparison.simulations[0].assumptions.scheduledDays, comparisonDays);
    assert.equal(Object.hasOwn(comparison.simulations[0].projectedFinancials, "actualRedemptionCount"), false);
    assert.equal(Object.hasOwn(comparison.simulations[0].projectedFinancials, "actualContributionMarginPct"), false);
    assert.equal(rejectedValidation.valid, false);
    assert.deepEqual(rejectedValidation.assumptionsUsed.scheduledDays, comparisonDays);
    assert.equal(acceptedValidation.valid, true);
    assert.deepEqual(acceptedValidation.assumptionsUsed.scheduledDays, validatedDays);
    assert.deepEqual(comparison.simulations[0].assumptions.scheduledDays, comparisonDays);
    assert.equal(acceptedValidation.campaignId, comparison.simulations[0].campaignId);
  });
});

describe("Redemption, DiscountScope & Financial Calculations", () => {
  const comparePair = (fixture, firstCandidate) =>
    compareCampaigns(fixture, {
      candidates: [
        firstCandidate,
        {
          campaignId: "ALT-BASE",
          name: "Baseline Alt",
          assumptions: baseAssumptions,
        },
      ],
    });

  it("A. derives expectedRedemptionCount deterministically and rejects caller overrides", () => {
    const fixture = makeFixture();

    const r20 = comparePair(fixture, {
      campaignId: "R-20",
      name: "20% of 100",
      assumptions: { ...baseAssumptions, eligibleCustomerCount: 100, expectedRedemptionRate: 0.2 },
    });
    assert.equal(r20.simulations[0].projectedFinancials.derivedRedemptionCount, 20);
    assert.equal(r20.simulations[0].eligibleCustomerCountSource, "explicit_assumption");
    assert.ok("pricingReference" in r20.simulations[0]);

    const r0 = comparePair(fixture, {
      campaignId: "R-0",
      name: "Zero rate",
      assumptions: { ...baseAssumptions, eligibleCustomerCount: 100, expectedRedemptionRate: 0 },
    });
    assert.equal(r0.simulations[0].projectedFinancials.derivedRedemptionCount, 0);
    assert.equal(r0.simulations[0].projectedFinancials.zeroDenominatorFlagged, true);

    const r1 = comparePair(fixture, {
      campaignId: "R-1",
      name: "Full rate",
      assumptions: { ...baseAssumptions, eligibleCustomerCount: 15, expectedRedemptionRate: 1 },
    });
    assert.equal(r1.simulations[0].projectedFinancials.derivedRedemptionCount, 15);

    // Rounding boundary: 3 * 0.5 = 1.5 -> Math.round(1.5) = 2
    const rRound = comparePair(fixture, {
      campaignId: "R-ROUND",
      name: "Round boundary",
      assumptions: { ...baseAssumptions, eligibleCustomerCount: 3, expectedRedemptionRate: 0.5 },
    });
    assert.equal(rRound.simulations[0].projectedFinancials.derivedRedemptionCount, 2);

    // Reject single-candidate compareCampaigns call
    assert.throws(
      () =>
        compareCampaigns(fixture, {
          candidates: [
            {
              campaignId: "SINGLE-ONLY",
              name: "Only one",
              assumptions: baseAssumptions,
            },
          ],
        }),
      /at least 2/
    );

    // Reject contradictory caller-supplied expectedRedemptionCount
    assert.throws(
      () =>
        comparePair(fixture, {
          campaignId: "R-BAD",
          name: "Override attempt",
          assumptions: { ...baseAssumptions, expectedRedemptionCount: 99 },
        }),
      /expectedRedemptionCount/
    );
  });

  it("B. validates discriminated DiscountScope strictly", () => {
    const fixture = makeFixture();

    // Valid selected_items (only M-BBQ discounted out of M-BBQ + M-DRINK)
    const sel = comparePair(fixture, {
      campaignId: "S-ITEMS",
      name: "Selected item",
      assumptions: {
        ...baseAssumptions,
        discountScope: {
          type: "selected_items",
          itemIds: ["M-BBQ"],
          basketItems: [
            { item_id: "M-BBQ", quantity: 1 },
            { item_id: "M-DRINK", quantity: 2 },
          ],
        },
      },
    });
    // Per order: gross = 4000 + 800 = 4800; eligible = 4000; discount (10%) = 400; food = 1600 + 200 = 1800
    // For 10 redemptions: gross 48000, eligible 40000, discount 4000, discounted 44000, food 18000, profit 26000
    const sf = sel.simulations[0].projectedFinancials;
    assert.equal(sf.grossRevenuePkr, 48000);
    assert.equal(sf.eligibleGrossRevenuePkr, 40000);
    assert.equal(sf.discountExpenditurePkr, 4000);
    assert.equal(sf.discountedRevenuePkr, 44000);
    assert.equal(sf.foodCostPkr, 18000);
    assert.equal(sf.contributionProfitPkr, 26000);

    // Valid category
    const cat = comparePair(fixture, {
      campaignId: "S-CAT",
      name: "Category Drinks",
      assumptions: {
        ...baseAssumptions,
        discountScope: {
          type: "category",
          categories: ["Drinks"],
          basketItems: [
            { item_id: "M-BBQ", quantity: 1 },
            { item_id: "M-DRINK", quantity: 1 },
          ],
        },
      },
    });
    // Eligible = 400 * 10 = 4000; discount = 400
    assert.equal(cat.simulations[0].projectedFinancials.eligibleGrossRevenuePkr, 4000);
    assert.equal(cat.simulations[0].projectedFinancials.discountExpenditurePkr, 400);

    const expectScopeError = (scope, pattern) => {
      assert.throws(
        () =>
          comparePair(fixture, {
            campaignId: "BAD",
            name: "Bad",
            assumptions: { ...baseAssumptions, discountScope: scope },
          }),
        pattern
      );
    };

    expectScopeError({ type: "full_basket", basketItems: [{ item_id: "M-NOPE", quantity: 1 }] }, /Unknown menu item_id/);
    expectScopeError({ type: "selected_items", itemIds: ["M-DRINK"], basketItems: [{ item_id: "M-BBQ", quantity: 1 }] }, /not present in basketItems/);
    expectScopeError({ type: "category", categories: ["GhostCat"], basketItems: [{ item_id: "M-BBQ", quantity: 1 }] }, /Unknown menu category/);
    expectScopeError({ type: "category", categories: ["Drinks"], basketItems: [{ item_id: "M-BBQ", quantity: 1 }] }, /not represented in basketItems/);
    expectScopeError({ type: "selected_items", itemIds: ["M-BBQ", "M-BBQ"], basketItems: [{ item_id: "M-BBQ", quantity: 1 }] }, /Duplicate item_id/);
    expectScopeError({ type: "full_basket", basketItems: [{ item_id: "M-BBQ", quantity: 1 }, { item_id: "M-BBQ", quantity: 2 }] }, /Duplicate item_id/);
    expectScopeError({ type: "full_basket", itemIds: ["M-BBQ"], basketItems: [{ item_id: "M-BBQ", quantity: 1 }] }, /must not be provided/);
  });

  it("C & D. enforces unrounded budget boundary and targetSegment count reconciliation", () => {
    const fixture = makeFixture();

    // Unrounded budget check: M-ROUND selling_price_pkr = 333.33, 1 redemption, 10% discount = 33.333 PKR
    // If monthly_budget_pkr is 33.33, rounded display (33.33) would look valid,
    // but unrounded expenditure (33.333) exceeds 33.33 and MUST fail!
    const roundFail = validateCampaign(fixture, {
      campaignId: "BUDGET-ROUND",
      assumptions: {
        ...baseAssumptions,
        eligibleCustomerCount: 1,
        expectedRedemptionRate: 1,
        discountPct: 10,
        discountScope: {
          type: "full_basket",
          basketItems: [{ item_id: "M-ROUND", quantity: 1 }],
        },
      },
      campaignRules: {
        ...fixture.campaignRules,
        monthly_budget_pkr: 33.33,
      },
    });
    assert.equal(roundFail.valid, false);
    assert.ok(roundFail.violations.some((v) => v.code === "BUDGET_EXCEEDED"));

    // Non-finite discountPct rejected
    const nanFail = validateCampaign(fixture, {
      campaignId: "NAN-DISC",
      assumptions: { ...baseAssumptions, discountPct: Number.NaN },
      campaignRules: fixture.campaignRules,
    });
    assert.equal(nanFail.valid, false);
    assert.ok(nanFail.violations.some((v) => v.code === "INVALID_ASSUMPTION"));

    // Target segment count mismatch rejected in compareCampaigns and validateCampaign
    assert.throws(
      () =>
        comparePair(fixture, {
          campaignId: "SEG-BAD",
          name: "Mismatch",
          targetSegment: "recently_inactive_high_ticket", // fixture has 1, not 20
          assumptions: baseAssumptions,
        }),
      /does not match actual/
    );

    const segFail = validateCampaign(fixture, {
      campaignId: "SEG-BAD-VAL",
      targetSegment: "recently_inactive_high_ticket",
      assumptions: baseAssumptions,
      campaignRules: fixture.campaignRules,
    });
    assert.equal(segFail.valid, false);
    assert.ok(segFail.violations.some((v) => v.code === "SEGMENT_COUNT_MISMATCH"));

    // Valid target segment count passes
    const segOk = validateCampaign(fixture, {
      campaignId: "SEG-OK",
      targetSegment: "recently_inactive_high_ticket",
      assumptions: { ...baseAssumptions, eligibleCustomerCount: 1, expectedRedemptionRate: 1 },
      campaignRules: fixture.campaignRules,
    });
    assert.equal(segOk.valid, true);
    assert.equal(segOk.eligibleCustomerCountSource, "verified_segment");
    assert.equal(segOk.recalculatedFinancials.derivedRedemptionCount, 1);
    assert.equal(segOk.remainingBudgetAfterPkr, 9600); // 10000 - (4000 * 0.10) = 9600
  });

  it("E. enforces valid channels, safe integer customer counts, simulationPeriod weekdays, and eligibleCustomerCountSource", () => {
    const fixture = makeFixture();

    // 1. Invalid channels rejected by both compareCampaigns and validateCampaign
    for (const badChannel of ["whatsapp", "", null]) {
      assert.throws(
        () =>
          comparePair(fixture, {
            campaignId: "BAD-CH",
            name: "Bad channel",
            assumptions: { ...baseAssumptions, channel: badChannel },
          }),
        /Invalid channel/
      );
      const val = validateCampaign(fixture, {
        campaignId: "BAD-CH-VAL",
        assumptions: { ...baseAssumptions, channel: badChannel },
        campaignRules: fixture.campaignRules,
      });
      assert.equal(val.valid, false);
      assert.ok(val.violations.some((v) => v.code === "INVALID_ASSUMPTION"));
    }

    // 2. Safe integer eligibleCustomerCount checks
    for (const badCount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const val = validateCampaign(fixture, {
        campaignId: "BAD-CNT",
        assumptions: { ...baseAssumptions, eligibleCustomerCount: badCount },
        campaignRules: fixture.campaignRules,
      });
      assert.equal(val.valid, false);
      assert.ok(val.violations.some((v) => v.message.includes("safe integer")));
    }

    // 3. simulationPeriod weekday reconciliation
    // 2026-12-25 (Fri) to 2026-12-27 (Sun) contains Fri, Sat, Sun
    const okPeriod = validateCampaign(fixture, {
      campaignId: "PERIOD-OK",
      assumptions: {
        ...baseAssumptions,
        scheduledDays: ["Saturday", "Sunday"],
        simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-27" },
      },
      campaignRules: fixture.campaignRules,
    });
    assert.equal(okPeriod.valid, true);

    // 2026-12-21 (Mon) to 2026-12-24 (Thu) contains NO Saturday
    const noSat = validateCampaign(fixture, {
      campaignId: "PERIOD-NO-SAT",
      assumptions: {
        ...baseAssumptions,
        scheduledDays: ["Saturday"],
        simulationPeriod: { startDate: "2026-12-21", endDate: "2026-12-24" },
      },
      campaignRules: fixture.campaignRules,
    });
    assert.equal(noSat.valid, false);
    assert.ok(noSat.violations.some((v) => v.message.includes("do not occur within simulationPeriod")));

    // Schedule including excluded weekday (Friday) fails
    const exclFail = validateCampaign(fixture, {
      campaignId: "PERIOD-EXCL",
      assumptions: {
        ...baseAssumptions,
        scheduledDays: ["Friday", "Saturday"],
        simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-27" },
      },
      campaignRules: fixture.campaignRules,
    });
    assert.equal(exclFail.valid, false);
    assert.ok(exclFail.violations.some((v) => v.code === "EXCLUDED_DAY_CONFLICT"));

    // 4. eligibleCustomerCountSource accuracy
    const noSeg = validateCampaign(fixture, {
      campaignId: "SRC-NONE",
      assumptions: baseAssumptions,
      campaignRules: fixture.campaignRules,
    });
    assert.equal(noSeg.eligibleCustomerCountSource, "explicit_assumption");

    const mismatchSeg = validateCampaign(fixture, {
      campaignId: "SRC-MISMATCH",
      targetSegment: "recently_inactive_high_ticket",
      assumptions: baseAssumptions, // 20 != 1
      campaignRules: fixture.campaignRules,
    });
    assert.equal(mismatchSeg.valid, false);
    assert.equal(mismatchSeg.eligibleCustomerCountSource, "explicit_assumption");

    const unknownSeg = validateCampaign(fixture, {
      campaignId: "SRC-UNKNOWN",
      targetSegment: "nonexistent_segment",
      assumptions: baseAssumptions,
      campaignRules: fixture.campaignRules,
    });
    assert.equal(unknownSeg.valid, false);
    assert.equal(unknownSeg.eligibleCustomerCountSource, "explicit_assumption");
    assert.ok(unknownSeg.violations.some((v) => v.code === "SEGMENT_COUNT_MISMATCH"));
  });
});
