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
api.configureApiIdTokenProvider(async () => "test-firebase-id-token");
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

const comparisonFinancials = {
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

const comparisonAssumptions = {
  eligibleCustomerCount: 20,
  expectedRedemptionRate: 0.2,
  discountPct: 10,
  discountScope: { type: "full_basket", basketItems: [{ item_id: "ITEM-001", quantity: 1 }] },
  channel: "dine_in",
  scheduledDays: ["Friday"],
  referenceDate: "2026-12-20",
  simulationPeriod: { startDate: "2026-12-25", endDate: "2026-12-31" },
};

const simulation = (campaignId, name) => ({
  campaignId,
  name,
  targetSegment: "frequent",
  eligibleCustomerCountSource: "verified_segment",
  assumptions: comparisonAssumptions,
  pricingReference: {
    referenceDate: comparisonAssumptions.referenceDate,
    menuItemsUsed: [{ itemId: "ITEM-001", sellingPricePkr: 1000, foodCostPkr: 400 }],
  },
  projectedFinancials: comparisonFinancials,
  evidence: { itemIds: ["ITEM-001"], dateRanges: [comparisonAssumptions.simulationPeriod] },
});

const comparisonOutput = (prefix) => ({
  simulations: [simulation(`${prefix}-a`, `${prefix} A`), simulation(`${prefix}-b`, `${prefix} B`)],
  evidence: { itemIds: ["ITEM-001"] },
});

async function postQueryResponse(responseBody) {
  const priorFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(responseBody), { status: 200 });
  try {
    return await api.postAgentQuery({ message: "Compare campaigns" });
  } finally {
    globalThis.fetch = priorFetch;
  }
}

function queryResponse(extra = {}) {
  return {
    sessionId: "session-1",
    investigationId: "investigation-1",
    status: "active",
    responseSource: "gemini_analysis",
    toolCallsExecuted: 1,
    maxToolCalls: 8,
    answer: "Comparison complete.",
    evidence: {},
    traces: [],
    budgetScope,
    ...extra,
  };
}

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
    assert.equal(new Headers(captured.init.headers).get("Content-Type"), "application/json");
    assert.equal(new Headers(captured.init.headers).get("Authorization"), "Bearer test-firebase-id-token");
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

test("query API preserves all candidates and multiple complete comparison outputs", async () => {
  const first = comparisonOutput("campaign-one");
  const second = comparisonOutput("campaign-two");
  const response = await postQueryResponse(queryResponse({ campaignComparisons: [first, second] }));
  assert.deepEqual(response.campaignComparisons, [first, second]);
  assert.equal(response.campaignComparisons[0].simulations.length, 2);
  assert.deepEqual(response.campaignComparisons[0].simulations[0].assumptions, comparisonAssumptions);
  assert.deepEqual(response.campaignComparisons[0].simulations[0].pricingReference.menuItemsUsed[0], {
    itemId: "ITEM-001",
    sellingPricePkr: 1000,
    foodCostPkr: 400,
  });
  assert.deepEqual(response.campaignComparisons[0].simulations[0].projectedFinancials, comparisonFinancials);
  assert.deepEqual(response.campaignComparisons[0].simulations[0].evidence.itemIds, ["ITEM-001"]);
});

test("query API rejects malformed comparison financials, source, identifiers, assumptions, and evidence", async () => {
  const valid = comparisonOutput("valid");
  const invalidBodies = [
    (() => { const item = structuredClone(valid); item.simulations[0].projectedFinancials.contributionProfitPkr = null; return item; })(),
    (() => { const item = structuredClone(valid); item.simulations[0].eligibleCustomerCountSource = "guessed"; return item; })(),
    (() => { const item = structuredClone(valid); delete item.simulations[0].campaignId; return item; })(),
    (() => { const item = structuredClone(valid); item.simulations[0].assumptions.expectedRedemptionRate = 2; return item; })(),
    (() => { const item = structuredClone(valid); item.simulations[0].evidence.itemIds = "ITEM-001"; return item; })(),
    (() => { const item = structuredClone(valid); item.simulations = [item.simulations[0]]; return item; })(),
  ];
  for (const malformed of invalidBodies) {
    await assert.rejects(
      postQueryResponse(queryResponse({ campaignComparisons: [malformed] })),
      (error) => error.code === "INVALID_RESPONSE" && error.status === 502
    );
  }
  await assert.rejects(
    postQueryResponse(queryResponse({ campaignComparisons: {} })),
    (error) => error.code === "INVALID_RESPONSE"
  );
});

