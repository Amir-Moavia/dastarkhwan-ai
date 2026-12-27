# System Architecture: Dastarkhwan AI

## 1. High-Level Overview
Dastarkhwan AI follows a client-server architecture designed for deployment on **Google Cloud Run**:

```text
React Frontend
  -> Express API
  -> Gemini Orchestrator
  -> Tool Registry
  -> Input Validation
  -> Deterministic Backend Tools
  -> Verified Tool Results
  -> Gemini Response
  -> React Frontend
```

- **Frontend (`frontend/`):** React + Vite + TypeScript + Tailwind CSS single-page application (Vite dev proxy forwards `/api` to `http://localhost:8080`).
- **Backend (`backend/`):** Node.js + Express + TypeScript REST API listening on default port `8080` (`process.env.PORT || 8080`).
- **Data (`data/`):** Synthetic JSON datasets (`customers.json`, `menu.json`, `sales.json`, `campaign_rules.json`) loaded and validated through `backend/src/services/dataService.ts` and `backend/src/validation/validateData.ts`.

## 2. Implemented Phase 1 Backend & API
The Express app factory (`backend/src/app.ts`) loads datasets once through `dataService.ts` into a cached `DatasetBundle` (`cachedData`), configures CORS from `CORS_ORIGIN` (defaulting to `http://localhost:5173`), and mounts read-only routes (`backend/src/routes/api.ts`) under `/api`:

- `GET /api/health` — Returns `{ status: "ok", service: "dastarkhwan-ai-backend" }`.
- `GET /api/customers` — Returns `{ count, data: Customer[] }`.
- `GET /api/sales` — Returns `{ count, data: SaleOrder[] }`.
- `GET /api/menu` — Returns `{ count, data: MenuItem[] }`.
- `GET /api/campaign-rules` — Returns `{ data: CampaignRules }`.

Internal filesystem paths are never exposed in API error responses.

## 3. Planned Phase 2 Agent Endpoints
Phase 2 will add stateful agent endpoints under `/api/agent` (not yet implemented):
- `POST /api/agent/query` — Starts or continues an investigation turn for a `sessionId`.
- `POST /api/agent/approve` — Approves a `PENDING_APPROVAL` proposal matching `sessionId` and `proposalId` (and records its discount expenditure against the session's cumulative `monthly_budget_pkr` allowance).
- `POST /api/agent/reject` — Rejects a `PENDING_APPROVAL` proposal with required merchant feedback, triggering a revised proposal.
- `POST /api/agent/constraints` — Separate from rejection: validates updated `CampaignRules`, updates session-level active constraints (leaving `data/campaign_rules.json` unchanged), and triggers campaign reevaluation. A previously pending proposal must be revalidated; if its assumptions or financial results change, a revised proposal requiring fresh merchant approval is issued.

## 4. Phase 2B Implemented Tool Registry & Tracing (Gemini Orchestrator Planned)
- **Implemented (`backend/src/tools/registry.ts`):** Central Tool Registry registering the six deterministic tools (`analyzeSales`, `segmentCustomers`, `analyzeCustomer`, `analyzeMenuPerformance`, `compareCampaigns`, `validateCampaign`) with runtime argument validation (types, required fields, enums, date ranges, numeric boundaries, unexpected keys, and nested objects). Tools are never executed if validation fails.
- **Implemented (`backend/src/agent/executionTrace.ts`):** In-memory `ExecutionTracer` recording a structured `ToolExecutionTrace` (`traceId`, `toolName`, `status`, `startedAt`, `completedAt`, `durationMs`, `sanitizedArgs`, `resultSummary`, `evidence`, `error`) for every attempt (success, validation error, unknown tool, or execution exception). Sensitive keys (e.g., `GEMINI_API_KEY`, tokens, passwords) are redacted before recording. Because tracing is in-memory, traces are not persisted across backend restarts.
- **Planned (Not Yet Implemented) — Gemini Orchestrator (`@google/genai`):** Will manage the iterative tool-calling loop with a hard limit of **8 tool calls per investigation turn** and handle Gemini API failures gracefully.

## 5. Session Architecture & Cloud Run Considerations
- **Planned Hackathon Implementation:** The Phase 2 prototype uses **in-memory session storage** to track conversation history, active campaign rules, tool-call traces, and proposal approval states (`PROPOSED`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`).
- **Known Limitations:**
  - Sessions disappear on backend restart.
  - In-memory sessions are not shared between Cloud Run instances.
  - The prototype is **not** fully stateless; durable external storage (e.g., Firestore or Redis) would be required for production-grade multi-instance persistence.

## 6. Security Boundaries
- **API Keys:** `GEMINI_API_KEY` is stored strictly in backend environment variables (`.env` locally, Cloud Run env/secrets in production) and is never exposed to the frontend.
- **CORS:** `backend/src/app.ts` restricts browser origins via `CORS_ORIGIN` (comma-separated allowlist, defaulting to `http://localhost:5173`).
- **No External Messaging:** The backend has no SMS, email, or WhatsApp integration. Campaign approval only records the approved proposal state in session memory.
- **Synthetic Data Only:** No real customer PII is stored or processed.
