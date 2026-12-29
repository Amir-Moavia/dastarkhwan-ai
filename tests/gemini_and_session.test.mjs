import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GeminiClientError,
  GoogleGeminiClient,
  normalizeGeminiError,
  parseGenerateContentResponse,
} from "../backend/dist/agent/geminiClient.js";
import {
  SessionStore,
  SessionStoreError,
  trimConversationHistory,
} from "../backend/dist/agent/sessionStore.js";

const baseRules = {
  monthly_budget_pkr: 150000,
  max_discount_pct: 20,
  min_profit_margin_pct: 25,
  allowed_campaign_channels: ["dine_in", "takeaway", "delivery"],
  excluded_days: ["Friday"],
};

function makeProposal(proposalId, investigationId, status) {
  return {
    proposalId,
    campaignId: "CAMP-1",
    investigationId,
    status,
    executed: false,
    createdAt: "2026-12-27T00:00:00.000Z",
    assumptions: {
      eligibleCustomerCount: 15,
      expectedRedemptionRate: 0.4,
      discountPct: 10,
      discountScope: { type: "full_basket", basketItems: [{ item_id: "ITEM-007", quantity: 1 }] },
      channel: "dine_in",
      scheduledDays: ["Saturday", "Sunday"],
      referenceDate: "2026-12-25",
    },
    validation: {
      campaignId: "CAMP-1",
      valid: true,
      eligibleCustomerCountSource: "verified_segment",
      checks: [],
      violations: [],
      recalculatedFinancials: {
        derivedRedemptionCount: 6,
        grossRevenuePkr: 25200,
        eligibleGrossRevenuePkr: 25200,
        discountExpenditurePkr: 2520,
        discountedRevenuePkr: 22680,
        foodCostPkr: 11100,
        contributionProfitPkr: 11580,
        contributionMarginPct: 51.06,
        zeroDenominatorFlagged: false,
      },
      assumptionsUsed: {},
      remainingBudgetBeforePkr: 150000,
      remainingBudgetAfterPkr: 147480,
      evidence: {},
    },
    rulesSnapshot: baseRules,
    sessionApprovedSpendAtCreationPkr: 0,
  };
}

