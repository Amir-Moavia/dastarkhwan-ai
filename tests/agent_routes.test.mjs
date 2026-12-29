import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createApp } from "../backend/dist/app.js";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import { GeminiClientError } from "../backend/dist/agent/geminiClient.js";
import { SessionStore } from "../backend/dist/agent/sessionStore.js";

const bundle = loadDatasets();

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

function makeMockGemini(responses) {
  let idx = 0;
  return {
    async generateContent() {
      if (idx >= responses.length) {
        throw new Error("Mock Gemini exhausted");
      }
      const next = responses[idx++];
      if (next instanceof Error) throw next;
      return next;
    },
  };
}

async function withServer(options, fn) {
  const appOptions = typeof options === "string" ? { dataDir: options } : (options ?? {});
  const app = createApp({
    ...appOptions,
    verifyIdToken: appOptions.verifyIdToken ?? (async (token) => {
      if (token === "test-firebase-id-token") {
        return { uid: "test-user", aud: "gdp-event-fts7a2" };
      }
      if (/^test-user-[A-Z]$/.test(token)) {
        return { uid: token.slice("test-user-".length), aud: "gdp-event-fts7a2" };
      }
      throw new Error("invalid test token");
    }),
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function postJson(url, body, token = "test-firebase-id-token") {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, body: json };
}

function validateTurn(campaignId, discountPct = 10) {
  return [
    {
      candidateContent: {
        role: "model",
        parts: [
          {
            functionCall: {
              id: `fc_${campaignId}`,
              name: "validateCampaign",
              args: {
                campaignId,
                targetSegment: "recently_inactive_high_ticket",
                assumptions: { ...validAssumptions, discountPct },
              },
            },
          },
        ],
      },
      functionCalls: [
        {
          id: `fc_${campaignId}`,
          name: "validateCampaign",
          args: {
            campaignId,
            targetSegment: "recently_inactive_high_ticket",
            assumptions: { ...validAssumptions, discountPct },
          },
        },
      ],
    },
    {
      candidateContent: { role: "model", parts: [{ text: "Proposal validated." }] },
      text: "Proposal validated.",
      functionCalls: [],
    },
  ];
}

describe("Phase 2C Stage 4 — Express Agent Routes", () => {
  it("handles query success, invalid body, missing session, and malformed JSON", async () => {
    const gemini = makeMockGemini([
      {
        candidateContent: { role: "model", parts: [{ text: "Analysis ready." }] },
        text: "Analysis ready.",
        functionCalls: [],
      },
    ]);

    await withServer({ geminiClient: gemini }, async (base) => {
      const ok = await postJson(`${base}/api/agent/query`, { message: "Check sales" });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.answer, "Analysis ready.");
      assert.equal(ok.body.budgetScope.scope, "session_in_memory_only");
      assert.deepEqual(ok.body.salesAnalyses, []);

      const emptyMsg = await postJson(`${base}/api/agent/query`, { message: "   " });
      assert.equal(emptyMsg.status, 400);

      const mix = await postJson(`${base}/api/agent/query`, {
        sessionId: ok.body.sessionId,
        investigationId: ok.body.investigationId,
        newInvestigation: true,
        message: "Ambiguous",
      });
      assert.equal(mix.status, 400);

      const missingSess = await postJson(`${base}/api/agent/query`, {
        sessionId: "sess_missing",
        newInvestigation: true,
        message: "Continue",
      });
      assert.equal(missingSess.status, 404);
      assert.equal(missingSess.body.error.code, "SESSION_NOT_FOUND_OR_EXPIRED");

      // sessionId only -> 400
      const sessOnly = await postJson(`${base}/api/agent/query`, {
        sessionId: ok.body.sessionId,
        message: "Ambiguous session only",
      });
      assert.equal(sessOnly.status, 400);

      // investigationId without sessionId -> 400
      const invOnly = await postJson(`${base}/api/agent/query`, {
        investigationId: ok.body.investigationId,
        message: "Missing session",
      });
      assert.equal(invOnly.status, 400);

      const badJsonRes = await fetch(`${base}/api/agent/query`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-firebase-id-token",
        },
        body: "{bad json",
      });
      assert.equal(badJsonRes.status, 400);
    });
  });

  it("isolates query, approval, rejection, and constraint changes by verified Firebase UID", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([
      ...validateTurn("OWNER-PROPOSAL"),
      ...validateTurn("OWNER-APPROVED-PROPOSAL"),
      {
        candidateContent: { role: "model", parts: [{ text: "Owner continuation." }] },
        text: "Owner continuation.",
        functionCalls: [],
      },
    ]);

    await withServer({ geminiClient: gemini, sessionStore: store }, async (base) => {
      const created = await postJson(
        `${base}/api/agent/query`,
        { message: "Validate my campaign" },
        "test-user-A"
      );
      assert.equal(created.status, 200);
      const session = store.requireSessionForOwner(created.body.sessionId, "A");
      assert.equal(session.ownerUid, "A");
      const proposalId = created.body.proposal.proposalId;

      const secondProposal = await postJson(
        `${base}/api/agent/query`,
        {
          sessionId: created.body.sessionId,
          newInvestigation: true,
          message: "Validate another campaign",
        },
        "test-user-A"
      );
      assert.equal(secondProposal.status, 200);
      const approvedByOwner = await postJson(
        `${base}/api/agent/approve`,
        { sessionId: created.body.sessionId, proposalId: secondProposal.body.proposal.proposalId },
        "test-user-A"
      );
      assert.equal(approvedByOwner.status, 200);
      assert.equal(approvedByOwner.body.proposal.status, "APPROVED");
      assert.ok(approvedByOwner.body.budgetScope.sessionApprovedDiscountSpendPkr > 0);

      const continued = await postJson(
        `${base}/api/agent/query`,
        {
          sessionId: created.body.sessionId,
          investigationId: created.body.investigationId,
          message: "Continue my investigation",
        },
        "test-user-A"
      );
      assert.equal(continued.status, 200);
      assert.equal(continued.body.answer, "Owner continuation.");

      const missingId = "sess-does-not-exist";
      const missing = await postJson(
        `${base}/api/agent/query`,
        { sessionId: missingId, investigationId: "inv-missing", message: "Continue" },
        "test-user-B"
      );
      const forbiddenContinuation = await postJson(
        `${base}/api/agent/query`,
        {
          sessionId: created.body.sessionId,
          investigationId: created.body.investigationId,
          message: "Continue another user's investigation",
        },
        "test-user-B"
      );
      assert.equal(forbiddenContinuation.status, 404);
      assert.deepEqual(forbiddenContinuation.body, missing.body);
      assert.equal(forbiddenContinuation.body.error.code, "SESSION_NOT_FOUND_OR_EXPIRED");

      const proposalBefore = structuredClone(session.proposals.get(proposalId));
      const rulesBefore = structuredClone(session.activeRules);
      const budgetBefore = session.sessionApprovedDiscountSpendPkr;

      const deniedApproval = await postJson(
        `${base}/api/agent/approve`,
        { sessionId: created.body.sessionId, proposalId },
        "test-user-B"
      );
      const deniedRejection = await postJson(
        `${base}/api/agent/reject`,
        { sessionId: created.body.sessionId, proposalId, feedback: "Reject this proposal" },
        "test-user-B"
      );
      const deniedConstraints = await postJson(
        `${base}/api/agent/constraints`,
        {
          sessionId: created.body.sessionId,
          campaignRules: { ...bundle.campaignRules, monthly_budget_pkr: 1 },
        },
        "test-user-B"
      );

      for (const response of [deniedApproval, deniedRejection, deniedConstraints]) {
        assert.equal(response.status, 404);
        assert.deepEqual(response.body, missing.body);
      }
      assert.deepEqual(session.proposals.get(proposalId), proposalBefore);
      assert.deepEqual(session.activeRules, rulesBefore);
      assert.equal(session.sessionApprovedDiscountSpendPkr, budgetBefore);
      assert.ok(budgetBefore > 0);
      assert.equal(session.proposals.get(secondProposal.body.proposal.proposalId).status, "APPROVED");

      const forgedOwner = await postJson(
        `${base}/api/agent/query`,
        { sessionId: created.body.sessionId, investigationId: created.body.investigationId, message: "x", ownerUid: "A" },
        "test-user-B"
      );
      assert.equal(forgedOwner.status, 400);
    });
  });

  it("handles Gemini timeout, quota errors, and expired protected sessions safely", async () => {
    let clock = 1_000_000;
    const store = new SessionStore({ ttlMs: 1000, now: () => clock });
    const gemini = makeMockGemini([
      new GeminiClientError("GEMINI_TIMEOUT", "Timed out", 502),
      new GeminiClientError("GEMINI_QUOTA_EXCEEDED", "Quota exceeded", 429),
      ...validateTurn("C-EXP"),
    ]);

    await withServer({ geminiClient: gemini, sessionStore: store, now: () => clock }, async (base) => {
      const timeoutRes = await postJson(`${base}/api/agent/query`, { message: "Timeout" });
      assert.equal(timeoutRes.status, 502);
      assert.equal(timeoutRes.body.error.code, "GEMINI_TIMEOUT");

      const quotaRes = await postJson(`${base}/api/agent/query`, { message: "Quota" });
      assert.equal(quotaRes.status, 429);
      assert.equal(quotaRes.body.error.code, "GEMINI_QUOTA_EXCEEDED");

      const created = await postJson(`${base}/api/agent/query`, { message: "Propose" });
      assert.equal(created.status, 200);
      clock += 5000; // expire protected session

      const expRes = await postJson(`${base}/api/agent/query`, {
        sessionId: created.body.sessionId,
        investigationId: created.body.investigationId,
        message: "After expiry",
      });
      assert.equal(expRes.status, 409);
      assert.equal(expRes.body.error.code, "SESSION_EXPIRED_PROTECTED");
    });
  });

  it("enforces approve idempotency, budget limits, rejection rules, immutability, and constraint invalidation", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([
      ...validateTurn("CAMP-1", 10), // discount = 2520
      ...validateTurn("CAMP-2", 10), // discount = 2520 (over budget if limit is 3000)
      ...validateTurn("CAMP-3", 10), // for rejection test
    ]);

    await withServer({ geminiClient: gemini, sessionStore: store }, async (base) => {
      // 1. Create proposal CAMP-1 & approve twice (idempotent, no double spend)
      const q1 = await postJson(`${base}/api/agent/query`, { message: "Propose 1" });
      assert.equal(q1.status, 200);
      const sessionId = q1.body.sessionId;
      const p1Id = q1.body.proposal.proposalId;
      assert.equal(q1.body.proposal.status, "PENDING_APPROVAL");
      assert.equal(q1.body.proposal.executed, false);

      const app1 = await postJson(`${base}/api/agent/approve`, { sessionId, proposalId: p1Id });
      assert.equal(app1.status, 200);
      assert.equal(app1.body.proposal.status, "APPROVED");
      assert.equal(app1.body.executed, false);
      assert.equal(app1.body.idempotent, false);
      assert.equal(app1.body.budgetScope.sessionApprovedDiscountSpendPkr, 2520);

      const app1Repeat = await postJson(`${base}/api/agent/approve`, { sessionId, proposalId: p1Id });
      assert.equal(app1Repeat.status, 200);
      assert.equal(app1Repeat.body.idempotent, true);
      assert.equal(app1Repeat.body.budgetScope.sessionApprovedDiscountSpendPkr, 2520);

      // Cannot reject an already-approved proposal
      const rejApproved = await postJson(`${base}/api/agent/reject`, {
        sessionId,
        proposalId: p1Id,
        feedback: "Changed my mind",
      });
      assert.equal(rejApproved.status, 409);

      // 2. Tighten budget to 3000 PKR via /constraints -> remaining is 480 PKR
      const upd = await postJson(`${base}/api/agent/constraints`, {
        sessionId,
        campaignRules: { ...bundle.campaignRules, monthly_budget_pkr: 3000 },
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.body.activeRules.monthly_budget_pkr, 3000);
      // Previously approved proposal must remain immutable
      assert.equal(store.requireSession(sessionId).proposals.get(p1Id).status, "APPROVED");

      // 3. CAMP-2 fails validation against remaining budget (480 PKR) -> no pending proposal
      const q2 = await postJson(`${base}/api/agent/query`, {
        sessionId,
        newInvestigation: true,
        message: "Propose 2",
      });
      assert.equal(q2.status, 200);
      assert.equal(q2.body.proposal, undefined);

      // 4. Raise budget back, create CAMP-3, test constraint invalidation and rejection
      await postJson(`${base}/api/agent/constraints`, {
        sessionId,
        campaignRules: { ...bundle.campaignRules, monthly_budget_pkr: 20000 },
      });
      const q3 = await postJson(`${base}/api/agent/query`, {
        sessionId,
        newInvestigation: true,
        message: "Propose 3",
      });
      const p3Id = q3.body.proposal.proposalId;

      // Reject without feedback fails 400
      const rejNoFb = await postJson(`${base}/api/agent/reject`, {
        sessionId,
        proposalId: p3Id,
        feedback: "   ",
      });
      assert.equal(rejNoFb.status, 400);

      // Reject with feedback succeeds and makes proposal immutable
      const rejOk = await postJson(`${base}/api/agent/reject`, {
        sessionId,
        proposalId: p3Id,
        feedback: "Margin preference too tight",
      });
      assert.equal(rejOk.status, 200);
      assert.equal(rejOk.body.proposal.status, "REJECTED");

      // Approving rejected proposal fails 409
      const appRej = await postJson(`${base}/api/agent/approve`, { sessionId, proposalId: p3Id });
      assert.equal(appRej.status, 409);

      // Rejecting arbitrary client-supplied field in approve
      const badApprove = await postJson(`${base}/api/agent/approve`, {
        sessionId,
        proposalId: p3Id,
        discountExpenditurePkr: 1,
      });
      assert.equal(badApprove.status, 400);
    });
  });

  it("invalidates PENDING_APPROVAL proposal when constraints change and rejects approval of invalidated proposal", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([...validateTurn("CAMP-INV", 10)]);

    await withServer({ geminiClient: gemini, sessionStore: store }, async (base) => {
      const q = await postJson(`${base}/api/agent/query`, { message: "Propose" });
      const { sessionId, proposal } = q.body;

      const upd = await postJson(`${base}/api/agent/constraints`, {
        sessionId,
        campaignRules: { ...bundle.campaignRules, max_discount_pct: 5 },
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.body.invalidatedProposals.length, 1);
      assert.equal(upd.body.invalidatedProposals[0].proposalId, proposal.proposalId);
      assert.equal(upd.body.invalidatedProposals[0].status, "INVALIDATED");

      const appInv = await postJson(`${base}/api/agent/approve`, {
        sessionId,
        proposalId: proposal.proposalId,
      });
      assert.equal(appInv.status, 409);
      assert.equal(appInv.body.error.code, "PROPOSAL_NOT_APPROVABLE");
    });
  });

  it("enforces all investigation request combinations and prevents budget reset via ambiguous requests", async () => {
    const store = new SessionStore();
    const makeSingleCall = (id) => ({
      candidateContent: {
        role: "model",
        parts: [{ functionCall: { id, name: "analyzeCustomer", args: { customerId: "CUST-001" } } }],
      },
      functionCalls: [{ id, name: "analyzeCustomer", args: { customerId: "CUST-001" } }],
    });
    const gemini = makeMockGemini([
      makeSingleCall("c1"),
      { candidateContent: { role: "model", parts: [{ text: "Turn 1" }] }, text: "Turn 1", functionCalls: [] },
      makeSingleCall("c2"),
      { candidateContent: { role: "model", parts: [{ text: "Turn 2" }] }, text: "Turn 2", functionCalls: [] },
      { candidateContent: { role: "model", parts: [{ text: "Fresh inv" }] }, text: "Fresh inv", functionCalls: [] },
    ]);

    await withServer({ geminiClient: gemini, sessionStore: store }, async (base) => {
      // 1. No sessionId or investigationId -> new session & investigation
      const t1 = await postJson(`${base}/api/agent/query`, { message: "Start" });
      assert.equal(t1.status, 200);
      assert.equal(t1.body.toolCallsExecuted, 1);
      const { sessionId, investigationId } = t1.body;

      // 2. sessionId only -> 400 (cannot silently create new investigation or reset budget)
      const sessOnly = await postJson(`${base}/api/agent/query`, {
        sessionId,
        message: "Should reject",
      });
      assert.equal(sessOnly.status, 400);
      assert.equal(store.requireSession(sessionId).investigations.size, 1);
      assert.equal(store.requireInvestigation(sessionId, investigationId).toolCallsExecuted, 1);

      // 3. investigationId without sessionId -> 400
      const invOnly = await postJson(`${base}/api/agent/query`, {
        investigationId,
        message: "Should reject",
      });
      assert.equal(invOnly.status, 400);

      // 4. investigationId + newInvestigation: true -> 400
      const conflict = await postJson(`${base}/api/agent/query`, {
        sessionId,
        investigationId,
        newInvestigation: true,
        message: "Should reject",
      });
      assert.equal(conflict.status, 400);

      // 5. sessionId + investigationId -> continues same investigation (budget persists)
      const t2 = await postJson(`${base}/api/agent/query`, {
        sessionId,
        investigationId,
        message: "Continue",
      });
      assert.equal(t2.status, 200);
      assert.equal(t2.body.investigationId, investigationId);
      assert.equal(t2.body.toolCallsExecuted, 2);

      // 6. sessionId + newInvestigation: true -> fresh investigation with fresh 0/8 budget
      const t3 = await postJson(`${base}/api/agent/query`, {
        sessionId,
        newInvestigation: true,
        message: "New investigation",
      });
      assert.equal(t3.status, 200);
      assert.notEqual(t3.body.investigationId, investigationId);
      assert.equal(t3.body.toolCallsExecuted, 0);
      assert.equal(store.requireInvestigation(sessionId, investigationId).toolCallsExecuted, 2);
    });
  });

  it("preserves targetSegment on proposal, fails approval with 409 when segment count changes, and keeps explicit_assumption when omitted", async () => {
    const store = new SessionStore();
    const gemini = makeMockGemini([
      ...validateTurn("CAMP-SEG", 10),
      // Proposal WITHOUT targetSegment -> explicit_assumption
      {
        candidateContent: {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "fc_noseg",
                name: "validateCampaign",
                args: {
                  campaignId: "CAMP-NOSEG",
                  assumptions: { ...validAssumptions, eligibleCustomerCount: 15 },
                },
              },
            },
          ],
        },
        functionCalls: [
          {
            id: "fc_noseg",
            name: "validateCampaign",
            args: {
              campaignId: "CAMP-NOSEG",
              assumptions: { ...validAssumptions, eligibleCustomerCount: 15 },
            },
          },
        ],
      },
      { candidateContent: { role: "model", parts: [{ text: "No seg ok." }] }, text: "No seg ok.", functionCalls: [] },
    ]);

    let segSessionId;
    let segProposalId;

    await withServer({ geminiClient: gemini, sessionStore: store }, async (base) => {
      const qSeg = await postJson(`${base}/api/agent/query`, { message: "Propose with segment" });
      assert.equal(qSeg.status, 200);
      assert.equal(qSeg.body.proposal.targetSegment, "recently_inactive_high_ticket");
      segSessionId = qSeg.body.sessionId;
      segProposalId = qSeg.body.proposal.proposalId;

      const qNoSeg = await postJson(`${base}/api/agent/query`, {
        sessionId: segSessionId,
        newInvestigation: true,
        message: "Propose without segment",
      });
      assert.equal(qNoSeg.status, 200);
      assert.equal(qNoSeg.body.proposal.targetSegment, undefined);
      assert.equal(qNoSeg.body.proposal.validation.eligibleCustomerCountSource, "explicit_assumption");

      const appNoSeg = await postJson(`${base}/api/agent/approve`, {
        sessionId: segSessionId,
        proposalId: qNoSeg.body.proposal.proposalId,
      });
      assert.equal(appNoSeg.status, 200);
      assert.equal(appNoSeg.body.proposal.validation.eligibleCustomerCountSource, "explicit_assumption");
    });

    // Re-add the segmented proposal as PENDING_APPROVAL in a fresh temp-data server where
    // recently_inactive_high_ticket count changed (15 -> 16)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dastarkhwan-seg-"));
    try {
      const modifiedCustomers = structuredClone(bundle.customers);
      const modifiedSales = structuredClone(bundle.sales);
      modifiedCustomers.push({
        customer_id: "CUST-EXTRA-1",
        name: "Extra Customer",
        registration_date: "2026-01-10",
        city: "Lahore",
        total_orders: 1,
        favourite_category: "BBQ",
        last_order_date: "2026-11-10",
        customer_status: "recently_inactive",
      });
      modifiedSales.push({
        order_id: "ORD-EXTRA-1",
        customer_id: "CUST-EXTRA-1",
        order_date: "2026-11-10",
        items: [{ item_id: "ITEM-007", quantity: 1, unit_price_pkr: 4200 }],
        channel: "dine_in",
        order_status: "completed",
        total_amount_pkr: 4200,
      });
      fs.writeFileSync(path.join(tmpDir, "customers.json"), JSON.stringify(modifiedCustomers));
      fs.writeFileSync(path.join(tmpDir, "menu.json"), JSON.stringify(bundle.menu));
      fs.writeFileSync(path.join(tmpDir, "sales.json"), JSON.stringify(modifiedSales));
      fs.writeFileSync(path.join(tmpDir, "campaign_rules.json"), JSON.stringify(bundle.campaignRules));

      // Make sure the segmented proposal is still PENDING_APPROVAL
      const segProposal = store.requireSession(segSessionId).proposals.get(segProposalId);
      segProposal.status = "PENDING_APPROVAL";
      delete segProposal.decidedAt;
      delete segProposal.invalidationReason;

      await withServer({ dataDir: tmpDir, geminiClient: gemini, sessionStore: store }, async (base) => {
        const appSeg = await postJson(`${base}/api/agent/approve`, {
          sessionId: segSessionId,
          proposalId: segProposalId,
        });
        assert.equal(appSeg.status, 409);
        assert.equal(appSeg.body.proposal.status, "INVALIDATED");
        assert.ok(appSeg.body.error.violations.some((v) => v.code === "SEGMENT_COUNT_MISMATCH"));
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
