import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const sourceRoot = new URL("../src/", import.meta.url).pathname;

async function loadBundle(entry) {
  const result = await build({
    entryPoints: [`${sourceRoot}${entry}`],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

const api = await loadBundle("services/api.ts");
api.configureApiIdTokenProvider(async () => "test-firebase-id-token");
const { createLatestRequestGuard } = await loadBundle("utils/latestRequestGuard.ts");
const appSource = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");

const endpointCases = [
  ["customers", api.fetchCustomers, "/api/customers", { count: 1, data: [{ customer_id: "C-1" }] }, [{ customer_id: "C-1" }]],
  ["sales", api.fetchSales, "/api/sales", { count: 1, data: [{ order_id: "O-1" }] }, [{ order_id: "O-1" }]],
  ["menu", api.fetchMenu, "/api/menu", { count: 1, data: [{ item_id: "M-1" }] }, [{ item_id: "M-1" }]],
  ["campaign rules", api.fetchCampaignRules, "/api/campaign-rules", { data: { monthly_budget_pkr: 1000 } }, { monthly_budget_pkr: 1000 }],
];

async function withFetch(mock, callback) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await callback();
  } finally {
    globalThis.fetch = previous;
  }
}

test("all independent dashboard endpoint loaders return their existing response data", async () => {
  const requested = [];
  await withFetch(async (url) => {
    requested.push(url);
    const endpoint = endpointCases.find(([, , path]) => path === url);
    return new Response(JSON.stringify(endpoint[3]), { status: 200 });
  }, async () => {
    for (const [, loader, path, , expected] of endpointCases) {
      assert.deepEqual(await loader(), expected);
      assert.equal(requested.at(-1), path);
    }
  });
  assert.equal(requested.length, 4);
});

for (const [name, failedLoader, failedPath] of endpointCases) {
  test(`${name} failure does not reject the other independent endpoint requests`, async () => {
    await withFetch(async (url) => {
      if (url === failedPath) {
        return new Response(JSON.stringify({ error: `${name} unavailable` }), { status: 503 });
      }
      const endpoint = endpointCases.find(([, , path]) => path === url);
      return new Response(JSON.stringify(endpoint[3]), { status: 200 });
    }, async () => {
      const results = await Promise.allSettled(endpointCases.map(([, loader]) => loader()));
      assert.equal(results.filter((result) => result.status === "rejected").length, 1);
      assert.equal(results[endpointCases.findIndex(([, loader]) => loader === failedLoader)].status, "rejected");
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 3);
    });
  });
}

test("a failed endpoint loader can be retried without refetching successful endpoints", async () => {
  let customersRequests = 0;
  let salesRequests = 0;
  await withFetch(async (url) => {
    if (url === "/api/customers") {
      customersRequests += 1;
      return customersRequests === 1
        ? new Response(JSON.stringify({ error: "temporarily unavailable" }), { status: 503 })
        : new Response(JSON.stringify({ count: 0, data: [] }), { status: 200 });
    }
    salesRequests += 1;
    return new Response(JSON.stringify({ count: 1, data: [{ order_id: "O-1" }] }), { status: 200 });
  }, async () => {
    const sales = await api.fetchSales();
    await assert.rejects(api.fetchCustomers());
    assert.deepEqual(await api.fetchCustomers(), []);
    assert.deepEqual(sales, [{ order_id: "O-1" }]);
  });
  assert.equal(customersRequests, 2);
  assert.equal(salesRequests, 1);
});

test("Investigation and Campaigns render independently of unrelated dashboard resources", () => {
  assert.match(appSource, /page === "AI Investigation" && <Investigation \/>/);
  assert.match(appSource, /page === "Campaigns"[\s\S]*?<Campaigns campaignRules=\{campaignRules\.data \?\? undefined\}/);
  assert.doesNotMatch(appSource, /\{data &&/);
  assert.match(appSource, /page === "Sales Analysis"[\s\S]*?sales\.data && <Sales/);
  assert.match(appSource, /page === "Customers"[\s\S]*?customersReady && <Customers/);
  assert.match(appSource, /page === "Menu Performance"[\s\S]*?menuReady && <MenuPerformance/);
  assert.match(appSource, /update\(\(current\) => \(\{\s*\.\.\.current,\s*loading: false,\s*error:/);
});

test("newer retry versions make older endpoint responses stale", () => {
  const guard = createLatestRequestGuard();
  const older = guard.begin("sales");
  const newer = guard.begin("sales");
  assert.equal(guard.isCurrent("sales", older), false);
  assert.equal(guard.isCurrent("sales", newer), true);
  const unrelated = guard.begin("menu");
  assert.equal(guard.isCurrent("sales", newer), true);
  assert.equal(guard.isCurrent("menu", unrelated), true);
  assert.match(appSource, /requestGuard\.current\.isCurrent\(key, version\)/);
  assert.match(appSource, /controllers\.current\[key\]\?\.abort\(\)/);
});
