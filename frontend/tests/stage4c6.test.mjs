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
const workspace = await loadBundle("utils/investigationWorkspace.ts");
const { SalesAnalysis } = await loadBundle("components/SalesAnalysis.tsx");

const analysis = {
  dayType: "weekend",
  channelFilter: "all",
  baseline: {
    dateRange: { startDate: "2026-10-31", endDate: "2026-11-27" },
    completedRevenuePkr: 336300,
    completedOrderCount: 100,
    cancelledOrderCount: 4,
    cancelledPotentialValuePkr: 8000,
    averageOrderValuePkr: 3363,
    zeroDenominatorFlagged: false,
  },
  current: {
    dateRange: { startDate: "2026-11-28", endDate: "2026-12-25" },
    completedRevenuePkr: 269040,
    completedOrderCount: 80,
    cancelledOrderCount: 3,
    cancelledPotentialValuePkr: 6000,
    averageOrderValuePkr: 3363,
    zeroDenominatorFlagged: false,
  },
  deltaRevenuePkr: -67260,
  deltaRevenuePct: -20,
  percentageDenominatorZeroFlagged: false,
  byChannel: [{
    channel: "dine_in",
    baselineCompletedRevenuePkr: 220000,
    currentCompletedRevenuePkr: 176000,
    deltaRevenuePkr: -44000,
    baselineCompletedOrders: 60,
    currentCompletedOrders: 48,
    baselineCancelledOrders: 2,
    currentCancelledOrders: 1,
  }],
  evidence: {
    orderIds: ["ORDER-001", "ORDER-002"],
    dateRanges: [
      { startDate: "2026-10-31", endDate: "2026-11-27" },
      { startDate: "2026-11-28", endDate: "2026-12-25" },
    ],
  },
};

function queryResponse(extra = {}) {
  return {
    sessionId: "session-sales",
    investigationId: "investigation-sales",
    status: "active",
    responseSource: "gemini_analysis",
    toolCallsExecuted: 1,
    maxToolCalls: 8,
    answer: "Gemini prose may include a different date; use the structured figures below.",
    evidence: {},
    traces: [],
    campaignComparisons: [],
    budgetScope: {
      scope: "session_in_memory_only",
      sessionApprovedDiscountSpendPkr: 0,
      monthlyBudgetLimitPkr: 100000,
      note: "Session scope",
    },
    ...extra,
  };
}

async function postResponse(body) {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200 });
  try {
    return await api.postAgentQuery({ message: "Analyze sales" });
  } finally {
    globalThis.fetch = previousFetch;
  }
}

function textContent(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join(" ");
  if (typeof node.type === "function") return textContent(node.type(node.props));
  return node.props ? textContent(node.props.children) : "";
}

test("sales analysis parser preserves complete backend output and rejects malformed metrics", () => {
  assert.deepEqual(contract.parseAnalyzeSalesOutput(analysis), analysis);
  assert.equal(
    contract.parseAnalyzeSalesOutput({
      ...analysis,
      current: { ...analysis.current, completedRevenuePkr: Number.NaN },
    }),
    null
  );
  assert.equal(
    contract.parseAnalyzeSalesOutput({ ...analysis, byChannel: [{ ...analysis.byChannel[0], channel: "" }] }),
    null
  );
  assert.equal(
    contract.parseAnalyzeSalesOutput({
      ...analysis,
      baseline: { ...analysis.baseline, dateRange: { startDate: "2026-02-30", endDate: "2026-03-01" } },
    }),
    null
  );
  assert.equal(
    contract.parseAnalyzeSalesOutput({
      ...analysis,
      evidence: { ...analysis.evidence, customerIds: ["CUST-PRIVATE"] },
    }),
    null
  );
});

test("API accepts complete results, preserves multiple analyses, and normalizes legacy responses", async () => {
  const second = { ...analysis, deltaRevenuePkr: 50 };
  const response = await postResponse(queryResponse({ salesAnalyses: [analysis, second] }));
  assert.deepEqual(response.salesAnalyses, [analysis, second]);

  const legacy = await postResponse(queryResponse());
  assert.deepEqual(legacy.salesAnalyses, []);

  await assert.rejects(
    postResponse(queryResponse({ salesAnalyses: [{ ...analysis, deltaRevenuePkr: "bad" }] })),
    (error) => error instanceof api.ApiError && error.code === "INVALID_RESPONSE"
  );
});

test("each assistant message keeps its own structured analysis through workspace reload", () => {
  let state = workspace.createEmptyWorkspace();
  const firstInvestigation = state.investigations[0];
  const firstMessage = {
    id: "assistant-one",
    role: "assistant",
    text: "First interpretation.",
    timestamp: "now",
    salesAnalyses: [analysis],
  };
  state = workspace.applyQueryResponseToWorkspace(
    state,
    firstInvestigation.localId,
    queryResponse({ salesAnalyses: [analysis] }),
    firstMessage
  );

  const secondAnalysis = { ...analysis, deltaRevenuePkr: 100 };
  const secondMessage = {
    id: "assistant-two",
    role: "assistant",
    text: "Second interpretation.",
    timestamp: "later",
    salesAnalyses: [secondAnalysis],
  };
  state = workspace.applyQueryResponseToWorkspace(
    state,
    firstInvestigation.localId,
    queryResponse({ salesAnalyses: [secondAnalysis] }),
    secondMessage
  );

  const memory = new Map();
  const storage = {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
  };
  assert.equal(workspace.saveWorkspace(state, storage), true);
  const reloaded = workspace.loadWorkspace(storage);
  const messages = reloaded.investigations[0].messages;
  assert.deepEqual(messages.map((message) => message.salesAnalyses), [[analysis], [secondAnalysis]]);
});

test("malformed persisted analyses are discarded safely and legacy assistant messages load", () => {
  const legacy = {
    id: "old-assistant",
    role: "assistant",
    text: "Older answer",
    timestamp: "then",
  };
  const malformed = {
    id: "bad-assistant",
    role: "assistant",
    text: "Bad snapshot",
    timestamp: "then",
    salesAnalyses: [{ ...analysis, deltaRevenuePct: Infinity }],
  };
  const rawWorkspace = {
    sessionId: "s",
    budgetScope: null,
    activeLocalId: "i",
    investigations: [{
      localId: "i",
      investigationId: "b",
      title: "Test",
      status: "active",
      toolCallsExecuted: 0,
      maxToolCalls: 8,
      messages: [legacy, malformed],
      traces: [],
      evidence: {},
    }],
  };
  const storage = { getItem: () => JSON.stringify(rawWorkspace), setItem: () => {} };
  const loaded = workspace.loadWorkspace(storage);
  assert.equal(loaded.investigations[0].messages.length, 2);
  assert.equal(loaded.investigations[0].messages[0].salesAnalyses, undefined);
  assert.equal(loaded.investigations[0].messages[1].salesAnalyses, undefined);
});

test("rendered dates and metrics are sourced only from structured backend output", () => {
  const tree = SalesAnalysis({ analyses: [analysis] });
  const rendered = textContent(tree);
  assert.match(rendered, /2026-10-31 to 2026-11-27/);
  assert.match(rendered, /2026-11-28 to 2026-12-25/);
  assert.match(rendered, /336,300/);
  assert.match(rendered, /269,040/);
  assert.match(rendered, /BACKEND-CALCULATED RESULTS/);
  assert.doesNotMatch(rendered, /2026-11-23|2026-12-21/);
  assert.equal(textContent(SalesAnalysis({ analyses: [] })), "");
});
