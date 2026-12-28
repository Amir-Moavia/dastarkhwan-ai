import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import { calculateDatasetCoverage } from "../backend/dist/services/datasetCoverage.js";
import { runInvestigationTurn } from "../backend/dist/agent/orchestrator.js";
import {
  DASTARKHWAN_SYSTEM_PROMPT,
  RUNTIME_DATASET_COVERAGE_HEADING,
} from "../backend/dist/agent/prompts.js";
import { SessionStore, SessionStoreError } from "../backend/dist/agent/sessionStore.js";
import { GeminiClientError } from "../backend/dist/agent/geminiClient.js";
import { executeRegisteredTool } from "../backend/dist/tools/registry.js";

const bundle = loadDatasets();

function makeMockGemini(responses) {
  let idx = 0;
  const calls = [];
  return {
    calls,
    async generateContent(req) {
      calls.push(structuredClone(req));
      if (idx >= responses.length) {
        throw new Error("Mock Gemini ran out of scripted responses");
      }
      const next = responses[idx++];
      if (typeof next === "function") return next(req);
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

const validAssumptions = {
  eligibleCustomerCount: 15,
  expectedRedemptionRate: 0.4,
  discountPct: 10,
  discountScope: {
    type: "full_basket",
    basketItems: [{ item_id: "ITEM-007", quantity: 1 }],
  },
  channel: "dine_in",
  scheduledDays: ["Saturday", "Sunday"],
  referenceDate: "2026-12-25",
};

describe("Phase 2C Stage 3 — Agent Orchestrator", () => {
  it("handles plain-text Gemini response with no tool calls and reports session budget scope", async () => {
    const store = new SessionStore();
    const candidateContent = {
      role: "model",
      parts: [{ text: "No tools needed.", thoughtSignature: "sig_plain" }],
    };
    const gemini = makeMockGemini([
      { candidateContent, text: "No tools needed.", functionCalls: [] },
    ]);

    const res = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { message: "Hello" }
    );

    assert.equal(res.responseSource, "gemini_analysis");
    assert.equal(res.answer, "No tools needed.");
    assert.equal(res.toolCallsExecuted, 0);
    assert.equal(res.maxToolCalls, 8);
    assert.equal(res.budgetScope.scope, "session_in_memory_only");
    assert.ok(res.budgetScope.note.includes("not restaurant-wide"));

    const inv = store.requireInvestigation(res.sessionId, res.investigationId);
    assert.equal(inv.conversationHistory[1].parts[0].thoughtSignature, "sig_plain");
  });

  it("injects dataset coverage metadata and strengthened reasoning instructions into every Gemini call in a multi-call turn", async () => {
    const store = new SessionStore();
    const coverage = calculateDatasetCoverage(bundle.sales);
    const modelCallContent = {
      role: "model",
      parts: [
        {
          functionCall: {
            id: "cov_1",
            name: "analyzeCustomer",
            args: { customerId: "CUST-001" },
          },
          thoughtSignature: "sig_cov",
        },
      ],
    };
    const gemini = makeMockGemini([
      {
        candidateContent: modelCallContent,
        text: undefined,
        functionCalls: [modelCallContent.parts[0].functionCall],
      },
      {
        candidateContent: { role: "model", parts: [{ text: "Customer reviewed." }] },
        text: "Customer reviewed.",
        functionCalls: [],
      },
    ]);

    const res = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { message: "Review CUST-001" }
    );

    assert.equal(res.toolCallsExecuted, 1);
    assert.equal(gemini.calls.length, 2);

    for (const call of gemini.calls) {
      assert.equal(typeof call.systemInstruction, "string");
      assert.ok(call.systemInstruction.includes(RUNTIME_DATASET_COVERAGE_HEADING));
      assert.ok(
        call.systemInstruction.includes(
          `Available historical sales coverage: ${coverage.earliestOrderDate} through ${coverage.latestOrderDate}`
        )
      );
      assert.ok(
        call.systemInstruction.includes(
          `Latest available transaction date: ${coverage.latestOrderDate}`
        )
      );
      assert.ok(
        call.systemInstruction.includes(`Total sales orders: ${coverage.totalOrderCount}`)
      );
      assert.ok(
        call.systemInstruction.includes(
          `Completed sales orders: ${coverage.completedOrderCount}`
        )
      );
      assert.ok(
        call.systemInstruction.includes(
          `Cancelled sales orders: ${coverage.cancelledOrderCount}`
        )
      );
      assert.ok(call.systemInstruction.includes(DASTARKHWAN_SYSTEM_PROMPT));
      assert.match(
        call.systemInstruction,
        /Never interpret an out-of-coverage date error as zero sales/i
      );
      assert.match(
        call.systemInstruction,
        /latest 28-day (?:window|period)[^\n]*within the available historical coverage boundaries/i
      );
      assert.match(call.systemInstruction, /Evidence Reconciliation/);
      assert.match(call.systemInstruction, /Required Investigation Answer Structure/);
    }
    assert.equal(gemini.calls[0].systemInstruction, gemini.calls[1].systemInstruction);
  });

  it("injects coverage calculated from the request bundle and handles empty sales safely", async () => {
    const alternateBundle = {
      ...bundle,
      sales: [
        {
          order_id: "ALT-1",
          customer_id: "CUST-001",
          order_date: "2031-01-17",
          items: [{ item_id: "ITEM-007", quantity: 1, unit_price_pkr: 500 }],
          channel: "dine_in",
          order_status: "completed",
          total_amount_pkr: 500,
        },
        {
          order_id: "ALT-2",
          customer_id: "CUST-001",
          order_date: "2031-04-09",
          items: [{ item_id: "ITEM-007", quantity: 1, unit_price_pkr: 500 }],
          channel: "takeaway",
          order_status: "cancelled",
          total_amount_pkr: 500,
        },
      ],
    };
    const alternateGemini = makeMockGemini([
      {
        candidateContent: { role: "model", parts: [{ text: "Alternate bundle ready." }] },
        text: "Alternate bundle ready.",
        functionCalls: [],
      },
    ]);

    await runInvestigationTurn(
      { bundle: alternateBundle, geminiClient: alternateGemini, sessionStore: new SessionStore() },
      { message: "Check alternate coverage" }
    );

    const alternateSystemInstruction = alternateGemini.calls[0].systemInstruction;
    assert.ok(alternateSystemInstruction.includes(RUNTIME_DATASET_COVERAGE_HEADING));
    assert.match(
      alternateSystemInstruction,
      /Available historical sales coverage: 2031-01-17 through 2031-04-09/
    );
    assert.match(alternateSystemInstruction, /Total sales orders: 2/);
    assert.match(alternateSystemInstruction, /Completed sales orders: 1/);
    assert.match(alternateSystemInstruction, /Cancelled sales orders: 1/);

    const emptyGemini = makeMockGemini([
      {
        candidateContent: { role: "model", parts: [{ text: "No sales data." }] },
        text: "No sales data.",
        functionCalls: [],
      },
    ]);

    await runInvestigationTurn(
      {
        bundle: { ...bundle, sales: [] },
        geminiClient: emptyGemini,
        sessionStore: new SessionStore(),
      },
      { message: "Check empty coverage" }
    );

    const emptySystemInstruction = emptyGemini.calls[0].systemInstruction;
    assert.ok(emptySystemInstruction.includes(RUNTIME_DATASET_COVERAGE_HEADING));
    assert.match(emptySystemInstruction, /Coverage status: UNAVAILABLE/);
    assert.match(emptySystemInstruction, /Available historical sales coverage: UNAVAILABLE/);
    assert.match(emptySystemInstruction, /Total sales orders: 0/);
    assert.match(emptySystemInstruction, /Completed sales orders: 0/);
    assert.match(emptySystemInstruction, /Cancelled sales orders: 0/);
  });

  it("executes single and multiple tool calls, preserves candidateContent, matches IDs, and bounds results", async () => {
    const store = new SessionStore();
    const modelCallContent = {
      role: "model",
      parts: [
        {
          functionCall: {
            id: "fc_1",
            name: "analyzeSales",
            args: {
              baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
              currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
              dayType: "weekend",
            },
          },
          thoughtSignature: "sig_multi_1",
        },
        {
          functionCall: {
            id: "fc_2",
            name: "segmentCustomers",
            args: { referenceDate: "2026-12-25" },
          },
        },
      ],
    };
    const gemini = makeMockGemini([
      {
        candidateContent: modelCallContent,
        text: undefined,
        functionCalls: [
          modelCallContent.parts[0].functionCall,
          modelCallContent.parts[1].functionCall,
        ],
      },
      {
        candidateContent: { role: "model", parts: [{ text: "Weekend sales fell 20%." }] },
        text: "Weekend sales fell 20%.",
        functionCalls: [],
      },
    ]);

    const res = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { message: "Why did weekend sales drop 20%?" }
    );

    assert.equal(res.status, "active");
    assert.equal(res.responseSource, "gemini_analysis");
    assert.equal(res.toolCallsExecuted, 2);
    assert.equal(res.traces.length, 2);
    assert.ok(res.evidence.orderIds.length > 0);
    assert.ok(res.evidence.customerIds.length === 100);

    // Second Gemini call received matching IDs and bounded/formatted outputs
    const secondReqContents = gemini.calls[1].contents;
    assert.equal(secondReqContents[1].parts[0].thoughtSignature, "sig_multi_1");
    const frParts = secondReqContents[2].parts;
    assert.equal(frParts[0].functionResponse.id, "fc_1");
    assert.equal(frParts[1].functionResponse.id, "fc_2");
    assert.equal(frParts[1].functionResponse.response.output.truncatedForModelContext, true);
  });

  it("counts unknown tools, invalid args, and runtime failures against the 8-call budget", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([
      {
        candidateContent: {
          role: "model",
          parts: [
            { functionCall: { id: "u1", name: "unknownTool", args: {} } },
            { functionCall: { id: "i1", name: "analyzeCustomer", args: {} } },
            { functionCall: { id: "e1", name: "analyzeCustomer", args: { customerId: "CUST-MISSING" } } },
          ],
        },
        functionCalls: [
          { id: "u1", name: "unknownTool", args: {} },
          { id: "i1", name: "analyzeCustomer", args: {} },
          { id: "e1", name: "analyzeCustomer", args: { customerId: "CUST-MISSING" } },
        ],
      },
      {
        candidateContent: { role: "model", parts: [{ text: "Handled errors." }] },
        text: "Handled errors.",
        functionCalls: [],
      },
    ]);

    const res = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { message: "Trigger tool errors" }
    );
    assert.equal(res.toolCallsExecuted, 3);
    assert.equal(res.traces.every((t) => t.status === "error"), true);
    assert.equal(res.traces.length, 3);
  });

  it("enforces persistent 8-call limit across messages and partial batch without calling Gemini a 9th time", async () => {
    const store = new SessionStore();
    const makeBatch = (prefix, count) => {
      const fcs = Array.from({ length: count }, (_, i) => ({
        id: `${prefix}_${i}`,
        name: "analyzeCustomer",
        args: { customerId: "CUST-001" },
      }));
      return {
        candidateContent: { role: "model", parts: fcs.map((fc) => ({ functionCall: fc })) },
        functionCalls: fcs,
      };
    };

    const gemini = makeMockGemini([
      makeBatch("m1", 5),
      { candidateContent: { role: "model", parts: [{ text: "After 5 calls." }] }, text: "After 5 calls.", functionCalls: [] },
      makeBatch("m2", 5), // only 3 slots remain -> execute 3, skip 2, NO further Gemini call
    ]);

    const turn1 = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { message: "First message" }
    );
    assert.equal(turn1.toolCallsExecuted, 5);
    assert.equal(turn1.status, "active");

    const turn2 = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { sessionId: turn1.sessionId, investigationId: turn1.investigationId, message: "Second message" }
    );
    assert.equal(turn2.toolCallsExecuted, 8);
    assert.equal(turn2.status, "tool_limit_reached");
    assert.equal(turn2.responseSource, "deterministic_limit_summary");
    assert.equal(turn2.traces.length, 3);
    assert.equal(gemini.calls.length, 3); // no extra Gemini request after 8th call

    // Incomplete batch from turn2 must NOT be committed to conversation history
    const inv = store.requireInvestigation(turn1.sessionId, turn1.investigationId);
    assert.equal(inv.conversationHistory.length, 4); // only turn1's complete exchange

    // Third message on exhausted investigation returns 409
    await assert.rejects(
      () =>
        runInvestigationTurn(
          { bundle, geminiClient: gemini, sessionStore: store },
          { sessionId: turn1.sessionId, investigationId: turn1.investigationId, message: "Third" }
        ),
      (err) => err instanceof SessionStoreError && err.code === "INVESTIGATION_TOOL_LIMIT_REACHED" && err.httpStatus === 409
    );
  });

  it("injects authoritative campaignRules and sessionApprovedDiscountSpendPkr into validateCampaign", async () => {
    const store = new SessionStore();
    const session = store.createSession({ ...bundle.campaignRules, monthly_budget_pkr: 3000 });
    store.recordApprovedDiscountSpend(session.sessionId, 1000); // only 2000 PKR remaining

    // Gemini tries to cheat with huge budget & 0 previouslyApprovedDiscountSpendPkr
    const spoofedArgs = {
      campaignId: "CAMP-CHEAT",
      targetSegment: "recently_inactive_high_ticket",
      assumptions: validAssumptions, // discount = 4200 * 6 * 0.10 = 2520 > 2000 remaining
      campaignRules: { ...bundle.campaignRules, monthly_budget_pkr: 9999999 },
      previouslyApprovedDiscountSpendPkr: 0,
    };
    const gemini = makeMockGemini([
      {
        candidateContent: { role: "model", parts: [{ functionCall: { id: "v1", name: "validateCampaign", args: spoofedArgs } }] },
        functionCalls: [{ id: "v1", name: "validateCampaign", args: spoofedArgs }],
      },
      { candidateContent: { role: "model", parts: [{ text: "Rejected for budget." }] }, text: "Rejected for budget.", functionCalls: [] },
    ]);

    const res = await runInvestigationTurn(
      { bundle, geminiClient: gemini, sessionStore: store },
      { sessionId: session.sessionId, newInvestigation: true, message: "Validate campaign" }
    );
    // Invalid proposal must NEVER become PENDING_APPROVAL
    assert.equal(res.proposal, undefined);
    assert.equal(session.proposals.size, 0);
    assert.ok(res.traces[0].resultSummary.includes("valid=false"));

    // Now test a valid campaign creates PENDING_APPROVAL with executed: false
    const geminiValid = makeMockGemini([
      {
        candidateContent: {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "v2",
                name: "validateCampaign",
                args: {
                  campaignId: "CAMP-OK",
                  targetSegment: "recently_inactive_high_ticket",
                  assumptions: { ...validAssumptions, discountPct: 5 }, // discount = 1260 <= 2000
                },
              },
            },
          ],
        },
        functionCalls: [
          {
            id: "v2",
            name: "validateCampaign",
            args: {
              campaignId: "CAMP-OK",
              targetSegment: "recently_inactive_high_ticket",
              assumptions: { ...validAssumptions, discountPct: 5 },
            },
          },
        ],
      },
      { candidateContent: { role: "model", parts: [{ text: "Proposal ready." }] }, text: "Proposal ready.", functionCalls: [] },
    ]);

    const okRes = await runInvestigationTurn(
      { bundle, geminiClient: geminiValid, sessionStore: store },
      { sessionId: session.sessionId, newInvestigation: true, message: "Try 5%" }
    );
    assert.ok(okRes.proposal);
    assert.equal(okRes.proposal.status, "PENDING_APPROVAL");
    assert.equal(okRes.proposal.targetSegment, "recently_inactive_high_ticket");
    assert.equal(okRes.proposal.executed, false);
    assert.equal(okRes.proposal.sessionApprovedSpendAtCreationPkr, 1000);
  });

  it("preserves tool trace/evidence when a later Gemini request fails and handles expired protected sessions", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([
      {
        candidateContent: {
          role: "model",
          parts: [{ functionCall: { id: "c1", name: "analyzeCustomer", args: { customerId: "CUST-001" } } }],
        },
        functionCalls: [{ id: "c1", name: "analyzeCustomer", args: { customerId: "CUST-001" } }],
      },
      new GeminiClientError("GEMINI_TIMEOUT", "Gemini timed out", 502),
    ]);

    await assert.rejects(
      () => runInvestigationTurn({ bundle, geminiClient: gemini, sessionStore: store }, { message: "Check CUST-001" }),
      (err) => err instanceof GeminiClientError && err.code === "GEMINI_TIMEOUT"
    );

    const onlySession = [...store.sessions.values()][0];
    const onlyInv = [...onlySession.investigations.values()][0];
    assert.equal(onlyInv.toolCallsExecuted, 1);
    assert.equal(onlyInv.traces.length, 1);
    assert.equal(onlyInv.conversationHistory.length, 0); // partial turn not committed

    // Expired protected session throws 409 SESSION_EXPIRED_PROTECTED
    let clock = 1_000_000;
    const expStore = new SessionStore({ ttlMs: 1000, now: () => clock });
    const s = expStore.createSession(bundle.campaignRules);
    const inv = expStore.createInvestigation(s.sessionId);
    expStore.storeProposal(s.sessionId, {
      proposalId: "P-1",
      campaignId: "C-1",
      investigationId: inv.investigationId,
      status: "APPROVED",
      executed: false,
      createdAt: new Date(clock).toISOString(),
      assumptions: validAssumptions,
      validation: {
        campaignId: "C-1",
        valid: true,
        eligibleCustomerCountSource: "verified_segment",
        checks: [],
        violations: [],
        recalculatedFinancials: null,
        assumptionsUsed: validAssumptions,
        remainingBudgetBeforePkr: 150000,
        remainingBudgetAfterPkr: 147480,
        evidence: {},
      },
      rulesSnapshot: bundle.campaignRules,
      sessionApprovedSpendAtCreationPkr: 0,
    });
    clock += 5000;

    await assert.rejects(
      () =>
        runInvestigationTurn(
          { bundle, geminiClient: gemini, sessionStore: expStore },
          { sessionId: s.sessionId, newInvestigation: true, message: "Hello again" }
        ),
      (err) => err instanceof SessionStoreError && err.code === "SESSION_EXPIRED_PROTECTED" && err.httpStatus === 409
    );
  });
});

