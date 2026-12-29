# Dastarkhwan AI

**An AI-powered merchant growth agent for Pakistani restaurant owners.**

Dastarkhwan AI brings restaurant sales, customer, menu, and campaign analysis into one workspace. Merchants can investigate business questions, inspect deterministic results, compare hypothetical campaign scenarios, and validate proposals against session-scoped constraints. Gemini helps interpret the results; backend tools remain authoritative for calculations and validation.

> Submitted to **BuildSprint 2026** in the **AI Agents for Merchant Growth** category. This repository demonstrates the product using synthetic restaurant data; it does not represent measured results from a real restaurant.

## Contents

- [Application screenshots](#application-screenshots)
- [Business problem and solution](#business-problem-and-solution)
- [Key capabilities](#key-capabilities)
- [How the AI agent works](#how-the-ai-agent-works)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Local development](#local-development)
- [API surface](#api-surface)
- [Financial methodology](#financial-methodology)
- [AI and data integrity](#ai-and-data-integrity)
- [Datasets and limitations](#datasets-and-limitations)
- [Testing and builds](#testing-and-builds)
- [Deployment and demo](#deployment-and-demo)
- [Future improvements](#future-improvements)
- [License](#license)

## Application screenshots

Screenshots below show the running application with synthetic demonstration data. Campaign figures are scenario projections, and the proposal shown on Campaigns is pending review—not an executed campaign.

### Overview

Restaurant-wide recorded performance and recent order activity.

![Dastarkhwan AI Overview](docs/screenshots/overview.png)

### Sales

Completed-revenue comparisons, order activity, and channel breakdown.

![Dastarkhwan AI Sales Analysis](docs/screenshots/sales.png)

### Customers

Customer directory and segment information from the demonstration dataset.

![Dastarkhwan AI Customers](docs/screenshots/customers.png)

### Menu performance

Menu item and category performance, including backend-provided contribution metrics.

![Dastarkhwan AI Menu Performance](docs/screenshots/menu-performance.png)

### Investigation

An assistant response alongside structured campaign simulations, assumptions, and projected financials.

![Dastarkhwan AI Investigation](docs/screenshots/investigation.png)

### Campaigns

A validated proposal awaiting a merchant decision, with backend financials and validation checks.

![Dastarkhwan AI Campaigns](docs/screenshots/campaigns.png)

## Business problem and solution

Restaurant decisions often depend on information spread across sales, customer, menu, and promotion data. A change in sales needs to be examined over a defined period and order scope. Menu performance needs to account for food cost. A promotion needs to be evaluated against explicit assumptions and merchant constraints—not treated as a guaranteed result.

Dastarkhwan AI combines deterministic analysis with a conversational investigation workflow. It presents structured results alongside an AI-generated interpretation so an operator can review the evidence, assumptions, and proposal status before deciding what to do.

## Key capabilities

- **Sales analysis and investigation** — Compare completed revenue, completed order counts, average order value, cancellations, and channel-level results across supported date ranges.
- **Customer segmentation** — Summarize transaction-derived customer groups using activity and spend measures, and inspect an individual customer's available history.
- **Menu performance** — Review item and category units sold, gross revenue, food cost, contribution profit, and contribution margin.
- **Campaign comparison and simulation** — Compare candidate scenarios using explicit eligibility, redemption, discount, channel, schedule, and basket assumptions.
- **Campaign constraint validation** — Validate a candidate against session-scoped budget, discount, margin, channel, and excluded-weekday rules.
- **Merchant-controlled decisions** — Review a pending proposal and explicitly approve or reject it. Approval records a decision; it does not send or execute a campaign.
- **Evidence-backed interpretation** — Gemini explains deterministic tool results while structured sales analyses, campaign comparisons, and proposal data remain separately available in the interface.

## How the AI agent works

1. The merchant submits a question in the investigation workspace.
2. The backend sends the conversation and available tool declarations to Gemini.
3. Gemini can request registered tools relevant to the question.
4. The backend validates arguments and executes deterministic analysis against the supplied datasets. For sales analysis, backend logic resolves default comparison periods from dataset coverage when the merchant did not specify dates.
5. Tool results are returned to Gemini for interpretation. The backend also returns complete structured sales and campaign-comparison results separately from the prose.
6. The application shows the assistant's interpretation alongside the structured results, evidence references, and execution traces where available.
7. If campaign validation creates a proposal, it remains pending until a merchant explicitly approves or rejects it through the separate Campaigns workflow.

Gemini does **not** independently calculate authoritative financial figures, validate a proposal, approve a campaign, or execute/send one. Backend validation and merchant decision endpoints remain separate from campaign comparison.

## Architecture

```mermaid
flowchart LR
    Merchant[Merchant in browser] --> Web[React and Vite application]
    Merchant -->|Google sign-in| Auth[Firebase Authentication]
    Web -->|Firebase ID token and API request| API[Express API]
    API --> Verify[Firebase Admin token verification]
    Verify --> API
    API --> Data[Dataset service and JSON files]
    API --> Sessions[UID-owned in-memory investigation sessions]
    API --> Agent[Gemini agent orchestrator]
    Agent --> Gemini[Google Gemini API]
    Gemini -->|Tool request| Agent
    Agent --> Tools[Deterministic backend tools]
    Tools --> Data
    Tools --> Results[Metrics, simulations, validation, evidence]
    Results --> Agent
    Agent -->|Interpretation and structured outputs| Web
    Web --> Hosting[Firebase Hosting]
    API --> Run[Google Cloud Run]
```

The frontend is a single-page application served by Firebase Hosting. It calls the Express API, configured for the Cloud Run backend in the production frontend environment. Firebase Authentication provides user sign-in; Express middleware verifies the ID token using Firebase Admin before protected business-data and agent routes run. The backend associates each in-memory investigation session with the verified Firebase UID.

The orchestrator manages Gemini generations, the persistent per-investigation tool-call budget, and tool-result collection. Registered tools perform the deterministic work. The backend session store holds conversation history, proposals, session rules, and session-approved discount spend in memory. JSON files under `data/` supply the current demonstration business data.

## Technology stack

Versions are dependency ranges from the package manifests; they are not pinned runtime versions.

| Area | Technology | Declared version / evidence |
| --- | --- | --- |
| Frontend | React and React DOM | `^19.0.0` |
| Frontend tooling | Vite | `^6.0.0` |
| Language | TypeScript | `^5.7.2` |
| Styling | Tailwind CSS and its Vite plugin | `^4.0.0` |
| Frontend authentication | Firebase Web SDK | `^12.19.0` |
| Backend runtime | Node.js | Node 22 container in `Dockerfile`; no `engines` minimum declared in package manifests |
| Backend framework | Express | `^4.21.2` |
| Backend language | TypeScript | `^5.7.2` |
| Backend authentication | Firebase Admin SDK | `^13.10.0` |
| Agent provider | Google Gemini API via `@google/genai` | `^1.0.0` |
| Frontend hosting | Firebase Hosting | Configured in `firebase.json` |
| Backend deployment | Google Cloud Run | Production API URL configured in `frontend/.env.production`; container definition in `Dockerfile` |

## Repository structure

```text
.
├── backend/
│   ├── src/
│   │   ├── agent/       # Gemini client, prompts, orchestration, sessions, traces
│   │   ├── auth/        # Firebase Admin setup and Express authentication middleware
│   │   ├── routes/      # Data and agent API routes
│   │   ├── services/    # Dataset loading and sales-date coverage
│   │   ├── tools/       # Deterministic analysis and campaign tools
│   │   └── validation/  # Dataset and request validation
│   ├── .env.example
│   └── package.json
├── data/                # Synthetic JSON demonstration datasets
├── docs/screenshots/    # Application screenshots used in this README
├── frontend/
│   ├── src/
│   │   ├── components/  # Layout, investigation, evidence, and analysis UI
│   │   ├── pages/       # Overview, Sales, Customers, Menu, Investigation, Campaigns
│   │   ├── services/    # API and Firebase client integration
│   │   ├── state/       # Shared investigation workspace context
│   │   └── utils/       # Runtime contracts, formatting, and workspace helpers
│   ├── tests/           # Frontend Node test files
│   └── package.json
├── tests/               # Backend Node test files
├── Dockerfile           # Backend container build
└── firebase.json        # Firebase Hosting configuration
```

## Local development

### Prerequisites

- Node.js and npm. The Docker image uses Node.js 22; package manifests do not declare a minimum supported local Node version.
- A Gemini API key for investigation requests.
- A Firebase project with Google enabled as a sign-in provider and the local frontend origin added to Firebase Authentication's authorized domains.
- Google Application Default Credentials for local backend token verification.

### Install dependencies

Install backend and frontend dependencies separately from the repository root:

```bash
cd backend
npm install

cd ../frontend
npm install
```

### Configure the backend

The backend loads `backend/.env` if it exists; otherwise, it falls back to the repository-root `.env`. Copy the example and set the Gemini credential:

```bash
cd backend
cp .env.example .env
```

| Variable | Purpose | Default in `.env.example` |
| --- | --- | --- |
| `GEMINI_API_KEY` | Backend Gemini credential | Placeholder; replace locally |
| `GEMINI_MODEL` | Gemini model name | `gemini-3-flash-preview` |
| `GEMINI_REQUEST_TIMEOUT_MS` | Overall generation-request timeout | `30000` |
| `FIREBASE_PROJECT_ID` | Firebase project used for ID-token verification | `gdp-event-fts7a2` |
| `PORT` | Backend HTTP port | `8080` |
| `CORS_ORIGIN` | Comma-separated permitted browser origins | `http://localhost:5173` |

Firebase Admin uses Application Default Credentials by default. For local development, authenticate an authorized Google Cloud identity and configure ADC with:

```bash
gcloud auth application-default login
```

Do not commit credentials or place backend secrets in frontend `VITE_*` variables.

### Configure the frontend

There is no committed frontend `.env.example`. Create `frontend/.env.local` with the Firebase Web app configuration for the project. Values below are placeholders, not credentials:

```dotenv
VITE_FIREBASE_API_KEY=your_firebase_web_api_key
VITE_FIREBASE_AUTH_DOMAIN=your_firebase_auth_domain
VITE_FIREBASE_PROJECT_ID=gdp-event-fts7a2
VITE_FIREBASE_STORAGE_BUCKET=your_firebase_storage_bucket
VITE_FIREBASE_MESSAGING_SENDER_ID=your_firebase_messaging_sender_id
VITE_FIREBASE_APP_ID=your_firebase_app_id
```

The frontend uses Google popup sign-in, tracks Firebase auth state, and obtains the current user's ID token for API requests. In local development, leave `VITE_API_BASE_URL` unset or empty: Vite proxies relative `/api` requests to `http://localhost:8080`. The committed `frontend/.env.production` sets the production API base URL.

### Run the application

Run each process in a separate terminal.

**Terminal 1 — backend**

```bash
cd backend
npm run dev
```

**Terminal 2 — frontend**

```bash
cd frontend
npm run dev
```

Open the local Vite URL printed by the frontend process (normally `http://localhost:5173`). The public backend health route is `GET /api/health`.

## API surface

All routes below except `GET /api/health` require a Firebase ID token in an `Authorization: Bearer ...` header.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | Public backend health response |
| `GET /api/customers` | Customer demonstration data |
| `GET /api/sales` | Sales demonstration data |
| `GET /api/menu` | Menu demonstration data |
| `GET /api/campaign-rules` | Initial campaign rule values |
| `POST /api/agent/query` | Start or continue an investigation and request agent analysis |
| `POST /api/agent/constraints` | Update rules and invalidate pending proposals when rules change |
| `POST /api/agent/approve` | Record merchant approval for a pending proposal; does not execute it |
| `POST /api/agent/reject` | Record merchant rejection and feedback |

Investigation sessions are scoped to the authenticated Firebase UID. The backend does not accept ownership from the request body.

## Financial methodology

Investigation sales analyses, campaign simulations, and validated proposal financials are calculated by deterministic backend tools and returned as structured results. The Overview, Sales, and Menu Performance dashboard pages also derive their displayed summaries in the frontend from authenticated raw dataset responses using the formulas below. Those dashboard calculations are deterministic, but they are not returned by a separate calculation API; the tool outputs remain authoritative for investigation and campaign validation.

| Measure | Meaning in this project |
| --- | --- |
| Completed revenue | Sum of `total_amount_pkr` for completed orders in the requested scope. Cancelled orders are excluded. |
| Cancelled potential value | Value associated with cancelled orders, reported separately; it is not completed revenue. |
| Food cost | Menu food cost multiplied by relevant sold or simulated item quantities. |
| Discount expenditure | In a campaign scenario, discount applied to eligible gross revenue under the candidate's discount, basket, and redemption assumptions. |
| Contribution profit | Menu analysis uses gross revenue less food cost. Campaign simulations use discounted revenue less food cost. It is not net profit. |
| Contribution margin | Contribution profit as a percentage of the relevant revenue denominator (gross revenue for menu analysis and discounted revenue for campaign projections). |

Campaign financials are projections based on explicit assumptions such as eligible customer count and expected redemption. They are not observed campaign outcomes or guarantees.

## AI and data integrity

- Gemini interprets results from backend tools; it is not the source of truth for financial calculations or campaign validation.
- Structured sales analyses and campaign comparisons are returned separately from Gemini's written interpretation.
- Historical completed-order findings, deterministic calculations, campaign assumptions, projected outcomes, and recommendations are distinct. Separate aggregate customer and menu outputs do not establish customer-to-item purchase relationships.
- Cancelled-order potential value remains separate from completed revenue; the available metrics do not by themselves prove that cancellations caused a completed-revenue change.
- A comparison simulation is not campaign validation. A validated proposal is not an approved campaign, and approval is not campaign execution.
- A merchant must explicitly approve or reject a pending proposal. The product does not send SMS, WhatsApp, email, or other campaign communications.

## Datasets and limitations

The files in `data/` are synthetic demonstration datasets. They are not connected to a live restaurant POS, and the project has not been validated against real restaurant business data. Dataset coverage and supplied records determine what can be analyzed; sample output must not be interpreted as real-world restaurant performance.

Financial calculations operate on the supplied dataset and campaign assumptions. Contribution profit is not net profit because rent, payroll, utilities, taxes, and other operating expenses are not modeled. Campaign projections are hypothetical simulations, not measured or guaranteed results.

Investigation sessions, conversation history, proposals, session rules, and session-approved discount spend are held in backend memory. They may be lost on restart, are not durable across multiple backend instances, and do not provide restaurant-wide monthly budget accounting. Session-approved spend is session-scoped. The application has no campaign execution or delivery integration.

## Testing and builds

### Backend

Run from `backend/`:

```bash
npm run build
npm test
```

`npm test` runs the TypeScript build followed by the Node.js test files in the repository-level `tests/` directory. The latest verification completed with **127 tests passed, 0 failed**.

### Frontend

Run from `frontend/`:

```bash
npm run build
node --test tests/*.test.mjs
```

The production command runs `tsc -b` and then Vite. The latest production build completed successfully. The frontend package does not declare an npm `test` script; tests use Node's built-in test runner. There are 33 declared frontend test cases across six files, but the latest test run did **not** pass: two test files passed and four failed during API-module setup because the Node/esbuild data-URL test bundles do not provide Vite's `import.meta.env`. Therefore, this README does not claim 33 frontend tests passed. The test runner needs a Vite environment seam or equivalent test configuration before the complete frontend suite can be reported as green.

## Deployment and demo

- **Live application:** [gdp-event-fts7a2.web.app](https://gdp-event-fts7a2.web.app/)
- **GitHub repository:** [Amir-Moavia/dastarkhwan-ai](https://github.com/Amir-Moavia/dastarkhwan-ai)
- **Project demonstration video:** [Watch the Dastarkhwan AI demo](https://drive.google.com/file/d/1aJmTsQbl9LaHe2BpVhOfpe6Vkq8t0Br_/view?usp=sharing)

Firebase Hosting serves the frontend assets configured by `firebase.json`. The production frontend environment points to the Cloud Run backend. This documentation does not imply a service-level availability guarantee or production validation against live restaurant data.

## Future improvements

Potential next steps—not implemented capabilities—include:

- Evaluating the analysis workflow with consented, real restaurant datasets.
- Integrating restaurant POS systems and defining reliable data-quality checks.
- Replacing in-memory investigation sessions with durable, appropriately scoped storage.
- Expanding merchant analytics and evaluating campaign outcomes against measured results.
- Adding audit and operational controls suitable for broader merchant use.

## License

No license file is present in the repository. No license is stated here.
