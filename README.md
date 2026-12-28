# Dastarkhwan AI

**Restaurant intelligence and campaign decision support for Pakistani restaurants.**

Dastarkhwan AI brings sales investigation, customer segmentation, menu performance, and campaign planning into one workspace. Gemini helps explain findings from deterministic backend tools; the backend remains authoritative for business metrics, financial calculations, and campaign validation. Merchants retain control of proposal decisions.

> **Demonstration scope:** This repository uses synthetic restaurant datasets. Campaign approval records a merchant decision only; the application does not send or execute campaigns.

## Application Screenshots

The following screenshots were captured from the running application using its synthetic demonstration data. Campaign projections are scenario outputs, and the proposal shown in Campaigns is pending merchant review.

### Overview

Restaurant-wide recorded performance totals and recent order activity.

![Dastarkhwan AI Overview](docs/screenshots/overview.png)

### Sales

Completed revenue comparisons, order activity, and channel breakdown.

![Dastarkhwan AI Sales Analysis](docs/screenshots/sales.png)

### Customers

Customer directory and segment information from the demonstration dataset.

![Dastarkhwan AI Customers](docs/screenshots/customers.png)

### Menu Performance

Menu item and category performance, including backend-provided contribution metrics.

![Dastarkhwan AI Menu Performance](docs/screenshots/menu-performance.png)

### Investigation

An investigation response with structured campaign simulations, assumptions, and projected financials. The comparison remains distinct from proposal validation and merchant approval.

![Dastarkhwan AI Investigation](docs/screenshots/investigation.png)

### Campaigns

A validated proposal awaiting a merchant decision, with backend financials and validation checks. It has not been approved or executed.

![Dastarkhwan AI Campaigns](docs/screenshots/campaigns.png)

## The problem

Restaurant decisions often require information spread across sales, customer, menu, and promotion data. A sales change needs to be examined in the right period and order scope. Menu profitability needs to account for food cost. A promotion needs to be evaluated against explicit assumptions and merchant constraints—not treated as a guaranteed outcome.

## What the project does

Dastarkhwan AI combines deterministic analysis with a conversational investigation workflow. It presents structured results alongside an AI-generated explanation, so operators can inspect the evidence and the assumptions behind a recommendation.

### Core capabilities

- **Sales investigation** — Compare completed revenue, order counts, average order value, cancellations, and channel-level results across supported date ranges.
- **Customer segmentation** — Summarize customer groups using transaction-derived activity and spend measures.
- **Menu performance** — Review item and category units sold, gross revenue, food cost, contribution profit, and contribution margin.
- **Campaign comparison and simulation** — Compare candidate scenarios using explicit eligibility, redemption, discount, channel, schedule, and basket assumptions.
- **Campaign constraint validation** — Validate a candidate against session rules such as budget, discount, margin, channel, and excluded weekdays.
- **Merchant decision workflow** — Review proposals and record an explicit approval or rejection. Approval does not launch or send a campaign.
- **Evidence-backed AI interpretation** — Gemini explains tool results. Structured backend results remain separately available in the investigation conversation.

## How it works

```text
React application
       │ /api requests
       ▼
Express API ── loads and validates synthetic JSON datasets
       │
       ├── deterministic tools calculate sales, segment, menu,
       │   campaign simulation, and validation results
       │
       └── Gemini orchestrator interprets tool results
                    │
                    ▼
        structured results + AI interpretation
                    │
                    ▼
        investigation and campaign review UI
```

Gemini can request registered backend tools during an investigation. The backend validates tool arguments and calculates the authoritative results. Campaign validation is distinct from comparison: a simulated candidate is not automatically a validated proposal. A validated proposal remains pending until a merchant records a decision.

## Technology

Versions below are the dependency ranges declared in the package manifests.

| Area | Technology | Manifest version |
| --- | --- | --- |
| Frontend | React | `^19.0.0` |
| Frontend | Vite | `^6.0.0` |
| Frontend | TypeScript | `^5.7.2` |
| Frontend styling | Tailwind CSS | `^4.0.0` |
| Backend | Node.js / Express | Express `^4.21.2` |
| Backend | TypeScript | `^5.7.2` |
| AI provider SDK | `@google/genai` | `^1.0.0` |

Node.js and npm are required. The repository does not declare a specific minimum Node.js version.

## Repository structure

```text
.
├── backend/
│   ├── src/
│   │   ├── agent/       # Gemini client, prompts, orchestration, sessions, traces
│   │   ├── routes/      # REST and agent endpoints
│   │   ├── services/    # Dataset loading and coverage
│   │   ├── tools/       # Deterministic analysis and campaign tools
│   │   └── validation/  # Dataset and request validation
│   ├── .env.example
│   └── package.json
├── data/                # Synthetic JSON demonstration datasets
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   └── state/
│   └── package.json
├── tests/               # Backend Node.js test suite
└── README.md
```

## Local setup

### Prerequisites

- Node.js and npm.
- A Gemini API key for investigation requests.

### Configure the backend

The backend reads `backend/.env` when present; otherwise, it falls back to a repository-root `.env`. Start from the committed example:

```bash
cd backend
cp .env.example .env
```

Set `GEMINI_API_KEY` in that file. Do not commit credentials. The environment variable names and defaults are:

| Variable | Purpose | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Backend Gemini credential | No default; required for Gemini requests |
| `GEMINI_MODEL` | Gemini model name | `gemini-3-flash-preview` |
| `GEMINI_REQUEST_TIMEOUT_MS` | Overall Gemini generation request timeout | `30000` ms |
| `FIREBASE_PROJECT_ID` | Firebase Admin token-verification project | `gdp-event-fts7a2` |
| `PORT` | Backend HTTP port | `8080` |
| `CORS_ORIGIN` | Comma-separated allowed browser origins | `http://localhost:5173` |