describe("Phase 2C Stage 2 — GeminiClient", () => {
  function makeClientWithSdkResponses(responses, options = {}) {
    const client = new GoogleGeminiClient({
      apiKey: "test-key-not-used-for-network",
      retryBaseDelayMs: 1,
      random: () => 0,
      ...options,
    });
    let index = 0;
    client.sdk.models.generateContent = async () => {
      const response = responses[index++];
      if (typeof response === "function") return response();
      if (response instanceof Error) throw response;
      return response;
    };
    return { client, get requestCount() { return index; } };
  }

  const successfulResponse = {
    candidates: [{ content: { role: "model", parts: [{ text: "ready" }] } }],
    text: "ready",
  };

  it("makes exactly one provider request when the first attempt succeeds", async () => {
    const mock = makeClientWithSdkResponses([successfulResponse]);
    const result = await mock.client.generateContent({ contents: [] });
    assert.equal(result.text, "ready");
    assert.equal(mock.requestCount, 1);
  });

  it("retries one 503 and succeeds on the second provider request", async () => {
    const mock = makeClientWithSdkResponses([
      Object.assign(new Error("UNAVAILABLE"), { status: 503 }),
      successfulResponse,
    ]);
    const result = await mock.client.generateContent({ contents: [] });
    assert.equal(result.text, "ready");
    assert.equal(mock.requestCount, 2);
  });

  it("stops after three total attempts when 503 persists", async () => {
    const unavailable = () => Object.assign(new Error("UNAVAILABLE"), { status: 503 });
    const mock = makeClientWithSdkResponses([unavailable(), unavailable(), unavailable(), successfulResponse]);
    await assert.rejects(
      mock.client.generateContent({ contents: [] }),
      (err) => err instanceof GeminiClientError && err.code === "GEMINI_API_ERROR"
    );
    assert.equal(mock.requestCount, 3);
  });

  it("does not retry non-503 provider errors", async () => {
    const mock = makeClientWithSdkResponses([
      Object.assign(new Error("Bad request"), { status: 400 }),
      successfulResponse,
    ]);
    await assert.rejects(mock.client.generateContent({ contents: [] }));
    assert.equal(mock.requestCount, 1);
  });

  it("uses one overall timeout across attempts and stops during backoff", async () => {
    const mock = makeClientWithSdkResponses(
      [Object.assign(new Error("UNAVAILABLE"), { status: 503 }), successfulResponse],
      { timeoutMs: 20, retryBaseDelayMs: 100 }
    );
    await assert.rejects(
      mock.client.generateContent({ contents: [] }),
      (err) => err instanceof GeminiClientError && err.code === "GEMINI_TIMEOUT"
    );
    assert.equal(mock.requestCount, 1);
  });

  it("does not continue retrying after the caller aborts during backoff", async () => {
    const mock = makeClientWithSdkResponses(
      [Object.assign(new Error("UNAVAILABLE"), { status: 503 }), successfulResponse],
      { timeoutMs: 1000, retryBaseDelayMs: 100 }
    );
    const abortController = new AbortController();
    const pending = mock.client.generateContent({ contents: [], signal: abortController.signal });
    setTimeout(() => abortController.abort(), 10);
    await assert.rejects(pending, (err) => err instanceof GeminiClientError && err.code === "GEMINI_TIMEOUT");
    assert.equal(mock.requestCount, 1);
  });

  it("throws GEMINI_NOT_CONFIGURED (503) when GEMINI_API_KEY is missing", async () => {
    const client = new GoogleGeminiClient({ apiKey: "" });
    await assert.rejects(
      () => client.generateContent({ contents: [{ role: "user", parts: [{ text: "hi" }] }] }),
      (err) => err instanceof GeminiClientError && err.code === "GEMINI_NOT_CONFIGURED" && err.httpStatus === 503
    );
  });

  it("normalizes timeout, quota 429, and secret-bearing errors safely", () => {
    const timeoutErr = normalizeGeminiError(new Error("The operation was aborted"), true);
    assert.equal(timeoutErr.code, "GEMINI_TIMEOUT");
    assert.equal(timeoutErr.httpStatus, 502);

    const quotaErr = normalizeGeminiError({ status: 429, message: "RESOURCE_EXHAUSTED" });
    assert.equal(quotaErr.code, "GEMINI_QUOTA_EXCEEDED");
    assert.equal(quotaErr.httpStatus, 429);

    const secretErr = normalizeGeminiError(new Error("Failed with AIzaSySuperSecretKey12345"));
    assert.equal(secretErr.code, "GEMINI_API_ERROR");
    assert.ok(!secretErr.message.includes("AIzaSySuperSecretKey12345"));
    assert.ok(secretErr.message.includes("[REDACTED]"));
  });

  it("rejects empty, safety-blocked, and malformed function-call responses", () => {
    assert.throws(
      () => parseGenerateContentResponse({ candidates: [] }),
      (err) => err.code === "GEMINI_MALFORMED_RESPONSE"
    );

    assert.throws(
      () =>
        parseGenerateContentResponse({
          promptFeedback: { blockReason: "SAFETY" },
        }),
      (err) => err.code === "GEMINI_SAFETY_BLOCKED"
    );

    assert.throws(
      () =>
        parseGenerateContentResponse({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "", args: {} } }],
              },
            },
          ],
        }),
      (err) => err.code === "GEMINI_MALFORMED_FUNCTION_CALL"
    );

    const ok = parseGenerateContentResponse({
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ functionCall: { id: "fc_1", name: "analyzeSales", args: {} } }],
          },
        },
      ],
    });
    assert.equal(ok.functionCalls.length, 1);
    assert.equal(ok.functionCalls[0].id, "fc_1");
    assert.equal(ok.functionCalls[0].name, "analyzeSales");
  });
});

