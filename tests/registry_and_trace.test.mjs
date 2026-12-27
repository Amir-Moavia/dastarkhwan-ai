import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import {
  ExecutionTracer,
  sanitizeArgs,
  sanitizeErrorMessage,
} from "../backend/dist/agent/executionTrace.js";
import {
  executeRegisteredTool,
  getRegisteredTool,
  listRegisteredTools,
} from "../backend/dist/tools/registry.js";

const bundle = loadDatasets();
const validCampaignAssumptions = {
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

describe("Phase 2B — Tool Registry", () => {
  it("registers all six unique tools and allows retrieval", () => {
    const tools = listRegisteredTools();
    assert.equal(tools.length, 6);

    const names = tools.map((t) => t.name);
    assert.equal(new Set(names).size, 6);

    for (const expected of [
      "analyzeSales",
      "segmentCustomers",
      "analyzeCustomer",
      "analyzeMenuPerformance",
      "compareCampaigns",
      "validateCampaign",
    ]) {
      const def = getRegisteredTool(expected);
      assert.ok(def, `Expected tool ${expected} to be registered`);
      assert.ok(def.description.length > 0);
    }

    assert.equal(getRegisteredTool("nonExistentTool"), undefined);
  });

  it("rejects unknown tool names and records an error trace", () => {
    const tracer = new ExecutionTracer();
    const res = executeRegisteredTool("dropDatabase", bundle, { foo: "bar" }, tracer);
    assert.equal(res.ok, false);
    assert.equal(res.error.code, "UNKNOWN_TOOL");
    assert.equal(res.trace.status, "error");
    assert.equal(res.trace.toolName, "dropDatabase");
    assert.equal(tracer.getTraces().length, 1);
  });
});

describe("Phase 2B — Runtime Argument Validation", () => {
  it("accepts valid arguments and preserves deterministic tool output", () => {
    const tracer = new ExecutionTracer();
    const res = executeRegisteredTool(
      "analyzeSales",
      bundle,
      {
        baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
        currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
        dayType: "weekend",
      },
      tracer
    );
    assert.equal(res.ok, true);
    assert.equal(res.data.baseline.completedRevenuePkr, 336300);
    assert.equal(res.data.current.completedRevenuePkr, 269040);
    assert.equal(res.data.deltaRevenuePct, -20);
    assert.equal(res.trace.status, "success");
    assert.ok(typeof res.trace.durationMs === "number" && res.trace.durationMs >= 0);
    assert.ok(Array.isArray(res.evidence.orderIds));
    assert.ok(res.trace.resultSummary.includes("-67260"));
  });

  it("rejects missing fields, bad types, unexpected properties, invalid enums, dates, and numeric bounds", () => {
    const tracer = new ExecutionTracer();

    // Missing required field
    const missing = executeRegisteredTool("analyzeCustomer", bundle, {}, tracer);
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, "INVALID_ARGUMENTS");

    // Wrong type
    const badType = executeRegisteredTool("analyzeCustomer", bundle, { customerId: 123 }, tracer);
    assert.equal(badType.ok, false);

    // Unexpected property
    const extraProp = executeRegisteredTool(
      "analyzeCustomer",
      bundle,
      { customerId: "CUST-001", unexpected: true },
      tracer
    );
    assert.equal(extraProp.ok, false);

    // Invalid enum
    const badEnum = executeRegisteredTool(
      "analyzeSales",
      bundle,
      {
        baselinePeriod: { startDate: "2026-10-31", endDate: "2026-11-27" },
        currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
        dayType: "holiday",
      },
      tracer
    );
    assert.equal(badEnum.ok, false);

    // Invalid date range
    const badDate = executeRegisteredTool(
      "analyzeSales",
      bundle,
      {
        baselinePeriod: { startDate: "2026-12-10", endDate: "2026-12-01" },
        currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
      },
      tracer
    );
    assert.equal(badDate.ok, false);

    // Invalid numeric boundary
    const badNum = executeRegisteredTool(
      "segmentCustomers",
      bundle,
      { referenceDate: "2026-12-25", frequentMinOrders: 2 },
      tracer
    );
    assert.equal(badNum.ok, false);

    // Malformed nested object
    const badNested = executeRegisteredTool(
      "compareCampaigns",
      bundle,
      { candidates: [{ campaignId: "C1", name: "Test", assumptions: "not-an-object" }] },
      tracer
    );
    assert.equal(badNested.ok, false);

    // All 7 failures recorded without erasing earlier traces
    assert.equal(tracer.getTraces().length, 7);
    assert.ok(tracer.getTraces().every((t) => t.status === "error"));
  });
});