test("legacy query responses default comparison results to empty and keep proposal parsing intact", async () => {
  const backendProposal = proposal("proposal-query", "PENDING_APPROVAL");
  const response = await postQueryResponse(queryResponse({ proposal: backendProposal }));
  assert.deepEqual(response.campaignComparisons, []);
  assert.deepEqual(response.proposal, backendProposal);
});

function persistedWorkspace(messages, investigations = undefined, sessionId = "session-1") {
  const items = investigations ?? [{
    localId: "investigation-local-1",
    investigationId: "investigation-1",
    title: "Comparison review",
    status: "active",
    toolCallsExecuted: 1,
    maxToolCalls: 8,
    messages,
    traces: [],
    evidence: {},
  }];
  return {
    sessionId,
    campaignRulesSnapshot: null,
    budgetScope,
    activeLocalId: items[0].localId,
    investigations: items,
  };
}

function assistantMessage(id, comparisons, extra = {}) {
  return {
    id,
    role: "assistant",
    text: "Structured comparison returned.",
    timestamp: "12:00:00",
    ...(comparisons !== undefined ? { campaignComparisons: comparisons } : {}),
    ...extra,
  };
}

function memoryStorage(initial = null) {
  let value = initial === null ? null : JSON.stringify(initial);
  return {
    getItem: () => value,
    setItem: (_key, next) => { value = next; },
  };
}

test("workspace normalization preserves complete comparison outputs on assistant messages", () => {
  const first = comparisonOutput("persisted-one");
  const second = comparisonOutput("persisted-two");
  const workspace = workspaceUtil.loadWorkspace(memoryStorage(persistedWorkspace([
    assistantMessage("assistant-1", [first, second]),
  ])));
  const comparisons = workspace.investigations[0].messages[0].campaignComparisons;
  assert.equal(comparisons.length, 2);
  assert.deepEqual(comparisons, [first, second]);
  assert.equal(comparisons[0].simulations.length, 2);
  assert.deepEqual(comparisons[0].simulations[0].projectedFinancials, comparisonFinancials);
  assert.deepEqual(comparisons[0].simulations[0].pricingReference, first.simulations[0].pricingReference);
  assert.deepEqual(comparisons[0].simulations[0].evidence, first.simulations[0].evidence);
  assert.deepEqual(comparisons[0].evidence, first.evidence);
});

test("workspace safely discards malformed comparison snapshots and accepts legacy messages", () => {
  const malformed = structuredClone(comparisonOutput("bad"));
  malformed.simulations[0].projectedFinancials.contributionProfitPkr = NaN;
  const legacy = { id: "assistant-legacy", role: "assistant", text: "Earlier result", timestamp: "" };
  const user = {
    id: "user-with-invalid-field", role: "user", text: "Compare", timestamp: "",
    campaignComparisons: [comparisonOutput("not-assistant")],
  };
  const workspace = workspaceUtil.loadWorkspace(memoryStorage(persistedWorkspace([
    assistantMessage("assistant-bad", [malformed]), legacy, user,
  ])));
  const [badMessage, legacyMessage, userMessage] = workspace.investigations[0].messages;
  assert.equal(Object.hasOwn(badMessage, "campaignComparisons"), false);
  assert.equal(Object.hasOwn(legacyMessage, "campaignComparisons"), false);
  assert.equal(Object.hasOwn(userMessage, "campaignComparisons"), false);
  assert.equal(userMessage.role, "user");
});

