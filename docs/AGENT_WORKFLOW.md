# Agent Workflow: Dastarkhwan AI (Phase 2 Contract)

## 1. Agent Planning & Execution Limits
When a merchant submits a request, the Gemini Orchestrator (`@google/genai`) executes a bounded, traceable investigation:
1. **Understand Intent:** Classify whether the request asks for sales diagnostics, customer segmentation, menu performance, campaign comparison, or revision after rejection.
2. **Tool Selection & Validation:** Gemini selects from the six registered tools. The Tool Registry validates both the **tool name** and **input arguments** before execution.
3. **Execution Limit:** A strict maximum of **8 tool calls per investigation turn** applies across **all tool executions across every Gemini iteration** in a single investigation turn. If the limit is reached, the orchestrator stops tool execution and returns gathered evidence with a clear status.
4. **Reproducibility & Traceability (Implemented in Phase 2B via `registry.ts` & `executionTrace.ts`):** Tools with reference-date semantics (`segmentCustomers`, `compareCampaigns`, `validateCampaign`) require an explicit `referenceDate` argument; date-window tools (`analyzeSales`, `analyzeMenuPerformance`) accept explicit `baselinePeriod`/`currentPeriod` or `dateRange` windows. The centralized execution lifecycle is: lookup registered tool -> validate runtime arguments -> record any validation/unknown-tool failure -> execute tool -> record result summary, evidence references, duration, and sanitized args/error in the in-memory `ExecutionTracer`. (Gemini orchestration and the `/api/agent/*` loop are **not yet implemented**.)
5. **Gemini API Failure Handling:** Network, quota, or malformed-response errors from Gemini are caught and returned as structured error responses without crashing the server or fabricating results.

## 2. Standardized Tools
1. `analyzeSales`: Compares completed/cancelled revenue, order volume, AOV, and channel breakdowns across two date windows (`all`, `weekend`, or `weekday`).
2. `segmentCustomers`: Computes deterministic customer segments from actual `sales.json` and `customers.json` data.
3. `analyzeCustomer`: Inspects a single `customer_id` (orders, channels, total completed spend, avg ticket).
4. `analyzeMenuPerformance`: Calculates item-level and category-level units sold, revenue, food cost, contribution profit, and contribution margin (%).
5. `compareCampaigns`: Runs deterministic PKR financial simulations for candidate campaigns using actual menu selling prices and food costs.
6. `validateCampaign`: Independently verifies financial calculations and enforces `CampaignRules` constraints.

## 3. Financial Calculation Rules (Backend Authority)
The backend is the **only** authority for financial math. Gemini must never invent AOV, food cost percentages, redemption rates, campaign costs, or financial projections. Historical values must be strictly distinguished from explicit campaign assumptions and projections.

For any campaign simulation:
- **Gross revenue:** $\sum (\text{original item selling price} \times \text{quantity})$
- **Discount cost:** $\text{Gross revenue} \times \frac{\text{discount\_pct}}{100}$
- **Discounted revenue:** $\text{Gross revenue} - \text{Discount cost}$
- **Food cost:** $\sum (\text{item quantity} \times \text{actual menu } \texttt{food\_cost\_pkr})$
- **Contribution profit:** $\text{Discounted revenue} - \text{Food cost}$ (never termed "net profit", as operating expenses are not in the datasets)
- **Contribution margin (%):** $\frac{\text{Contribution profit}}{\text{Discounted revenue}} \times 100$ (if `Discounted revenue === 0`, margin is explicitly `0` and flagged; zero denominators are never silently ignored)

## 4. Deterministic Customer Segmentation Rules
`segmentCustomers` requires an explicit `referenceDate` argument for reproducibility and uses **`sales.json` transaction history as the sole source of truth** for completed order count, completed spend, average ticket, and last completed order date. Customer metadata in `customers.json` may be used for descriptive attributes, but must **not** override transaction-derived metrics.

`segmentCustomers` evaluates actual transaction metrics across five dimensions:
- **Monetary value** (total completed spend & average ticket in PKR)
- **Purchase frequency** (completed order count)
- **Recency** (days since last completed order date relative to `referenceDate`)
- **Purchase channel** (`dine_in`, `takeaway`, `delivery`)
- **Customer activity** (`completed` vs `cancelled`, active vs inactive)