The backend uses Firebase Admin SDK Application Default Credentials (ADC) to verify ID tokens. For local development, authenticate the Google Cloud CLI with an identity authorized to use the Firebase project, then set up ADC with `gcloud auth application-default login`. On managed Google Cloud runtimes, use the runtime's attached service identity. Do not put service-account private keys in the repository.

### Configure Firebase Authentication

Google is the supported sign-in provider. Enable it in Firebase Authentication and ensure the local frontend host (normally `localhost`) is present in Firebase Authentication's authorized domains.

Create `frontend/.env.local` with the Firebase Web app configuration values from project `gdp-event-fts7a2`:

```dotenv
VITE_FIREBASE_API_KEY=your_firebase_web_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_firebase_auth_domain
VITE_FIREBASE_PROJECT_ID=gdp-event-fts7a2
VITE_FIREBASE_STORAGE_BUCKET=your_firebase_storage_bucket
VITE_FIREBASE_MESSAGING_SENDER_ID=your_firebase_messaging_sender_id
VITE_FIREBASE_APP_ID=your_firebase_app_id
```

These are frontend Firebase Web app configuration values, not backend credentials. Keep local configuration files out of version control and never place Firebase Admin credentials or Gemini credentials in `VITE_*` variables.

The frontend waits for Firebase auth state, uses Google popup sign-in, and obtains the current Firebase ID token for each API request. Express verifies each bearer token with Firebase Admin before allowing access to data or agent routes. `GET /api/health` is intentionally public. CORS handles browser preflight requests before authentication middleware.

### Install dependencies

In the repository root, install each package separately:

```bash
cd backend
npm install

cd ../frontend
npm install
```

### Run the application

Run the backend and frontend in separate terminals.

**Terminal 1 — backend**

```bash
cd backend
npm run dev
```

The backend listens on port `8080` by default.

**Terminal 2 — frontend**

```bash
cd frontend
npm run dev
```

Open the local Vite address printed in the terminal (normally `http://localhost:5173`). The Vite development server proxies `/api` requests to `http://localhost:8080`.

## API surface

The Express application exposes read-only data routes and agent workflows:

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Public backend health response |
| `GET /api/customers` | Customer dataset (Firebase authentication required) |
| `GET /api/sales` | Sales dataset (Firebase authentication required) |
| `GET /api/menu` | Menu dataset (Firebase authentication required) |
| `GET /api/campaign-rules` | Initial campaign rules (Firebase authentication required) |
| `POST /api/agent/query` | Start or continue an investigation (Firebase authentication required) |
| `POST /api/agent/constraints` | Update session-scoped campaign rules (Firebase authentication required) |
| `POST /api/agent/approve` | Record merchant approval for a pending proposal (Firebase authentication required) |
| `POST /api/agent/reject` | Record merchant rejection and feedback (Firebase authentication required) |

## Build and test

### Backend

```bash
cd backend
npm run build
npm test
```

`npm test` builds the backend and runs the Node.js test files in the repository’s `tests/` directory.

### Frontend

```bash
cd frontend
npm run build
node --test tests/*.test.mjs
```

The frontend build runs the TypeScript project build and Vite production build. Frontend tests use Node’s built-in test runner; no frontend `test` script is declared in `frontend/package.json`.

## Financial methodology

Financial values are calculated by backend tools. The interface and AI interpretation should preserve the distinctions below.

| Measure | Meaning in this project |
| --- | --- |
| Completed revenue | Sum of `total_amount_pkr` for completed orders in the requested scope. |
| Cancelled potential value | Value attached to cancelled orders, reported separately; it is not completed revenue. |
| Food cost | Menu food cost multiplied by the relevant sold or simulated item quantities. |
| Discount expenditure | For campaign scenarios, the discount percentage applied to eligible gross revenue under the candidate’s basket and redemption assumptions. |
| Contribution profit | Discounted revenue less food cost in the campaign model; for menu analysis, gross revenue less food cost. It is not net profit. |
| Contribution margin | Backend-calculated contribution profit as a percentage of the relevant revenue denominator. |

Campaign financials are projections built from explicit assumptions, including eligible customers and expected redemption. They are not observed campaign results or guarantees of future performance.

## AI and data integrity

- Gemini interprets results returned by deterministic backend tools; it is not the source of truth for financial calculations or validation outcomes.
- Structured sales and campaign results are returned separately from Gemini’s written interpretation.
- Historical completed-order findings, campaign assumptions, projected outcomes, and recommendations are distinct concepts. Separate aggregate results do not establish customer-level relationships unless a tool explicitly returns them.
- Backend campaign validation applies the current session’s rules and budget scope.
- A validated proposal is not an approved campaign. Merchant approval or rejection is a separate, explicit action.
- Approval records a decision only. No SMS, WhatsApp, email, or campaign execution is implemented.

## Dataset and demonstration limitations

The files in `data/` are synthetic demonstration datasets, not a live restaurant integration. Their coverage and records determine what the application can analyze. Customer segments and campaign projections are therefore demonstrations of the implemented methods, not claims about a real restaurant or population.

Backend sessions are stored in memory. They can be lost when the backend restarts and are not shared across multiple backend instances. Approved discount spend is tracked within a session; it is not durable restaurant-wide budget accounting.

## Future development opportunities

Potential next steps include durable session storage, authenticated restaurant data connections, role-based access, persistent audit history, and measured campaign outcome ingestion. These are opportunities, not capabilities currently provided by this repository.
