import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatToolResultForModel } from "../backend/dist/agent/toolResultFormatter.js";

describe("Phase 2C Stage 1 — toolResultFormatter", () => {
  it("compacts analyzeMenuPerformance with >50 orderIds explicitly and preserves all financials", () => {
    const orderIds = Array.from({ length: 120 }, (_, i) => `ORD-${1000 + i}`);
    const input = {
      items: [
        {
          itemId: "ITEM-001",
          name: "Chicken Karahi",
          category: "Karahi",
          isAvailable: true,
          unitsSold: 10,
          grossRevenuePkr: 24000,
          foodCostPkr: 10500,
          contributionProfitPkr: 13500,
          contributionMarginPct: 56.25,
          zeroDenominatorFlagged: false,
        },
      ],
      categories: [
        {
          category: "Karahi",
          unitsSold: 10,
          grossRevenuePkr: 24000,
          foodCostPkr: 10500,
          contributionProfitPkr: 13500,
          contributionMarginPct: 56.25,
          zeroDenominatorFlagged: false,
        },
      ],
      totalGrossRevenuePkr: 24000,
      totalFoodCostPkr: 10500,
      totalContributionProfitPkr: 13500,
      totalContributionMarginPct: 56.25,
      evidence: {
        itemIds: ["ITEM-001"],
        orderIds,
      },
    };

    const formatted = formatToolResultForModel("analyzeMenuPerformance", input);
    const out = formatted.output;

    assert.equal(out.truncatedForModelContext, true);
    assert.equal(out.totalGrossRevenuePkr, 24000);
    assert.equal(out.totalFoodCostPkr, 10500);
    assert.equal(out.totalContributionProfitPkr, 13500);
    assert.equal(out.totalContributionMarginPct, 56.25);
    assert.equal(out.evidenceSummary.totalOrderIdsCount, 120);
    assert.equal(out.evidenceSummary.orderIdsPreview.length, 25);
    assert.equal(out.evidenceSummary.omittedOrderIdsCount, 95);
    assert.equal(out.evidenceSummary.totalItemIdsCount, 1);
    assert.equal(out.evidenceSummary.omittedItemIdsCount, 0);

    // Original object untouched
    assert.equal(input.evidence.orderIds.length, 120);
  });

  it("preserves validateCampaign violations and does not flag truncation when nothing is omitted", () => {
    const input = {
      campaignId: "CAMP-1",
      valid: false,
      violations: [{ code: "BUDGET_EXCEEDED", message: "Over budget by 500 PKR" }],
      checks: [{ name: "monthly_budget_pkr", passed: false, actualValue: 150500, limitValue: 150000, message: "Exceeded" }],
      recalculatedFinancials: {
        derivedRedemptionCount: 10,
        grossRevenuePkr: 40000,
        discountExpenditurePkr: 4000,
        discountedRevenuePkr: 36000,
        foodCostPkr: 16000,
        contributionProfitPkr: 20000,
        contributionMarginPct: 55.56,
        zeroDenominatorFlagged: false,
      },
    };

    const formatted = formatToolResultForModel("validateCampaign", input);
    assert.equal(formatted.output.valid, false);
    assert.equal(formatted.output.violations[0].code, "BUDGET_EXCEEDED");
    assert.equal(formatted.output.recalculatedFinancials.contributionProfitPkr, 20000);
    assert.equal(formatted.output.truncatedForModelContext, undefined);
  });

  it("bounds long preview strings and sets truncatedForModelContext", () => {
    const longId = "ORD-" + "A".repeat(600);
    const input = {
      dayType: "weekend",
      channelFilter: "all",
      baseline: { completedRevenuePkr: 100 },
      current: { completedRevenuePkr: 80 },
      deltaRevenuePkr: -20,
      deltaRevenuePct: -20,
      percentageDenominatorZeroFlagged: false,
      byChannel: [],
      evidence: { orderIds: [longId], dateRanges: [] },
    };

    const formatted = formatToolResultForModel("analyzeSales", input);
    assert.equal(formatted.output.truncatedForModelContext, true);
    assert.ok(formatted.output.evidenceSummary.orderIdsPreview[0].includes("[TRUNCATED]"));
    assert.ok(longId.length === 604);
  });

  it("preserves legitimate domain keys (environment, inventory) while redacting credential keys", () => {
    const input = {
      environment: "dine_in_family",
      inventory: { chicken_karahi: 12 },
      GEMINI_API_KEY: "super-secret",
      authToken: "tok_123",
      password: "pw",
      clientSecret: "sec",
    };

    const formatted = formatToolResultForModel("customTool", input);
    assert.equal(formatted.output.environment, "dine_in_family");
    assert.deepEqual(formatted.output.inventory, { chicken_karahi: 12 });
    assert.equal(formatted.output.GEMINI_API_KEY, "[REDACTED]");
    assert.equal(formatted.output.authToken, "[REDACTED]");
    assert.equal(formatted.output.password, "[REDACTED]");
    assert.equal(formatted.output.clientSecret, "[REDACTED]");
    assert.equal(input.GEMINI_API_KEY, "super-secret");
  });
});