describe("Phase 2C Stage 2 — SessionStore", () => {
  it("requires an owner UID and returns indistinguishable not-found errors for another owner", () => {
    const store = new SessionStore();
    assert.throws(() => store.createSession("", baseRules), /Firebase owner UID is required/);
    const owned = store.createSession("user-A", baseRules);
    assert.equal(store.requireSessionForOwner(owned.sessionId, "user-A").ownerUid, "user-A");

    let wrongOwnerError;
    let missingSessionError;
    assert.throws(
      () => store.requireSessionForOwner(owned.sessionId, "user-B"),
      (error) => { wrongOwnerError = error; return error instanceof SessionStoreError; }
    );
    assert.throws(
      () => store.requireSessionForOwner("sess-does-not-exist", "user-B"),
      (error) => { missingSessionError = error; return error instanceof SessionStoreError; }
    );
    assert.equal(wrongOwnerError.httpStatus, 404);
    assert.equal(missingSessionError.httpStatus, 404);
    assert.equal(wrongOwnerError.code, "SESSION_NOT_FOUND_OR_EXPIRED");
    assert.equal(missingSessionError.code, "SESSION_NOT_FOUND_OR_EXPIRED");
    assert.equal(wrongOwnerError.message, missingSessionError.message);
  });

  it("persists 8-call budget per investigation, resets for new investigation, and shares approved spend", () => {
    const store = new SessionStore();
    const session = store.createSession("test-owner", baseRules);
    const inv1 = store.createInvestigation(session.sessionId);

    const traceStub = {
      traceId: "tr_1",
      toolName: "analyzeSales",
      status: "error",
      startedAt: "2026-12-27T00:00:00.000Z",
      completedAt: "2026-12-27T00:00:00.001Z",
      durationMs: 1,
      sanitizedArgs: {},
      error: "failed",
    };

    for (let i = 0; i < 8; i++) {
      store.recordToolAttempt(session.sessionId, inv1.investigationId, traceStub, {});
    }
    assert.equal(inv1.toolCallsExecuted, 8);
    assert.equal(inv1.status, "tool_limit_reached");

    assert.throws(
      () => store.recordToolAttempt(session.sessionId, inv1.investigationId, traceStub, {}),
      (err) => err instanceof SessionStoreError && err.code === "INVESTIGATION_TOOL_LIMIT_REACHED" && err.httpStatus === 409
    );

    // Approved spend persists across investigations in the same session
    store.recordApprovedDiscountSpend(session.sessionId, 2520);
    const inv2 = store.createInvestigation(session.sessionId);
    assert.equal(inv2.toolCallsExecuted, 0);
    assert.equal(inv2.status, "active");

    const budget = store.getBudgetScope(session.sessionId);
    assert.equal(budget.scope, "session_in_memory_only");
    assert.equal(budget.sessionApprovedDiscountSpendPkr, 2520);
    assert.ok(budget.note.includes("not restaurant-wide"));
  });

  it("expires sessions after 30 minutes and enforces safe eviction / SESSION_CAPACITY_REACHED", () => {
    let clock = 1_000_000;
    const store = new SessionStore({ ttlMs: 30 * 60 * 1000, maxSessions: 100, now: () => clock });

    const s1 = store.createSession("test-owner", baseRules);
    clock += 31 * 60 * 1000;
    assert.equal(store.getSession(s1.sessionId), undefined);

    // Fill all 100 slots with protected sessions (PENDING_APPROVAL, APPROVED, REJECTED)
    const protectedStatuses = ["PENDING_APPROVAL", "APPROVED", "REJECTED"];
    for (let i = 0; i < 100; i++) {
      const s = store.createSession("test-owner", baseRules);
      const inv = store.createInvestigation(s.sessionId);
      store.storeProposal(s.sessionId, makeProposal(`P-${i}`, inv.investigationId, protectedStatuses[i % 3]));
    }
    assert.equal(store.size, 100);

    // 101st session must fail with 503 SESSION_CAPACITY_REACHED instead of evicting protected history
    assert.throws(
      () => store.createSession("test-owner", baseRules),
      (err) => err instanceof SessionStoreError && err.code === "SESSION_CAPACITY_REACHED" && err.httpStatus === 503
    );
    assert.equal(store.size, 100);
  });

  it("handles multiple function calls/responses, missing IDs, unmatched responses, and preserves order within max 40 turns", () => {
    const history = [];
    for (let i = 0; i < 25; i++) {
      history.push({ role: "user", parts: [{ text: `question ${i}` }] });
      history.push({ role: "model", parts: [{ text: `answer ${i}` }] });
    }
    const trimmed = trimConversationHistory(history, 40);
    assert.equal(trimmed.length, 40);
    assert.equal(trimmed[0].parts[0].text, "question 5");
    assert.equal(trimmed[39].parts[0].text, "answer 24");

    // Multi-function call exchange that cannot fit is discarded wholly (never split)
    const multiFn = [
      { role: "user", parts: [{ text: "analyze everything" }] },
      {
        role: "model",
        parts: [
          { functionCall: { id: "fc_1", name: "analyzeSales", args: {} } },
          { functionCall: { id: "fc_2", name: "segmentCustomers", args: {} } },
        ],
      },
      {
        role: "user",
        parts: [
          { functionResponse: { id: "fc_1", name: "analyzeSales", response: { output: {} } } },
          { functionResponse: { id: "fc_2", name: "segmentCustomers", response: { output: {} } } },
        ],
      },
      { role: "model", parts: [{ text: "summary" }] },
      { role: "user", parts: [{ text: "follow up" }] },
      { role: "model", parts: [{ text: "reply" }] },
    ];
    // Limit 4 fits only the 2-turn follow up; the 4-turn exchange would be 6 > 4 so it is dropped wholly
    const trimmedMulti = trimConversationHistory(multiFn, 4);
    assert.equal(trimmedMulti.length, 2);
    assert.equal(trimmedMulti[0].parts[0].text, "follow up");
    assert.equal(trimmedMulti[1].parts[0].text, "reply");

    // Limit 6 preserves the full multi-function exchange in original order with IDs intact
    const keptMulti = trimConversationHistory(multiFn, 6);
    assert.equal(keptMulti.length, 6);
    assert.equal(keptMulti[1].parts[0].functionCall.id, "fc_1");
    assert.equal(keptMulti[1].parts[1].functionCall.id, "fc_2");
    assert.equal(keptMulti[2].parts[0].functionResponse.id, "fc_1");
    assert.equal(keptMulti[2].parts[1].functionResponse.id, "fc_2");

    // Missing functionCall id drops the invalid exchange
    const missingId = [
      { role: "user", parts: [{ text: "bad" }] },
      { role: "model", parts: [{ functionCall: { name: "analyzeSales", args: {} } }] },
      { role: "user", parts: [{ functionResponse: { name: "analyzeSales", response: {} } }] },
      { role: "model", parts: [{ text: "nope" }] },
      { role: "user", parts: [{ text: "good" }] },
      { role: "model", parts: [{ text: "ok" }] },
    ];
    const trimmedMissingId = trimConversationHistory(missingId, 40);
    assert.equal(trimmedMissingId.length, 2);
    assert.equal(trimmedMissingId[0].parts[0].text, "good");

    // Unmatched functionResponse drops the invalid exchange
    const unmatchedRes = [
      { role: "user", parts: [{ text: "bad" }] },
      { role: "model", parts: [{ functionCall: { id: "fc_a", name: "analyzeSales", args: {} } }] },
      { role: "user", parts: [{ functionResponse: { id: "fc_wrong", name: "analyzeSales", response: {} } }] },
      { role: "model", parts: [{ text: "nope" }] },
      { role: "user", parts: [{ text: "good" }] },
      { role: "model", parts: [{ text: "ok" }] },
    ];
    const trimmedUnmatched = trimConversationHistory(unmatchedRes, 40);
    assert.equal(trimmedUnmatched.length, 2);
    assert.equal(trimmedUnmatched[0].parts[0].text, "good");
  });

  it("retains expired protected sessions and returns 409 SESSION_EXPIRED_PROTECTED for each protected status", () => {
    for (const status of ["PENDING_APPROVAL", "APPROVED", "REJECTED"]) {
      let clock = 1_000_000;
      const store = new SessionStore({ ttlMs: 30 * 60 * 1000, now: () => clock });
      const s = store.createSession("test-owner", baseRules);
      const inv = store.createInvestigation(s.sessionId);
      store.storeProposal(s.sessionId, makeProposal(`P-${status}`, inv.investigationId, status));

      clock += 31 * 60 * 1000;
      assert.throws(
        () => store.requireSession(s.sessionId),
        (err) =>
          err instanceof SessionStoreError &&
          err.code === "SESSION_EXPIRED_PROTECTED" &&
          err.httpStatus === 409
      );
      // Protected session must NOT be deleted or silently reactivated
      assert.equal(store.size, 1);
      assert.equal(store.getSession(s.sessionId), undefined);
    }
  });
});