**Strict Classification Rules:**
- A customer with **zero completed historical orders** (including a customer with only `cancelled` orders) has zero completed purchases and must **never** be classified as `recently_inactive_*`.
- A customer with `completed_orders <= 1` must **never** be classified as `frequent` or regular.
- In the synthetic weekend-decline scenario, `CUST-001`–`CUST-015` (PKR 4,440 each) are `recently_inactive_high_ticket`, whereas `CUST-016`–`CUST-018` (PKR 220 each) are `recently_inactive_low_ticket` — never label all 18 as high-value.
- **Overlap Resolution (Precedence):**
  1. `new` (registered within current 28-day window relative to `referenceDate`)
  2. `never_purchased` (zero completed historical orders in `sales.json`, including cancelled-only customers)
  3. `recently_inactive_high_ticket` (>= 1 completed order, no completed orders in current 28-day window, AND avg completed ticket >= 2,500 PKR)
  4. `recently_inactive_low_ticket` (>= 1 completed order, no completed orders in current 28-day window, AND avg completed ticket < 2,500 PKR)
  5. `frequent` (completed orders >= 3 in 8-week window)
  6. `high_ticket_active` (completed orders in current 28-day window AND avg completed ticket >= 2,500 PKR)
  7. `occasional` (all remaining active customers with completed orders in current 28-day window)
- **Reconciliation:** Every customer in `customers.json` is assigned to exactly one primary segment so segment customer counts sum to 100 and segment completed spend reconciles with total completed `sales.json` revenue.

## 5. Campaign Budget, Assumptions & Constraint Validation
- **Budget Definition (`monthly_budget_pkr`):** Represents the maximum permitted **campaign discount expenditure** for the hackathon prototype. Advertising, salaries, rent, and operating expenses are excluded because they are not represented in the datasets. The prototype supports **one active campaign proposal per investigation** and tracks **cumulative approved campaign discount expenditure within the session**, ensuring that approving multiple campaigns cannot silently exceed `monthly_budget_pkr`.
- **Explicit Campaign Assumptions:** Every campaign proposal must retain explicit assumptions:
  - Eligible customer count
  - Expected redemption rate
  - Expected redemption count
  - Discount percentage
  - Discount scope
  - Campaign channel
  - Scheduled days
  - Reference date or simulation period
  Gemini may request changes to these assumptions, but cannot invent authoritative financial results. The backend calculates all projected financial metrics (representing **contribution profit**, not net profit) from validated assumptions.
- **Separation of Simulation & Validation:** `compareCampaigns` (simulation) and `validateCampaign` (constraint enforcement) are separate operations. `validateCampaign` independently recalculates financial metrics using the original data, campaign assumptions, and active `CampaignRules` — never trusting financial results submitted by Gemini or the frontend — and enforces:
  - `discount_cost_pkr + session_approved_discount_spend_pkr <= monthly_budget_pkr`
  - `discount_pct <= max_discount_pct`
  - `contribution_margin_pct >= min_profit_margin_pct`
  - `channel` in `allowed_campaign_channels`
  - Scheduled days do not overlap `excluded_days`
- Every campaign proposal records the **assumptions** and **validation results** that produced it. A non-compliant campaign **cannot** be presented as an approved recommendation.

## 6. Human Approval Lifecycle & Constraint Updates
```text
PROPOSED -> PENDING_APPROVAL -> APPROVED or REJECTED
```
- **Binding:** Approval and rejection requests must reference both `sessionId` and `proposalId`.
- **Precondition:** Only a `PENDING_APPROVAL` proposal that has passed `validateCampaign` can transition to `APPROVED`.
- **Rejection:** Transitioning to `REJECTED` requires explicit `feedback` from the merchant. A rejected proposal can **never** be approved afterward; the agent must generate a new proposal (`PROPOSED -> PENDING_APPROVAL`).
- **Constraint Updates (`POST /api/agent/constraints`):** Separate from rejection. Validates updated `CampaignRules`, updates session-level active constraints (leaving `data/campaign_rules.json` unchanged), and triggers campaign reevaluation. Any previously pending proposal must be revalidated; if its assumptions or financial results change, a revised proposal requiring fresh merchant approval is issued.
- **No Side Effects:** Approval records the finalized state and cumulative discount expenditure in session memory only; no real messages are ever sent.

## 7. Insufficient Evidence & Separation of Findings
Responses must clearly separate:
1. **Historical Findings** (verified metrics from `analyzeSales`, `segmentCustomers`, `analyzeCustomer`, `analyzeMenuPerformance`)
2. **Causal Explanations** (supported by comparing periods and ruling out misleading correlations)
3. **Explicit Assumptions** (e.g., expected redemption rate for a campaign)
4. **Recommendations** (validated proposals awaiting approval)

If data is missing or sample sizes are too small, the agent must explicitly report insufficient evidence rather than guessing.