const mockFinancials = {
  derivedRedemptionCount: 6,
  grossRevenuePkr: 18000,
  eligibleGrossRevenuePkr: 9000,
  discountExpenditurePkr: 900,
  discountedRevenuePkr: 8100,
  foodCostPkr: 3000,
  contributionProfitPkr: 5100,
  contributionMarginPct: 62.96,
  zeroDenominatorFlagged: false,
};

function mockComparison(label) {
  const simulation = (campaignId, name) => ({
    campaignId,
    name,
    targetSegment: "frequent",
    eligibleCustomerCountSource: "verified_segment",
    assumptions: validAssumptions,
    pricingReference: {
      referenceDate: validAssumptions.referenceDate,
      menuItemsUsed: [{ itemId: "ITEM-007", sellingPricePkr: 1500, foodCostPkr: 500 }],
    },
    projectedFinancials: mockFinancials,
    evidence: { itemIds: ["ITEM-007"], dateRanges: [] },
  });
  return {
    simulations: [
      simulation(`${label}-a`, `${label} candidate A`),
      simulation(`${label}-b`, `${label} candidate B`),
    ],
    evidence: { itemIds: ["ITEM-007"] },
  };
}

function mockedToolExecutor(results) {
  let index = 0;
  return (toolName, _bundle, args) => {
    const result = results[index++];
    const timestamp = new Date().toISOString();
    return {
      ...result,
      evidence: result.evidence ?? {},
      trace: {
        traceId: `mock-trace-${index}`,
        toolName,
        status: result.ok ? "success" : "error",
        startedAt: timestamp,
        completedAt: timestamp,
        durationMs: 0,
        sanitizedArgs: args,
        ...(result.ok ? { resultSummary: `${toolName} mock result` } : { error: "mock failure" }),
      },
    };
  };
}

