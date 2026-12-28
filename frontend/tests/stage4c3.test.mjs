import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const root = new URL("../src/", import.meta.url).pathname;

async function loadComponent() {
  const result = await build({
    entryPoints: [`${root}components/CampaignComparison.tsx`],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const encoded = Buffer.from(result.outputFiles[0].text).toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

const { CampaignComparison } = await loadComponent();

function textContent(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join(" ");
  if (typeof node.type === "function") return textContent(node.type(node.props));
  return node.props ? textContent(node.props.children) : "";
}

function visibleText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(visibleText).join(" ");
  if (typeof node.type === "function") return visibleText(node.type(node.props));
  if (node.type === "details" && !node.props.open) {
    const children = Array.isArray(node.props.children) ? node.props.children : [node.props.children];
    return children.filter((child) => child?.type === "summary").map(visibleText).join(" ");
  }
  return node.props ? visibleText(node.props.children) : "";
}

function classCount(node, className) {
  if (node === null || node === undefined || typeof node !== "object") return 0;
  if (Array.isArray(node)) return node.reduce((count, item) => count + classCount(item, className), 0);
  if (typeof node.type === "function") return classCount(node.type(node.props), className);
  return (node.props?.className === className ? 1 : 0) + classCount(node.props?.children, className);
}

const financials = {
  derivedRedemptionCount: 4,
  grossRevenuePkr: 10000,
  eligibleGrossRevenuePkr: 5000,
  discountExpenditurePkr: 500,
  discountedRevenuePkr: 4500,
  foodCostPkr: 2000,
  contributionProfitPkr: 2500,
  contributionMarginPct: 55.56,
  zeroDenominatorFlagged: false,
};

const baseAssumptions = {
  eligibleCustomerCount: 20,
  expectedRedemptionRate: 0.2,
  discountPct: 10,
  discountScope: { type: "full_basket", basketItems: [{ item_id: "ITEM-001", quantity: 1 }] },
  channel: "dine_in",
  scheduledDays: ["Friday"],
  referenceDate: "2026-12-20",
  simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-31" },
};

function candidate(id, name, overrides = {}) {
  return {
    campaignId: id,
    name,
    targetSegment: "frequent",
    eligibleCustomerCountSource: "verified_segment",
    assumptions: baseAssumptions,
    pricingReference: {
      referenceDate: "2026-12-20",
      menuItemsUsed: [{ itemId: "ITEM-001", sellingPricePkr: 1000, foodCostPkr: 400 }],
    },
    projectedFinancials: financials,
    evidence: { itemIds: ["ITEM-001"], dateRanges: [baseAssumptions.simulationPeriod] },
    ...overrides,
  };
}

const comparisons = [
  {
    simulations: [
      candidate("campaign-a", "Friday family basket offer"),
      candidate("campaign-b", "Long campaign name that should wrap cleanly on smaller screens", {
        targetSegment: undefined,
        eligibleCustomerCountSource: "explicit_assumption",
        assumptions: {
          ...baseAssumptions,
          simulationPeriod: undefined,
          discountScope: {
            type: "selected_items",
            itemIds: ["ITEM-001", "ITEM-002"],
            basketItems: [{ item_id: "ITEM-001", quantity: 1 }],
          },
        },
        projectedFinancials: { ...financials, zeroDenominatorFlagged: true },
        evidence: { orderIds: ["ORDER-001"], customerIds: ["CUST-001"] },
      }),
    ],
    evidence: { itemIds: ["ITEM-001"] },
  },
  {
    simulations: [candidate("campaign-c", "Category-based campaign", {
      assumptions: {
        ...baseAssumptions,
        discountScope: { type: "category", categories: ["Family Meals"], basketItems: [] },
      },
    })],
    evidence: { dateRanges: [{ startDate: "2026-12-20", endDate: "2026-12-31" }] },
  },
];

test("renders every comparison and candidate with source labels and scenario distinctions", () => {
  const tree = CampaignComparison({ comparisons });
  const renderedText = textContent(tree);
  assert.equal(classCount(tree, "campaign-comparison-output"), 2);
  assert.equal(classCount(tree, "campaign-comparison-candidate"), 3);
  assert.match(renderedText, /Verified segment count/);
  assert.match(renderedText, /Merchant-supplied assumption/);
  assert.match(renderedText, /Campaign assumptions/);
  assert.match(renderedText, /Projected financials/);
  assert.match(renderedText, /Expected redemption rate/);
  assert.match(renderedText, /Expected redemption count/);
  assert.match(renderedText, /Simulation period/);
  assert.match(renderedText, /Selected items: ITEM-001, ITEM-002/);
  assert.match(renderedText, /Categories: Family Meals/);
  assert.match(renderedText, /zero denominator flagged/);
  assert.match(renderedText, /ITEM-001/);
  assert.match(renderedText, /ORDER-001/);
  const onScreenText = visibleText(tree);
  assert.match(onScreenText, /Customer references\s*\(\s*1\s*\)/);
  assert.match(onScreenText, /Show customer IDs/);
  assert.doesNotMatch(onScreenText, /CUST-001/);
  assert.match(renderedText, /CUST-001/);
  for (const label of [
    "Gross revenue", "Eligible gross revenue", "Discount expenditure", "Discounted revenue",
    "Food cost", "Contribution profit", "Contribution margin", "Zero denominator flagged",
  ]) assert.match(renderedText, new RegExp(label));
});

test("renders no comparison section for an empty result array", () => {
  assert.equal(CampaignComparison({ comparisons: [] }), null);
});

test("conversation attaches comparisons beneath assistant text and leaves evidence/proposal rendering intact", async () => {
  const source = await readFile(new URL("../src/components/investigation/ConversationPanel.tsx", import.meta.url), "utf8");
  const comparisonIndex = source.indexOf("<CampaignComparison comparisons={msg.campaignComparisons} />");
  const evidenceIndex = source.indexOf("<EvidenceDisplay");
  assert.ok(comparisonIndex > source.indexOf("<MessageText"));
  assert.ok(comparisonIndex < evidenceIndex);
  assert.match(source, /msg\.role === "assistant" && msg\.campaignComparisons/);
  assert.match(source, /proposal=\{msg\.proposal\}/);
});
