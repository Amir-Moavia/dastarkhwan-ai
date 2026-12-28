import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const campaignsSource = await readFile(
  new URL("../src/pages/Campaigns.tsx", import.meta.url),
  "utf8"
);

test("numeric constraint inputs capture currentTarget.value before state updaters", () => {
  for (const field of ["monthly_budget_pkr", "max_discount_pct", "min_profit_margin_pct"]) {
    const safeHandler = new RegExp(
      `value=\\{rulesDraft\\.${field}\\}[\\s\\S]*?onChange=\\{\\(event\\) => \\{\\s*const value = event\\.currentTarget\\.value;\\s*setRulesDraft\\(\\(current\\) => \\(\\{ \\.\\.\\.current, ${field}: value \\}\\)\\);\\s*\\}\\}`
    );
    assert.match(campaignsSource, safeHandler, `${field} must capture its value synchronously`);
  }

  assert.doesNotMatch(
    campaignsSource,
    /setRulesDraft\s*\(\s*\(current\)\s*=>[^;]*event\.currentTarget\.value/s
  );
});

test("rejection feedback input captures its value before the state updater", () => {
  assert.match(
    campaignsSource,
    /const value = event\.currentTarget\.value;\s*setFeedbackByProposal\(\(current\) => \(\{[\s\S]*?\[proposal\.proposalId\]: value/
  );
  assert.doesNotMatch(
    campaignsSource,
    /setFeedbackByProposal\s*\(\s*\(current\)\s*=>[^;]*event\.currentTarget\.value/s
  );
});
