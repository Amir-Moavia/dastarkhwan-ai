# Dastarkhwan AI

AI-powered Restaurant Growth Agent for **BuildSprint 2026**.

Dastarkhwan AI analyzes synthetic Pakistani restaurant sales data, segments customers, diagnoses genuine causes behind sales changes, compares marketing campaigns using deterministic PKR financial calculations, enforces merchant constraints, and recommends evidence-backed campaigns with human-in-the-loop merchant approval.

> **Safety Notice:** This application uses synthetic datasets only and never sends real marketing messages or contacts real customers.

## Project Structure

```text
dastarkhwan-ai/
├── frontend/   # React + Vite + TypeScript + Tailwind CSS
├── backend/    # Node.js + Express + Gemini API + Deterministic Finance Engine
├── data/       # Synthetic JSON datasets (customers, orders, menu, constraints)
├── docs/       # PRD, Architecture, Data Model, Agent Workflow, Test Plan
├── tests/      # Integration and unit test plans/suites
├── .gitignore
└── README.md
```

## Documentation

- [Product Requirements Document (PRD)](./docs/PRD.md)
- [System Architecture](./docs/ARCHITECTURE.md)
- [Data Model](./docs/DATA_MODEL.md)
- [Agent Workflow](./docs/AGENT_WORKFLOW.md)
- [Test Plan](./docs/TEST_PLAN.md)

## Getting Started (Phase 0 Foundation)

### Backend
```bash
cd backend
npm install
npm run dev
```

### Frontend
```bash
cd frontend
npm install
npm run dev
```