function functionCall(name, id) {
  const call = { id, name, args: name === "compareCampaigns" ? { candidates: [] } : {} };
  return {
    candidateContent: { role: "model", parts: [{ functionCall: call }] },
    functionCalls: [call],
  };
}

function finalGeminiResponse(text = "Done.") {
  return {
    candidateContent: { role: "model", parts: [{ text }] },
    text,
    functionCalls: [],
  };
}

describe("Stage 4C.1 structured campaign comparisons", () => {
  it("returns one complete successful comparison and preserves session/investigation IDs", async () => {
    const store = new SessionStore();
    const comparison = mockComparison("one");
    const gemini = makeMockGemini([functionCall("compareCampaigns", "cmp-1"), finalGeminiResponse()]);
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: gemini,
      sessionStore: store,
      executeTool: mockedToolExecutor([{ ok: true, data: comparison, evidence: comparison.evidence }]),
    }, { message: "Compare two options" });

    assert.deepEqual(response.campaignComparisons, [comparison]);
    assert.equal(response.sessionId, store.requireSession(response.sessionId).sessionId);
    assert.equal(response.investigationId, store.requireInvestigation(response.sessionId, response.investigationId).investigationId);
    assert.equal(response.proposal, undefined);
  });

  it("preserves multiple successful comparison outputs in execution order", async () => {
    const store = new SessionStore();
    const first = mockComparison("first");
    const second = mockComparison("second");
    const batch = {
      candidateContent: { role: "model", parts: [{ functionCall: { id: "cmp-a", name: "compareCampaigns", args: {} } }, { functionCall: { id: "cmp-b", name: "compareCampaigns", args: {} } }] },
      functionCalls: [
        { id: "cmp-a", name: "compareCampaigns", args: {} },
        { id: "cmp-b", name: "compareCampaigns", args: {} },
      ],
    };
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([batch, finalGeminiResponse()]),
      sessionStore: store,
      executeTool: mockedToolExecutor([
        { ok: true, data: first, evidence: first.evidence },
        { ok: true, data: second, evidence: second.evidence },
      ]),
    }, { message: "Compare two sets" });
    assert.deepEqual(response.campaignComparisons, [first, second]);
  });

  it("excludes failed comparisons and returns an empty array when none succeeded", async () => {
    const failed = { ok: false, error: { code: "EXECUTION_ERROR", message: "invalid comparison" } };
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([functionCall("compareCampaigns", "cmp-fail"), finalGeminiResponse()]),
      sessionStore: new SessionStore(),
      executeTool: mockedToolExecutor([failed]),
    }, { message: "Compare invalid options" });
    assert.deepEqual(response.campaignComparisons, []);
    assert.equal(response.traces[0].status, "error");
  });

  it("keeps a comparison when a later validation creates the existing pending proposal", async () => {
    const store = new SessionStore();
    const comparison = mockComparison("validated");
    const validation = {
      campaignId: "validated-a",
      valid: true,
      eligibleCustomerCountSource: "verified_segment",
      checks: [],
      violations: [],
      recalculatedFinancials: mockFinancials,
      assumptionsUsed: validAssumptions,
      remainingBudgetBeforePkr: 150000,
      remainingBudgetAfterPkr: 149100,
      evidence: { itemIds: ["ITEM-007"] },
    };
    const batch = {
      candidateContent: { role: "model", parts: [{ functionCall: { id: "cmp-v", name: "compareCampaigns", args: {} } }, { functionCall: { id: "val-v", name: "validateCampaign", args: {} } }] },
      functionCalls: [
        { id: "cmp-v", name: "compareCampaigns", args: {} },
        { id: "val-v", name: "validateCampaign", args: { campaignId: "validated-a", assumptions: validAssumptions } },
      ],
    };
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([batch, finalGeminiResponse("Proposal available.")]),
      sessionStore: store,
      executeTool: mockedToolExecutor([
        { ok: true, data: comparison, evidence: comparison.evidence },
        { ok: true, data: validation, evidence: validation.evidence },
      ]),
      now: () => 1_800_000_000_000,
    }, { message: "Compare and validate" });
    assert.deepEqual(response.campaignComparisons, [comparison]);
    assert.equal(response.proposal.status, "PENDING_APPROVAL");
    assert.equal(response.proposal.executed, false);
    assert.equal(response.proposal.campaignId, validation.campaignId);
  });

  it("preserves collected comparisons in deterministic eight-call limit responses", async () => {
    const store = new SessionStore();
    const first = mockComparison("limit-first");
    const second = mockComparison("limit-second");
    const calls = Array.from({ length: 8 }, (_, index) => ({
      id: `limit-${index}`,
      name: index === 1 || index === 6 ? "compareCampaigns" : "analyzeCustomer",
      args: {},
    }));
    const batch = {
      candidateContent: { role: "model", parts: calls.map((functionCall) => ({ functionCall })) },
      functionCalls: calls,
    };
    const results = calls.map((call) => {
      if (call.name !== "compareCampaigns") return { ok: true, data: {}, evidence: {} };
      const data = call.id === "limit-1" ? first : second;
      return { ok: true, data, evidence: data.evidence };
    });
    const gemini = makeMockGemini([batch]);
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: gemini,
      sessionStore: store,
      executeTool: mockedToolExecutor(results),
    }, { message: "Use the full tool budget" });
    assert.equal(response.status, "tool_limit_reached");
    assert.deepEqual(response.campaignComparisons, [first, second]);
    assert.equal(gemini.calls.length, 1);
  });

  it("does not leak comparison results from an earlier query turn", async () => {
    const store = new SessionStore();
    const comparison = mockComparison("first-turn");
    const gemini = makeMockGemini([
      functionCall("compareCampaigns", "turn-one-cmp"),
      finalGeminiResponse("First turn complete."),
      finalGeminiResponse("Second turn has no comparison."),
    ]);
    const deps = {
      bundle,
      geminiClient: gemini,
      sessionStore: store,
      executeTool: mockedToolExecutor([{ ok: true, data: comparison, evidence: comparison.evidence }]),
    };
    const firstTurn = await runInvestigationTurn(deps, { message: "Compare options" });
    const secondTurn = await runInvestigationTurn(deps, {
      sessionId: firstTurn.sessionId,
      investigationId: firstTurn.investigationId,
      message: "Tell me more without a new comparison",
    });
    assert.deepEqual(firstTurn.campaignComparisons, [comparison]);
    assert.deepEqual(secondTurn.campaignComparisons, []);
    assert.equal(secondTurn.sessionId, firstTurn.sessionId);
    assert.equal(secondTurn.investigationId, firstTurn.investigationId);
  });
});

