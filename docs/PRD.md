# Product Requirements Document (PRD): Dastarkhwan AI

## 1. Problem Statement
Independent and mid-sized restaurants in Pakistan often experience sudden or gradual revenue dips without clear visibility into *why* sales changed or *which* customer segments are driving the shift. Owners frequently rely on intuition to launch blanket discounts, which can erode already thin contribution margins without addressing the root cause (e.g., lapsed weekend dine-in customers or operational delivery cancellations).

**Dastarkhwan AI** solves this by acting as an evidence-backed Restaurant Growth Agent that diagnoses sales changes from structured order data, segments customers deterministically, simulates and compares marketing campaigns using deterministic PKR financial math, enforces merchant profitability constraints, and requires explicit merchant approval before finalizing any campaign.

## 2. Target Users
- **Restaurant Owners / Merchants:** Need clear, trustworthy explanations for sales trends and safe, profitable campaign recommendations they can approve, reject with feedback, or adjust via constraints.
- **Restaurant Operations / Marketing Managers:** Need actionable customer segmentation and campaign comparisons without risking margin-destroying discounts.

## 3. Core Features
1. **Sales Diagnostics (`analyzeSales`):** Analyze synthetic Pakistani restaurant sales datasets to detect trends, period-over-period shifts, and genuine causes behind revenue changes.
2. **Customer Segmentation & Inspection (`segmentCustomers`, `analyzeCustomer`):** Group customers deterministically by monetary value, purchase frequency, recency, channel, and activity, and inspect individual customer order histories.
3. **Menu Profitability Analysis (`analyzeMenuPerformance`):** Evaluate dish-level and category-level revenue, food cost, and contribution margin.
4. **Deterministic Campaign Comparison (`compareCampaigns`):** Evaluate candidate marketing campaigns using deterministic backend financial calculations in PKR (gross revenue, discount cost, discounted revenue, food cost, contribution profit, contribution margin %).
5. **Constraint Enforcement (`validateCampaign`):** Independently verify and enforce merchant-defined guardrails:
   - `monthly_budget_pkr`
   - `max_discount_pct`
   - `min_profit_margin_pct`
   - `allowed_campaign_channels`
   - `excluded_days`
6. **Evidence-Backed Recommendations:** Present recommendations with traceable tool outputs, separated historical findings, causal explanations, explicit assumptions, and projected outcomes.
7. **Human-in-the-Loop Approval & Revision:** Enforce `PROPOSED -> PENDING_APPROVAL -> APPROVED | REJECTED` lifecycle. Rejections require feedback and constraint updates trigger campaign reevaluation.
8. **Safe Simulation Only:** Never send real marketing messages, SMS, WhatsApp, or emails to customers.

## 4. Functional Requirements
- **FR-1:** Ingest and validate synthetic JSON datasets (`customers.json`, `menu.json`, `sales.json`, `campaign_rules.json`) linked by stable IDs via `dataService.ts`.
- **FR-2:** Provide an agentic investigation workflow powered by Gemini (`@google/genai`) with validated tool calling (maximum 8 tool calls per investigation turn).
- **FR-3:** Execute all financial calculations deterministically in the backend; Gemini must never invent AOV, food cost percentages, redemption rates, campaign costs, or financial projections.
- **FR-4:** Return structured, traceable evidence (tool calls, status, duration, deterministic outputs) alongside natural-language explanations.
- **FR-5:** Support merchant approval, rejection with feedback, and constraint-update flows bound to `sessionId` and `proposalId`.
- **FR-6:** Handle insufficient evidence and Gemini API failures gracefully without fabricating conclusions.

## 5. Non-Functional Requirements
- **NFR-1 (Currency & Localization):** All financial values must be denominated in **PKR** with Pakistani restaurant context.
- **NFR-2 (Determinism & Auditability):** Financial outputs must be 100% reproducible given the same inputs. Historical values must be strictly distinguished from assumptions and projections.
- **NFR-3 (Safety):** Zero external messaging side effects; no real customer PII or contact dispatch.
- **NFR-4 (Performance):** Interactive dashboard and agent responses should complete within reasonable latency for hackathon demos.
- **NFR-5 (Deployability & Session Scope):** Container-ready architecture targeting **Google Cloud Run**. The hackathon prototype uses in-memory session storage (`InvestigationSession`); durable storage would be required for multi-instance Cloud Run persistence in production.

## 6. Hackathon Requirements (BuildSprint 2026)
- Built with React + Vite + TypeScript + Tailwind CSS (frontend) and Node.js + Express + TypeScript (backend).
- Powered by the Gemini API (`@google/genai`).
- Tested with Node.js built-in test runner (`node --test`).
- Clean, modular codebase with clear documentation and reproducible tests.
