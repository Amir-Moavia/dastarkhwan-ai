import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const root = new URL("../src/", import.meta.url).pathname;

async function loadBundle(entry) {
  const result = await build({
    entryPoints: [`${root}${entry}`],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  const encoded = Buffer.from(result.outputFiles[0].text).toString("base64");
  return import(`data:text/javascript;base64,${encoded}`);
}

const contract = await loadBundle("utils/campaignContract.ts");
const api = await loadBundle("services/api.ts");
const workspaceUtil = await loadBundle("utils/investigationWorkspace.ts");

const rules = {
  monthly_budget_pkr: 12500.5,
  max_discount_pct: 20,
  min_profit_margin_pct: 10,
  allowed_campaign_channels: ["dine_in", "delivery"],
  excluded_days: [],
};

const budgetScope = {
  scope: "session_in_memory_only",
  sessionApprovedDiscountSpendPkr: 900,
  monthlyBudgetLimitPkr: 12500.5,
  note: "Session spend only",
};

const proposal = (proposalId, status) => ({
  proposalId,
  campaignId: `campaign-${proposalId}`,
  investigationId: "investigation-1",
  status,
  executed: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...(status === "INVALIDATED"
    ? {
        decidedAt: "2026-01-02T00:00:00.000Z",
        invalidationReason: "Campaign constraints updated; fresh validation and merchant approval required.",
      }
    : {}),
  assumptions: {
    eligibleCustomerCount: 12,
    expectedRedemptionRate: 0.25,
    discountPct: 10,
    discountScope: { type: "full_basket", basketItems: [{ item_id: "item-1", quantity: 1 }] },
    channel: "dine_in",
    scheduledDays: ["Monday"],
    referenceDate: "2026-01-01",
  },
  validation: {
    campaignId: `campaign-${proposalId}`,
    valid: true,
    eligibleCustomerCountSource: "verified_segment",
    checks: [{ name: "margin", passed: true, actualValue: 20, limitValue: 10, message: "passed" }],
    violations: [],
    recalculatedFinancials: {
      derivedRedemptionCount: 3,
      grossRevenuePkr: 1200,
      eligibleGrossRevenuePkr: 900,
      discountExpenditurePkr: 90,
      discountedRevenuePkr: 810,
      foodCostPkr: 300,
      contributionProfitPkr: 510,
      contributionMarginPct: 62.9,
      zeroDenominatorFlagged: false,
    },
    assumptionsUsed: {
      eligibleCustomerCount: 12,
      expectedRedemptionRate: 0.25,
      discountPct: 10,
      discountScope: { type: "full_basket", basketItems: [{ item_id: "item-1", quantity: 1 }] },
      channel: "dine_in",
      scheduledDays: ["Monday"],
      referenceDate: "2026-01-01",
    },
    remainingBudgetBeforePkr: 1000,
    remainingBudgetAfterPkr: 910,
    evidence: { orderIds: ["order-1"] },
  },
  rulesSnapshot: rules,
  sessionApprovedSpendAtCreationPkr: 900,
  ...(status === "INVALIDATED" ? { supersededByProposalId: "proposal-incoming" } : {}),
});

test("campaign-rule parser enforces backend numeric and enum contract", () => {
  assert.deepEqual(contract.parseCampaignRules(rules), rules);
  assert.equal(contract.parseCampaignRules({ ...rules, allowed_campaign_channels: ["online"] }), null);
  assert.equal(contract.parseCampaignRules({ ...rules, excluded_days: ["Funday"] }), null);
  for (const bad of [NaN, Infinity, -Infinity, "20"]) {
    assert.equal(contract.parseCampaignRules({ ...rules, max_discount_pct: bad }), null);
  }
  assert.equal(contract.parseCampaignRules({ ...rules, monthly_budget_pkr: 0 }), null);
  assert.equal(contract.parseCampaignRules({ ...rules, monthly_budget_pkr: -1 }), null);
  assert.equal(contract.parseCampaignRules({ ...rules, max_discount_pct: 0, min_profit_margin_pct: 100 })?.max_discount_pct, 0);
  assert.equal(contract.parseCampaignRules({ ...rules, max_discount_pct: 100, min_profit_margin_pct: 0 })?.max_discount_pct, 100);
  assert.equal(contract.parseCampaignRules({ ...rules, max_discount_pct: -0.01 }), null);
  assert.equal(contract.parseCampaignRules({ ...rules, min_profit_margin_pct: 100.01 }), null);
  assert.equal(contract.parseCampaignRules({ ...rules, allowed_campaign_channels: [] }), null);
  assert.deepEqual(contract.parseCampaignRules({ ...rules, excluded_days: [] })?.excluded_days, []);
});

test("constraints API sends the exact payload and accepts a valid response", async () => {
  const priorFetch = globalThis.fetch;
  let captured;
  const responseBody = { sessionId: "session-1", activeRules: rules, invalidatedProposals: [], budgetScope };
  globalThis.fetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify(responseBody), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    assert.deepEqual(await api.postAgentConstraints("session-1", rules), responseBody);
    assert.equal(captured.url, "/api/agent/constraints");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(captured.init.body), { sessionId: "session-1", campaignRules: rules });
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("constraints API rejects malformed and mismatched responses and retains backend errors", async () => {
  const priorFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ sessionId: "session-1", activeRules: { ...rules, excluded_days: ["Funday"] }, invalidatedProposals: [], budgetScope }), { status: 200 });
    await assert.rejects(api.postAgentConstraints("session-1", rules), (error) => error.code === "INVALID_RESPONSE" && error.status === 502);

    globalThis.fetch = async () => new Response(JSON.stringify({ sessionId: "session-other", activeRules: rules, invalidatedProposals: [], budgetScope }), { status: 200 });
    await assert.rejects(api.postAgentConstraints("session-1", rules), (error) => error.code === "INVALID_RESPONSE");

    globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: "INVALID_REQUEST", message: "channel selection is invalid" } }), { status: 400 });
    await assert.rejects(api.postAgentConstraints("session-1", rules), (error) => error.code === "INVALID_REQUEST" && error.status === 400 && error.message === "channel selection is invalid");
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test("constraint response atomically applies rules, budget, and every returned proposal copy", () => {
  const pendingCopy = proposal("proposal-1", "PENDING_APPROVAL");
  const approved = proposal("proposal-approved", "APPROVED");
  const rejected = proposal("proposal-rejected", "REJECTED");
  const invalidated = proposal("proposal-1", "INVALIDATED");
  const workspace = {
    sessionId: "session-1",
    campaignRulesSnapshot: null,
    budgetScope,
    activeLocalId: "inv-1",
    investigations: [{
      localId: "inv-1",
      investigationId: "investigation-1",
      title: "Test",
      status: "active",
      toolCallsExecuted: 1,
      maxToolCalls: 8,
      traces: [],
      evidence: {},
      proposal: pendingCopy,
      messages: [
        { id: "m1", role: "assistant", text: "pending", timestamp: "", proposal: pendingCopy },
        { id: "m2", role: "assistant", text: "approved", timestamp: "", proposal: approved },
        { id: "m3", role: "assistant", text: "rejected", timestamp: "", proposal: rejected },
      ],
    }],
  };
  const nextBudget = { ...budgetScope, monthlyBudgetLimitPkr: 5000 };
  const result = workspaceUtil.applyConstraintsResponseToWorkspace(workspace, {
    sessionId: "session-1",
    activeRules: { ...rules, monthly_budget_pkr: 5000 },
    budgetScope: nextBudget,
    invalidatedProposals: [invalidated],
  });
  assert.equal(result.campaignRulesSnapshot.sessionId, "session-1");
  assert.deepEqual(result.campaignRulesSnapshot.rules, { ...rules, monthly_budget_pkr: 5000 });
  assert.deepEqual(result.budgetScope, nextBudget);
  assert.deepEqual(result.investigations[0].proposal, invalidated);
  assert.deepEqual(result.investigations[0].messages[0].proposal, invalidated);
  assert.equal(result.investigations[0].messages[1].proposal, approved);
  assert.equal(result.investigations[0].messages[2].proposal, rejected);
  assert.equal(result.investigations[0].messages[0].proposal.decidedAt, invalidated.decidedAt);
  assert.equal(result.investigations[0].messages[0].proposal.invalidationReason, invalidated.invalidationReason);
  assert.equal(result.investigations[0].messages[0].proposal.supersededByProposalId, invalidated.supersededByProposalId);
  assert.equal(result.investigations[0].messages[0].proposal.validation.recalculatedFinancials.contributionProfitPkr, 510);
});

