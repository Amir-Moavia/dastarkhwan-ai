import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import { runInvestigationTurn } from "../backend/dist/agent/orchestrator.js";
import { SessionStore, SessionStoreError } from "../backend/dist/agent/sessionStore.js";
import { GeminiClientError } from "../backend/dist/agent/geminiClient.js";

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
