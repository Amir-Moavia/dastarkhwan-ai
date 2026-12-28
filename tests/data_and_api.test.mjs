import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { loadDatasets } from "../backend/dist/services/dataService.js";
import {
  validateCampaignRules,
  validateSales,
} from "../backend/dist/validation/validateData.js";
import { createApp } from "../backend/dist/app.js";

describe("Synthetic Dataset & Validation", () => {
  it("loads and validates all datasets cleanly", () => {
    const bundle = loadDatasets();
    assert.equal(bundle.customers.length, 100);
    assert.equal(bundle.menu.length, 18);
    assert.equal(bundle.sales.length, 256);
    assert.equal(bundle.campaignRules.monthly_budget_pkr, 150000);
  });

  it("rejects invalid customer references in sales", () => {
    const bundle = loadDatasets();
    const customerIds = new Set(bundle.customers.map((c) => c.customer_id));
    const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
    const badSales = [
      {
        ...bundle.sales[0],
        order_id: "ORD-BAD-1",
        customer_id: "CUST-9999",
      },
    ];
    assert.throws(
      () => validateSales(badSales, customerIds, menuMap),
      /unknown customer_id/
    );
  });

  it("rejects invalid menu item references in sales", () => {
    const bundle = loadDatasets();
    const customerIds = new Set(bundle.customers.map((c) => c.customer_id));
    const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
    const badSales = [
      {
        ...bundle.sales[0],
        order_id: "ORD-BAD-2",
        items: [{ item_id: "ITEM-9999", quantity: 1, unit_price_pkr: 500 }],
        total_amount_pkr: 500,
      },
    ];
    assert.throws(
      () => validateSales(badSales, customerIds, menuMap),
      /unknown item_id/
    );
  });

  it("rejects mismatched order total_amount_pkr", () => {
    const bundle = loadDatasets();
    const customerIds = new Set(bundle.customers.map((c) => c.customer_id));
    const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
    const badSales = [
      {
        ...bundle.sales[0],
        order_id: "ORD-BAD-3",
        total_amount_pkr: 999999,
      },
    ];
    assert.throws(
      () => validateSales(badSales, customerIds, menuMap),
      /does not match computed total/
    );
  });

  it("rejects invalid campaign constraints", () => {
    assert.throws(
      () =>
        validateCampaignRules({
          monthly_budget_pkr: -100,
          max_discount_pct: 20,
          min_profit_margin_pct: 25,
          allowed_campaign_channels: ["dine_in"],
          excluded_days: [],
        }),
      /monthly_budget_pkr/
    );
  });
});

describe("Backend Read-Only API Endpoints", () => {
  it("serves /api/health, /api/customers, /api/sales, /api/menu, /api/campaign-rules", async () => {
    const app = createApp({
      verifyIdToken: async (token) => {
        if (token !== "test-firebase-id-token") throw new Error("invalid test token");
        return { uid: "test-user", aud: "gdp-event-fts7a2" };
      },
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const health = await fetch(`${base}/api/health`).then((r) => r.json());
      assert.equal(health.status, "ok");

      const headers = { Authorization: "Bearer test-firebase-id-token" };
      const customers = await fetch(`${base}/api/customers`, { headers }).then((r) => r.json());
      assert.equal(customers.count, 100);

      const sales = await fetch(`${base}/api/sales`, { headers }).then((r) => r.json());
      assert.equal(sales.count, 256);

      const menu = await fetch(`${base}/api/menu`, { headers }).then((r) => r.json());
      assert.equal(menu.count, 18);

      const rules = await fetch(`${base}/api/campaign-rules`, { headers }).then((r) => r.json());
      assert.equal(rules.data.max_discount_pct, 20);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