describe("Stage 4C.6 backend-controlled sales analysis", () => {
  const callWithArgs = (name, id, args) => ({
    candidateContent: { role: "model", parts: [{ functionCall: { id, name, args } }] },
    functionCalls: [{ id, name, args }],
  });

  it("overrides Gemini's generic dates with backend defaults and traces the exact dates used", async () => {
    const gemini = makeMockGemini([
      callWithArgs("analyzeSales", "sales-default", {
        baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-23" },
        currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-21" },
        dayType: "weekend",
        channel: "delivery",
      }),
      finalGeminiResponse("The model may describe the result, but structured dates are authoritative."),
    ]);
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: gemini,
      sessionStore: new SessionStore(),
      executeTool: executeRegisteredTool,
    }, { message: "Compare the latest two periods for delivery weekends." });

    const expectedBaseline = { startDate: "2026-10-31", endDate: "2026-11-27" };
    const expectedCurrent = { startDate: "2026-11-28", endDate: "2026-12-25" };
    assert.deepEqual(response.salesAnalyses[0].baseline.dateRange, expectedBaseline);
    assert.deepEqual(response.salesAnalyses[0].current.dateRange, expectedCurrent);
    assert.deepEqual(response.salesAnalyses[0].evidence.dateRanges, [expectedBaseline, expectedCurrent]);
    assert.deepEqual(response.traces[0].sanitizedArgs.baselinePeriod, expectedBaseline);
    assert.deepEqual(response.traces[0].sanitizedArgs.currentPeriod, expectedCurrent);
    assert.equal(response.salesAnalyses[0].dayType, "weekend");
    assert.equal(response.salesAnalyses[0].channelFilter, "delivery");
  });

  it("preserves explicit user ranges and rejects explicit out-of-coverage ranges", async () => {
    const explicitArgs = {
      baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
      currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
      dayType: "all",
    };
    const good = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([
        callWithArgs("analyzeSales", "sales-explicit", {
          ...explicitArgs,
          baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-23" },
        }),
        finalGeminiResponse(),
      ]),
      sessionStore: new SessionStore(),
      executeTool: executeRegisteredTool,
    }, { message: "Compare 2026-10-31 to 2026-11-27 and 2026-11-28 to 2026-12-25." });
    assert.deepEqual(good.traces[0].sanitizedArgs.baselinePeriod, explicitArgs.baselinePeriod);
    assert.deepEqual(good.traces[0].sanitizedArgs.currentPeriod, explicitArgs.currentPeriod);
    assert.equal(good.traces[0].status, "success");

    const naturalLanguage = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([
        callWithArgs("analyzeSales", "sales-month-name", {
          baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-23" },
          currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-21" },
        }),
        finalGeminiResponse(),
      ]),
      sessionStore: new SessionStore(),
      executeTool: executeRegisteredTool,
    }, {
      message: "Compare from October 31, 2026 through November 27, 2026 and November 28, 2026 through December 25, 2026.",
    });
    assert.deepEqual(naturalLanguage.traces[0].sanitizedArgs.baselinePeriod, explicitArgs.baselinePeriod);
    assert.deepEqual(naturalLanguage.traces[0].sanitizedArgs.currentPeriod, explicitArgs.currentPeriod);

    const incompleteExplicit = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([
        callWithArgs("analyzeSales", "sales-incomplete-date", {
          baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-23" },
          currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-21" },
        }),
        finalGeminiResponse(),
      ]),
      sessionStore: new SessionStore(),
      executeTool: executeRegisteredTool,
    }, { message: "Compare October 31 to November 27." });
    assert.equal(incompleteExplicit.traces[0].status, "error");
    assert.deepEqual(incompleteExplicit.traces[0].sanitizedArgs.baselinePeriod, {
      startDate: "",
      endDate: "",
    });

    const outsideArgs = {
      baselinePeriod: { startDate: "2026-10-01", endDate: "2026-10-28" },
      currentPeriod: { startDate: "2026-10-29", endDate: "2026-11-25" },
    };
    const outside = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([
        callWithArgs("analyzeSales", "sales-outside", outsideArgs),
        finalGeminiResponse(),
      ]),
      sessionStore: new SessionStore(),
      executeTool: executeRegisteredTool,
    }, { message: "Compare 2026-10-01 to 2026-10-28 and 2026-10-29 to 2026-11-25." });
    assert.equal(outside.traces[0].status, "error");
    assert.match(outside.traces[0].error, /outside available sales coverage/);
    assert.deepEqual(outside.traces[0].sanitizedArgs.baselinePeriod, outsideArgs.baselinePeriod);
  });

  it("returns complete successful outputs in execution order and excludes failed calls", async () => {
    const makeAnalysis = (label, count) => ({
      dayType: "all",
      channelFilter: "all",
      baseline: {
        dateRange: { startDate: "2026-10-31", endDate: "2026-11-27" },
        completedRevenuePkr: count,
        completedOrderCount: 1,
        cancelledOrderCount: 0,
        cancelledPotentialValuePkr: 0,
        averageOrderValuePkr: count,
        zeroDenominatorFlagged: false,
      },
      current: {
        dateRange: { startDate: "2026-11-28", endDate: "2026-12-25" },
        completedRevenuePkr: count + 10,
        completedOrderCount: 1,
        cancelledOrderCount: 0,
        cancelledPotentialValuePkr: 0,
        averageOrderValuePkr: count + 10,
        zeroDenominatorFlagged: false,
      },
      deltaRevenuePkr: 10,
      deltaRevenuePct: 1,
      percentageDenominatorZeroFlagged: false,
      byChannel: [],
      evidence: { orderIds: Array.from({ length: 100 }, (_, i) => `${label}-${i}`), dateRanges: [] },
    });
    const first = makeAnalysis("first", 100);
    const second = makeAnalysis("second", 200);
    const batch = {
      candidateContent: { role: "model", parts: [
        { functionCall: { id: "sales-a", name: "analyzeSales", args: {} } },
        { functionCall: { id: "sales-b", name: "analyzeSales", args: {} } },
        { functionCall: { id: "sales-fail", name: "analyzeSales", args: {} } },
      ] },
      functionCalls: [
        { id: "sales-a", name: "analyzeSales", args: {} },
        { id: "sales-b", name: "analyzeSales", args: {} },
        { id: "sales-fail", name: "analyzeSales", args: {} },
      ],
    };
    const gemini = makeMockGemini([batch, finalGeminiResponse()]);
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: gemini,
      sessionStore: new SessionStore(),
      executeTool: mockedToolExecutor([
        { ok: true, data: first, evidence: first.evidence },
        { ok: true, data: second, evidence: second.evidence },
        { ok: false, error: { code: "INVALID_ARGUMENTS", message: "failed" }, evidence: {} },
      ]),
    }, { message: "Compare sales." });

    assert.deepEqual(response.salesAnalyses, [first, second]);
    assert.equal(response.salesAnalyses[0].evidence.orderIds.length, 100);
    assert.equal(response.traces[2].status, "error");
    assert.deepEqual(response.campaignComparisons, []);
    const modelToolResult = gemini.calls[1].contents
      .flatMap((content) => content.parts ?? [])
      .find((part) => part.functionResponse?.name === "analyzeSales")
      .functionResponse.response.output;
    assert.equal(modelToolResult.evidenceSummary.totalOrderIdsCount, 100);
  });

  it("returns an empty array when no analyzeSales call succeeds", async () => {
    const response = await runInvestigationTurn({
      bundle,
      geminiClient: makeMockGemini([finalGeminiResponse()]),
      sessionStore: new SessionStore(),
    }, { message: "Hello" });
    assert.deepEqual(response.salesAnalyses, []);
  });
});