describe("Phase 2B — Execution Tracing & Sanitization", () => {
  it("records execution exceptions and preserves previous traces", () => {
    const tracer = new ExecutionTracer();

    const first = executeRegisteredTool(
      "analyzeCustomer",
      bundle,
      { customerId: "CUST-001" },
      tracer
    );
    assert.equal(first.ok, true);

    const second = executeRegisteredTool(
      "analyzeCustomer",
      bundle,
      { customerId: "CUST-DOES-NOT-EXIST" },
      tracer
    );
    assert.equal(second.ok, false);
    assert.equal(second.trace.status, "error");
    assert.ok(second.trace.error.includes("not found"));

    const traces = tracer.getTraces();
    assert.equal(traces.length, 2);
    assert.equal(traces[0].status, "success");
    assert.equal(traces[1].status, "error");
    assert.ok(traces[0].traceId.startsWith("tr_"));
    assert.ok(traces[1].traceId.startsWith("tr_"));
    assert.notEqual(traces[0].traceId, traces[1].traceId);
  });

  it("redacts sensitive keys and never exposes secrets in traces", () => {
    const sanitized = sanitizeArgs({
      customerId: "CUST-001",
      GEMINI_API_KEY: "super-secret-value",
      nested: {
        authToken: "tok_123",
        password: "pw",
        safe: "ok",
      },
    });
    assert.equal(sanitized.customerId, "CUST-001");
    assert.equal(sanitized.GEMINI_API_KEY, "[REDACTED]");
    assert.equal(sanitized.nested.authToken, "[REDACTED]");
    assert.equal(sanitized.nested.password, "[REDACTED]");
    assert.equal(sanitized.nested.safe, "ok");

    const tracer = new ExecutionTracer();
    const res = executeRegisteredTool(
      "analyzeCustomer",
      bundle,
      { customerId: "CUST-001", GEMINI_API_KEY: "never-leak-this" },
      tracer
    );
    assert.equal(res.ok, false);
    assert.equal(res.trace.sanitizedArgs.GEMINI_API_KEY, "[REDACTED]");
    assert.ok(!JSON.stringify(res.trace).includes("never-leak-this"));

    // Sanitize secrets & filesystem paths in error messages (incl. hyphenated keys & quoted values)
    const cleaned = sanitizeErrorMessage(
      'Failed reading /home/amir-moavia/secret/.env with AIzaSyDummySecretKey12345, x-api-key="my secret key", token=abc123 Bearer eyJhbGciOiJIUzI1NiJ9'
    );
    assert.ok(!cleaned.includes("/home/amir-moavia"));
    assert.ok(!cleaned.includes("AIzaSyDummySecretKey12345"));
    assert.ok(!cleaned.includes("my secret key"));
    assert.ok(!cleaned.includes("abc123"));
    assert.ok(!cleaned.includes("eyJhbGciOiJIUzI1NiJ9"));
    assert.ok(cleaned.includes("[PATH_REDACTED]"));
    assert.ok(cleaned.includes("[REDACTED]"));

    // Unknown tool error is sanitized before returning to callers as well as in trace
    const unknownSecret = executeRegisteredTool("bad-tool AIzaSySecretKey9999999", bundle, {}, tracer);
    assert.equal(unknownSecret.ok, false);
    assert.ok(!unknownSecret.error.message.includes("AIzaSySecretKey9999999"));
    assert.ok(!unknownSecret.trace.error.includes("AIzaSySecretKey9999999"));

    // sanitizeArgs enforces string, array, and object property count limits without mutating input
    const longStr = "x".repeat(600);
    const longArr = Array.from({ length: 60 }, (_, i) => i);
    const wideObj = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]));
    const limited = sanitizeArgs({ longStr, longArr, wideObj });
    assert.ok(limited.longStr.includes("[TRUNCATED]"));
    assert.equal(limited.longArr.length, 51);
    assert.equal(limited.wideObj["[truncatedKeys]"], 10);
    assert.equal(longStr.length, 600);
    assert.equal(longArr.length, 60);
  });

  it("returns deep defensive copies from getTraces() and validates nested campaign args", () => {
    const tracer = new ExecutionTracer();

    // Valid compareCampaigns (2 candidates required) & validateCampaign via registry
    const simOk = executeRegisteredTool(
      "compareCampaigns",
      bundle,
      {
        candidates: [
          {
            campaignId: "REG-SIM",
            name: "Valid Winback",
            targetSegment: "recently_inactive_high_ticket",
            assumptions: validCampaignAssumptions,
          },
          {
            campaignId: "REG-SIM-2",
            name: "Alt Offer",
            targetSegment: "recently_inactive_high_ticket",
            assumptions: { ...validCampaignAssumptions, discountPct: 15 },
          },
        ],
      },
      tracer
    );
    assert.equal(simOk.ok, true);

    // Single candidate rejected in registry compareCampaigns
    const oneCand = executeRegisteredTool(
      "compareCampaigns",
      bundle,
      {
        candidates: [
          {
            campaignId: "ONLY-ONE",
            name: "Single",
            assumptions: validCampaignAssumptions,
          },
        ],
      },
      tracer
    );
    assert.equal(oneCand.ok, false);
    assert.equal(oneCand.error.code, "INVALID_ARGUMENTS");

    const valOk = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "REG-VAL",
        targetSegment: "recently_inactive_high_ticket",
        assumptions: validCampaignAssumptions,
        campaignRules: bundle.campaignRules,
      },
      tracer
    );
    assert.equal(valOk.ok, true);

    // Mutate returned traces and prove stored history is untouched
    const snapshot = tracer.getTraces();
    snapshot[0].sanitizedArgs.candidates[0].name = "MUTATED";
    snapshot[0].evidence.itemIds.push("MUTATED-ITEM");
    const freshSnapshot = tracer.getTraces();
    assert.equal(freshSnapshot[0].sanitizedArgs.candidates[0].name, "Valid Winback");
    assert.ok(!freshSnapshot[0].evidence.itemIds.includes("MUTATED-ITEM"));

    // Invalid validateCampaign targetSegment
    const badSeg = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "BAD-SEG",
        targetSegment: "bogus_segment",
        assumptions: validCampaignAssumptions,
        campaignRules: bundle.campaignRules,
      },
      tracer
    );
    assert.equal(badSeg.ok, false);
    assert.equal(badSeg.error.code, "INVALID_ARGUMENTS");

    // Invalid nested compareCampaigns assumptions
    const badSimAssump = executeRegisteredTool(
      "compareCampaigns",
      bundle,
      {
        candidates: [
          {
            campaignId: "BAD-ASSUMP",
            name: "Bad",
            assumptions: { ...validCampaignAssumptions, discountPct: 150 },
          },
        ],
      },
      tracer
    );
    assert.equal(badSimAssump.ok, false);
    assert.equal(badSimAssump.error.code, "INVALID_ARGUMENTS");

    // Invalid nested validateCampaign assumptions
    const badValAssump = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "BAD-VAL-ASSUMP",
        assumptions: { ...validCampaignAssumptions, channel: "whatsapp" },
        campaignRules: bundle.campaignRules,
      },
      tracer
    );
    assert.equal(badValAssump.ok, false);
    assert.equal(badValAssump.error.code, "INVALID_ARGUMENTS");

    // Invalid campaignRules (negative budget, invalid weekday, non-array channels)
    const badRules = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "BAD-RULES",
        assumptions: validCampaignAssumptions,
        campaignRules: { ...bundle.campaignRules, monthly_budget_pkr: -50 },
      },
      tracer
    );
    assert.equal(badRules.ok, false);
    assert.equal(badRules.error.code, "INVALID_ARGUMENTS");

    const badWeekday = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "BAD-WEEKDAY",
        assumptions: validCampaignAssumptions,
        campaignRules: { ...bundle.campaignRules, excluded_days: ["Funday"] },
      },
      tracer
    );
    assert.equal(badWeekday.ok, false);
    assert.equal(badWeekday.error.code, "INVALID_ARGUMENTS");

    const badChannelsType = executeRegisteredTool(
      "validateCampaign",
      bundle,
      {
        campaignId: "BAD-CHAN-TYPE",
        assumptions: validCampaignAssumptions,
        campaignRules: { ...bundle.campaignRules, allowed_campaign_channels: "dine_in" },
      },
      tracer
    );
    assert.equal(badChannelsType.ok, false);
    assert.equal(badChannelsType.error.code, "INVALID_ARGUMENTS");

    // Non-string date-range field
    const nonStringDate = executeRegisteredTool(
      "analyzeSales",
      bundle,
      {
        baselinePeriod: { startDate: 20261031, endDate: "2026-11-27" },
        currentPeriod: { startDate: "2026-11-28", endDate: "2026-12-25" },
      },
      tracer
    );
    assert.equal(nonStringDate.ok, false);
    assert.equal(nonStringDate.error.code, "INVALID_ARGUMENTS");
    assert.ok(nonStringDate.error.message.includes("must be a string"));

    // Execution error (valid args, unknown customer in dataset) returns EXECUTION_ERROR
    const execErr = executeRegisteredTool(
      "analyzeCustomer",
      bundle,
      { customerId: "CUST-MISSING" },
      tracer
    );
    assert.equal(execErr.ok, false);
    assert.equal(execErr.error.code, "EXECUTION_ERROR");
  });
});