test("separate assistant snapshots survive storage round-trip without merging", () => {
  const first = comparisonOutput("turn-one");
  const second = comparisonOutput("turn-two");
  const storage = memoryStorage();
  const source = persistedWorkspace([]);
  const firstResponse = queryResponse({ campaignComparisons: [first] });
  const afterFirst = workspaceUtil.applyQueryResponseToWorkspace(
    source, "investigation-local-1", firstResponse, assistantMessage("assistant-one", [first])
  );
  const afterSecond = workspaceUtil.applyQueryResponseToWorkspace(
    afterFirst, "investigation-local-1", queryResponse({ campaignComparisons: [second] }),
    assistantMessage("assistant-two", [second])
  );
  assert.equal(workspaceUtil.saveWorkspace(afterSecond, storage), true);
  const restored = workspaceUtil.loadWorkspace(storage);
  assert.deepEqual(
    restored.investigations[0].messages.map((message) => message.campaignComparisons),
    [[first], [second]]
  );
});

test("fresh session and same-session investigation keep comparison results isolated", () => {
  const oldComparison = comparisonOutput("old-investigation");
  const newComparison = comparisonOutput("new-investigation");
  const fresh = workspaceUtil.createEmptyWorkspace();
  const freshApplied = workspaceUtil.applyQueryResponseToWorkspace(
    fresh,
    fresh.activeLocalId,
    queryResponse({ campaignComparisons: [newComparison] }),
    assistantMessage("fresh-assistant", [newComparison])
  );
  assert.equal(freshApplied.sessionId, "session-1");
  assert.deepEqual(freshApplied.investigations[0].messages[0].campaignComparisons, [newComparison]);
  assert.equal(freshApplied.investigations[0].messages.some((message) =>
    message.campaignComparisons?.some((output) => output.simulations[0].campaignId.startsWith("old-"))), false);

  const oldInvestigation = {
    localId: "investigation-old", investigationId: "investigation-old-id", title: "Old",
    status: "active", toolCallsExecuted: 1, maxToolCalls: 8,
    messages: [assistantMessage("old-assistant", [oldComparison])], traces: [], evidence: {},
  };
  const newDraft = {
    localId: "investigation-new", investigationId: null, title: "New investigation",
    status: "draft", toolCallsExecuted: 0, maxToolCalls: null,
    messages: [], traces: [], evidence: {},
  };
  const sameSession = persistedWorkspace([], [oldInvestigation, newDraft]);
  sameSession.activeLocalId = newDraft.localId;
  const applied = workspaceUtil.applyQueryResponseToWorkspace(
    sameSession,
    newDraft.localId,
    queryResponse({ campaignComparisons: [newComparison] }),
    assistantMessage("new-assistant", [newComparison])
  );
  assert.deepEqual(applied.investigations[0].messages[0].campaignComparisons, [oldComparison]);
  assert.deepEqual(applied.investigations[1].messages[0].campaignComparisons, [newComparison]);
});

test("comparison persistence does not alter proposal reconciliation", () => {
  const approved = proposal("already-approved", "APPROVED");
  const rejected = proposal("already-rejected", "REJECTED");
  const pending = proposal("old-pending", "PENDING_APPROVAL");
  const incoming = proposal("proposal-incoming", "PENDING_APPROVAL");
  const existingMessages = [
    assistantMessage("approved-message", undefined, { proposal: approved }),
    assistantMessage("rejected-message", undefined, { proposal: rejected }),
    assistantMessage("pending-message", undefined, { proposal: pending }),
  ];
  const workspace = persistedWorkspace(existingMessages);
  const comparison = comparisonOutput("with-proposal");
  const result = workspaceUtil.applyQueryResponseToWorkspace(
    workspace,
    "investigation-local-1",
    queryResponse({ proposal: incoming, campaignComparisons: [comparison] }),
    assistantMessage("incoming-message", [comparison])
  );
  const stored = result.investigations[0].messages;
  assert.deepEqual(stored[0].proposal, approved);
  assert.deepEqual(stored[1].proposal, rejected);
  assert.equal(stored[2].proposal.status, "INVALIDATED");
  assert.equal(stored[2].proposal.supersededByProposalId, incoming.proposalId);
  assert.deepEqual(stored[3].proposal, incoming);
  assert.deepEqual(stored[3].campaignComparisons, [comparison]);
});