test("empty invalidations update rules and scope; late responses do not cross sessions", () => {
  const workspace = { sessionId: "session-1", campaignRulesSnapshot: null, budgetScope: null, investigations: [], activeLocalId: "draft" };
  const response = { sessionId: "session-1", activeRules: rules, invalidatedProposals: [], budgetScope };
  const applied = workspaceUtil.applyConstraintsResponseToWorkspace(workspace, response);
  assert.deepEqual(applied.campaignRulesSnapshot.rules, rules);
  assert.deepEqual(applied.budgetScope, budgetScope);
  assert.deepEqual(applied.investigations, []);
  const switched = { ...workspace, sessionId: "session-2" };
  assert.equal(workspaceUtil.applyConstraintsResponseToWorkspace(switched, response), switched);
});

test("fresh sessions clear rules while another investigation in the same session retains them", () => {
  const current = {
    sessionId: "session-1",
    campaignRulesSnapshot: { sessionId: "session-1", rules },
    budgetScope,
    investigations: [],
    activeLocalId: "inv-1",
  };
  const sameSession = workspaceUtil.clearRulesWhenSessionChanges(current, {
    ...current,
    activeLocalId: "inv-2",
    investigations: [{ localId: "inv-2" }],
  });
  assert.equal(sameSession.campaignRulesSnapshot, current.campaignRulesSnapshot);
  const freshSession = workspaceUtil.clearRulesWhenSessionChanges(current, {
    ...current,
    sessionId: null,
    campaignRulesSnapshot: current.campaignRulesSnapshot,
    activeLocalId: "draft-new",
    investigations: [{ localId: "draft-new" }],
  });
  assert.equal(freshSession.campaignRulesSnapshot, null);
});

test("workspace persistence discards malformed or session-mismatched rule snapshots", () => {
  const validWorkspace = {
    sessionId: "session-1",
    campaignRulesSnapshot: { sessionId: "session-1", rules },
    budgetScope,
    activeLocalId: "draft-1",
    investigations: [{ localId: "draft-1", investigationId: null, title: "New", status: "draft", toolCallsExecuted: 0, maxToolCalls: null, messages: [], traces: [], evidence: {} }],
  };
  const storage = (value) => ({ getItem: () => JSON.stringify(value) });
  assert.deepEqual(workspaceUtil.loadWorkspace(storage(validWorkspace)).campaignRulesSnapshot.rules, rules);
  const mismatched = workspaceUtil.loadWorkspace(storage({ ...validWorkspace, campaignRulesSnapshot: { sessionId: "other", rules } }));
  assert.equal(mismatched.campaignRulesSnapshot, null);
  const malformed = workspaceUtil.loadWorkspace(storage({ ...validWorkspace, campaignRulesSnapshot: { sessionId: "session-1", rules: { ...rules, allowed_campaign_channels: ["bad"] } } }));
  assert.equal(malformed.campaignRulesSnapshot, null);
});
