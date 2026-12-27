# Test Plan: Dastarkhwan AI

All automated tests use **Node.js built-in test runner (`node --test`)** to avoid unnecessary test-framework dependencies while keeping fast, TypeScript-compiled verification.

## 1. Phase 1 Tests (Implemented in `tests/data_and_api.test.mjs`)
- **Dataset Validation:** Verify `loadDatasets()` loads 100 customers, 18 menu items, 256 sales orders, and valid `campaign_rules.json` with zero silent repairs.
- **Referential Integrity & Totals:** Reject unknown `customer_id`, unknown `item_id`, mismatched `total_amount_pkr`, and invalid `CampaignRules`.
- **Read-Only API Endpoints:** Verify `GET /api/health`, `GET /api/customers`, `GET /api/sales`, `GET /api/menu`, and `GET /api/campaign-rules` return expected counts and schemas.

## 2. Phase 1 Synthetic Scenario Truth (Verified)
- **Baseline Period (Weeks 1–4):** `2026-10-31` to `2026-11-27` (8 weekend days). Completed weekend revenue = **PKR 336,300**.
- **Current Period (Weeks 5–8):** `2026-11-28` to `2026-12-25` (8 weekend days). Completed weekend revenue = **PKR 269,040**.
- **Verifiable Decline:** **PKR 67,260**, exactly **20.00%**.
- **Underlying Cause:** `CUST-001` through `CUST-018` stopped generating weekend `dine_in` revenue in Weeks 5–8 (18 orders / PKR 67,260 in Weeks 1–4 -> 0 orders / PKR 0 in Weeks 5–8).
  - **Ticket Distinction:** Do **not** describe all 18 as high-value: `CUST-001` through `CUST-015` spent **PKR 4,440** each, whereas `CUST-016` through `CUST-018` spent **PKR 220** each.
- **Misleading Correlation:** 12 `cancelled` weekend `delivery` orders appear in Weeks 5–8 (PKR 24,000 potential value vs. 0 in Weeks 1–4). This is a real operational issue, **not** the cause of the completed-revenue decline.

## 3. Planned Phase 2 Tests
### 3.1 Deterministic Tool & Calculation Tests
- **Sales Calculations (`analyzeSales`):** Verify period-over-period totals, weekend/weekday filtering, channel breakdowns, and AOV.
- **Deterministic Segmentation (`segmentCustomers`):** Verify explicit `referenceDate` reproducibility, `sales.json` as source of truth (ignoring metadata overrides), `never_purchased` placement (including cancelled-only customers who must never be `recently_inactive_*`), reconciliation of customer counts (100) and spend, that 1-order customers are never labeled `frequent`, and that `CUST-016`–`CUST-018` are never labeled high-value.
- **Customer Analysis (`analyzeCustomer`):** Verify single-customer order history, spend, and unknown-ID error handling.
- **Menu Profitability (`analyzeMenuPerformance`):** Verify item/category units sold, revenue, food cost, contribution profit, and contribution margin (%).
- **Campaign Financial Calculations (`compareCampaigns`):** Verify explicit campaign assumptions, gross revenue, discount cost, discounted revenue, food cost, contribution profit, contribution margin (%), and explicit zero-denominator handling.
- **Constraint Enforcement (`validateCampaign`):** Verify independent recalculation from original data + assumptions (never trusting Gemini/client-submitted financials) and rejection when cumulative session discount spend exceeds `monthly_budget_pkr`, or when `max_discount_pct`, `min_profit_margin_pct`, `allowed_campaign_channels`, or `excluded_days` are violated.

### 3.2 Orchestration, Approval & Error Handling Tests
- **Gemini Tool Calling (Mocked):** Verify multi-step tool loop using mocked `@google/genai` responses.
- **Eight-Call Limit:** Verify orchestrator halts cleanly when a turn reaches 8 tool executions across all Gemini iterations.
- **Invalid Tool Names & Arguments:** Verify Tool Registry rejects unknown tool names and malformed arguments before execution.
- **Evidence Consistency:** Verify tool-call traces capture `toolName`, `args`, `status`, `durationMs`, and `result`, and proposals record their assumptions and validation results.
- **Approval & Rejection Lifecycle:** Verify `PROPOSED -> PENDING_APPROVAL -> APPROVED | REJECTED`, `sessionId` + `proposalId` matching, mandatory rejection feedback, cumulative session budget tracking across approvals, and that rejected proposals cannot be approved afterward.
- **Constraint Updates (`POST /api/agent/constraints`):** Verify separate constraint-update endpoint validates `CampaignRules`, leaves `data/campaign_rules.json` unchanged, revalidates any pending proposal, and issues a revised proposal requiring fresh approval when assumptions or financials change.
- **Insufficient Evidence:** Verify agent reports missing data gaps without fabricating numbers.
- **Gemini Failures & Invalid Requests:** Verify graceful HTTP error handling on Gemini API failures and malformed client payloads.
