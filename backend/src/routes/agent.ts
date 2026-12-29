import { Router, type NextFunction, type Request, type Response } from "express";
import type { CampaignRules, DatasetBundle } from "../types/data.js";
import type { CampaignProposal } from "../types/agent.js";
import { validateCampaign } from "../tools/validateCampaign.js";
import { validateCampaignRules } from "../validation/validateData.js";
import { sanitizeErrorMessage } from "../agent/executionTrace.js";
import { GeminiClientError, type GeminiClient } from "../agent/geminiClient.js";
import { OrchestratorError, runInvestigationTurn } from "../agent/orchestrator.js";
import { SessionStore, SessionStoreError } from "../agent/sessionStore.js";

export interface AgentRouterDeps {
  getData: () => DatasetBundle;
  geminiClient: GeminiClient;
  sessionStore: SessionStore;
  now?: () => number;
}

const VALID_CHANNELS = new Set(["dine_in", "takeaway", "delivery"]);
const VALID_WEEKDAYS = new Set([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: string[],
  label: string
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new OrchestratorError(
        "INVALID_REQUEST",
        `Unexpected property "${key}" in ${label}`,
        400
      );
    }
  }
}

function validateStrictCampaignRules(value: unknown): CampaignRules {
  if (!isPlainObject(value)) {
    throw new OrchestratorError("INVALID_REQUEST", "campaignRules must be an object", 400);
  }
  assertAllowedKeys(
    value,
    [
      "monthly_budget_pkr",
      "max_discount_pct",
      "min_profit_margin_pct",
      "allowed_campaign_channels",
      "excluded_days",
    ],
    "campaignRules"
  );
  if (
    typeof value.monthly_budget_pkr !== "number" ||
    !Number.isFinite(value.monthly_budget_pkr) ||
    value.monthly_budget_pkr <= 0
  ) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "monthly_budget_pkr must be a finite positive number",
      400
    );
  }
  if (
    typeof value.max_discount_pct !== "number" ||
    !Number.isFinite(value.max_discount_pct) ||
    value.max_discount_pct < 0 ||
    value.max_discount_pct > 100
  ) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "max_discount_pct must be a finite number between 0 and 100",
      400
    );
  }
  if (
    typeof value.min_profit_margin_pct !== "number" ||
    !Number.isFinite(value.min_profit_margin_pct) ||
    value.min_profit_margin_pct < 0 ||
    value.min_profit_margin_pct > 100
  ) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "min_profit_margin_pct must be a finite number between 0 and 100",
      400
    );
  }
  if (!Array.isArray(value.allowed_campaign_channels) || value.allowed_campaign_channels.length === 0) {
    throw new OrchestratorError(
      "INVALID_REQUEST",
      "allowed_campaign_channels must be a non-empty array",
      400
    );
  }
  for (const ch of value.allowed_campaign_channels) {
    if (typeof ch !== "string" || !VALID_CHANNELS.has(ch)) {
      throw new OrchestratorError(
        "INVALID_REQUEST",
        `Invalid channel "${String(ch)}" in allowed_campaign_channels`,
        400
      );
    }
  }
  if (!Array.isArray(value.excluded_days)) {
    throw new OrchestratorError("INVALID_REQUEST", "excluded_days must be an array", 400);
  }
  for (const day of value.excluded_days) {
    if (typeof day !== "string" || !VALID_WEEKDAYS.has(day)) {
      throw new OrchestratorError(
        "INVALID_REQUEST",
        `Invalid weekday "${String(day)}" in excluded_days`,
        400
      );
    }
  }

  const rules: CampaignRules = {
    monthly_budget_pkr: value.monthly_budget_pkr,
    max_discount_pct: value.max_discount_pct,
    min_profit_margin_pct: value.min_profit_margin_pct,
    allowed_campaign_channels: [...value.allowed_campaign_channels],
    excluded_days: [...value.excluded_days],
  };

  try {
    validateCampaignRules(rules);
  } catch (err) {
    throw new OrchestratorError("INVALID_REQUEST", (err as Error).message, 400);
  }

  return rules;
}

function rulesMatch(a: CampaignRules, b: CampaignRules): boolean {
  return (
    a.monthly_budget_pkr === b.monthly_budget_pkr &&
    a.max_discount_pct === b.max_discount_pct &&
    a.min_profit_margin_pct === b.min_profit_margin_pct &&
    a.allowed_campaign_channels.length === b.allowed_campaign_channels.length &&
    a.allowed_campaign_channels.every((v, i) => v === b.allowed_campaign_channels[i]) &&
    a.excluded_days.length === b.excluded_days.length &&
    a.excluded_days.every((v, i) => v === b.excluded_days[i])
  );
}

function sendKnownError(err: unknown, res: Response): void {
  if (
    err instanceof OrchestratorError ||
    err instanceof SessionStoreError ||
    err instanceof GeminiClientError
  ) {
    res.status(err.httpStatus).json({
      error: {
        code: err.code,
        message: sanitizeErrorMessage(err.message),
      },
    });
    return;
  }

  const message =
    err instanceof Error ? sanitizeErrorMessage(err.message) : "Internal server error";
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message,
    },
  });
}

export function createAgentRouter(deps: AgentRouterDeps): Router {
  const router = Router();
  const nowFn = deps.now ?? (() => Date.now());

  // POST /api/agent/query
  router.post("/query", async (req: Request, res: Response) => {
    try {
      if (!isPlainObject(req.body)) {
        throw new OrchestratorError("INVALID_REQUEST", "Request body must be a JSON object", 400);
      }
      assertAllowedKeys(
        req.body,
        ["sessionId", "investigationId", "newInvestigation", "message"],
        "request body"
      );

      if (typeof req.body.message !== "string" || req.body.message.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "message must be a non-empty string", 400);
      }
      if (
        req.body.sessionId !== undefined &&
        (typeof req.body.sessionId !== "string" || req.body.sessionId.trim().length === 0)
      ) {
        throw new OrchestratorError("INVALID_REQUEST", "sessionId must be a non-empty string", 400);
      }
      if (
        req.body.investigationId !== undefined &&
        (typeof req.body.investigationId !== "string" || req.body.investigationId.trim().length === 0)
      ) {
        throw new OrchestratorError(
          "INVALID_REQUEST",
          "investigationId must be a non-empty string",
          400
        );
      }
      if (
        req.body.newInvestigation !== undefined &&
        typeof req.body.newInvestigation !== "boolean"
      ) {
        throw new OrchestratorError("INVALID_REQUEST", "newInvestigation must be a boolean", 400);
      }
      if (req.body.investigationId !== undefined && req.body.sessionId === undefined) {
        throw new OrchestratorError(
          "INVALID_REQUEST",
          "investigationId requires sessionId",
          400
        );
      }
      if (req.body.investigationId !== undefined && req.body.newInvestigation === true) {
        throw new OrchestratorError(
          "INVALID_REQUEST",
          "Cannot specify both investigationId and newInvestigation: true",
          400
        );
      }
      if (
        req.body.sessionId !== undefined &&
        req.body.investigationId === undefined &&
        req.body.newInvestigation !== true
      ) {
        throw new OrchestratorError(
          "INVALID_REQUEST",
          "sessionId requires either investigationId to continue or newInvestigation: true to start a new investigation",
          400
        );
      }

      const result = await runInvestigationTurn(
        {
          ownerUid: req.firebaseUser!.uid,
          bundle: deps.getData(),
          geminiClient: deps.geminiClient,
          sessionStore: deps.sessionStore,
          now: nowFn,
        },
        {
          sessionId: req.body.sessionId as string | undefined,
          investigationId: req.body.investigationId as string | undefined,
          newInvestigation: req.body.newInvestigation as boolean | undefined,
          message: req.body.message,
        }
      );

      res.status(200).json(result);
    } catch (err) {
      sendKnownError(err, res);
    }
  });

  // POST /api/agent/approve
  // Synchronous check-and-commit (no await between validation and state mutation)
  // prevents concurrent double-spending inside Node's single-threaded event loop.
  router.post("/approve", (req: Request, res: Response) => {
    try {
      if (!isPlainObject(req.body)) {
        throw new OrchestratorError("INVALID_REQUEST", "Request body must be a JSON object", 400);
      }
      assertAllowedKeys(req.body, ["sessionId", "proposalId"], "request body");

      const { sessionId, proposalId } = req.body;
      if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "sessionId must be a non-empty string", 400);
      }
      if (typeof proposalId !== "string" || proposalId.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "proposalId must be a non-empty string", 400);
      }

      const session = deps.sessionStore.requireSessionForOwner(sessionId, req.firebaseUser!.uid);
      const proposal: CampaignProposal | undefined = session.proposals.get(proposalId);
      if (!proposal) {
        throw new SessionStoreError(
          "PROPOSAL_NOT_FOUND",
          `Proposal "${proposalId}" was not found in session "${sessionId}".`,
          404
        );
      }

      // Safe idempotency for repeated approval of an already-approved proposal
      if (proposal.status === "APPROVED") {
        res.status(200).json({
          sessionId,
          proposal: structuredClone(proposal),
          idempotent: true,
          executed: false,
          budgetScope: deps.sessionStore.getBudgetScope(sessionId),
        });
        return;
      }

      if (proposal.status !== "PENDING_APPROVAL") {
        throw new SessionStoreError(
          "PROPOSAL_NOT_APPROVABLE",
          `Proposal "${proposalId}" cannot be approved because its status is ${proposal.status}.`,
          409
        );
      }

      const nowIso = new Date(nowFn()).toISOString();

      // Reject stale proposals if active session rules changed after creation
      if (!rulesMatch(proposal.rulesSnapshot, session.activeRules)) {
        proposal.status = "INVALIDATED";
        proposal.decidedAt = nowIso;
        proposal.invalidationReason = "Active campaign constraints changed after proposal creation";
        throw new SessionStoreError(
          "PROPOSAL_NOT_APPROVABLE",
          `Proposal "${proposalId}" is stale and has been invalidated because campaign constraints changed.`,
          409
        );
      }

      // Independently revalidate against authoritative backend data & session spend
      const recheck = validateCampaign(deps.getData(), {
        campaignId: proposal.campaignId,
        ...(proposal.targetSegment !== undefined
          ? { targetSegment: proposal.targetSegment }
          : {}),
        assumptions: proposal.assumptions,
        campaignRules: session.activeRules,
        previouslyApprovedDiscountSpendPkr: session.sessionApprovedDiscountSpendPkr,
      });

      if (!recheck.valid || recheck.recalculatedFinancials === null) {
        proposal.status = "INVALIDATED";
        proposal.decidedAt = nowIso;
        proposal.invalidationReason =
          recheck.violations.map((v) => v.message).join("; ") ||
          "Proposal failed backend revalidation";
        const isBudget = recheck.violations.some((v) => v.code === "BUDGET_EXCEEDED");
        res.status(409).json({
          error: {
            code: isBudget ? "BUDGET_EXCEEDED" : "PROPOSAL_NOT_APPROVABLE",
            message: sanitizeErrorMessage(proposal.invalidationReason),
            violations: recheck.violations,
          },
          proposal: structuredClone(proposal),
          budgetScope: deps.sessionStore.getBudgetScope(sessionId),
        });
        return;
      }

      const approvedDiscountPkr = recheck.recalculatedFinancials.discountExpenditurePkr;

      // Atomic synchronous commit: record spend once, mark immutable APPROVED (executed: false)
      deps.sessionStore.recordApprovedDiscountSpend(sessionId, approvedDiscountPkr);
      proposal.status = "APPROVED";
      proposal.executed = false;
      proposal.decidedAt = nowIso;
      proposal.validation = structuredClone(recheck);

      res.status(200).json({
        sessionId,
        proposal: structuredClone(proposal),
        idempotent: false,
        executed: false,
        budgetScope: deps.sessionStore.getBudgetScope(sessionId),
      });
    } catch (err) {
      sendKnownError(err, res);
    }
  });

  // POST /api/agent/reject
  router.post("/reject", (req: Request, res: Response) => {
    try {
      if (!isPlainObject(req.body)) {
        throw new OrchestratorError("INVALID_REQUEST", "Request body must be a JSON object", 400);
      }
      assertAllowedKeys(req.body, ["sessionId", "proposalId", "feedback"], "request body");

      const { sessionId, proposalId, feedback } = req.body;
      if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "sessionId must be a non-empty string", 400);
      }
      if (typeof proposalId !== "string" || proposalId.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "proposalId must be a non-empty string", 400);
      }
      if (typeof feedback !== "string" || feedback.trim().length === 0) {
        throw new OrchestratorError(
          "INVALID_REQUEST",
          "feedback must be a non-empty string when rejecting a proposal",
          400
        );
      }

      const session = deps.sessionStore.requireSessionForOwner(sessionId, req.firebaseUser!.uid);
      const proposal = session.proposals.get(proposalId);
      if (!proposal) {
        throw new SessionStoreError(
          "PROPOSAL_NOT_FOUND",
          `Proposal "${proposalId}" was not found in session "${sessionId}".`,
          404
        );
      }

      if (proposal.status !== "PENDING_APPROVAL") {
        throw new SessionStoreError(
          "PROPOSAL_NOT_APPROVABLE",
          `Proposal "${proposalId}" cannot be rejected because its status is ${proposal.status}.`,
          409
        );
      }

      proposal.status = "REJECTED";
      proposal.rejectionFeedback = feedback.trim();
      proposal.decidedAt = new Date(nowFn()).toISOString();

      res.status(200).json({
        sessionId,
        proposal: structuredClone(proposal),
        executed: false,
        budgetScope: deps.sessionStore.getBudgetScope(sessionId),
      });
    } catch (err) {
      sendKnownError(err, res);
    }
  });

  // POST /api/agent/constraints
  router.post("/constraints", (req: Request, res: Response) => {
    try {
      if (!isPlainObject(req.body)) {
        throw new OrchestratorError("INVALID_REQUEST", "Request body must be a JSON object", 400);
      }
      assertAllowedKeys(req.body, ["sessionId", "campaignRules"], "request body");

      const { sessionId, campaignRules } = req.body;
      if (typeof sessionId !== "string" || sessionId.trim().length === 0) {
        throw new OrchestratorError("INVALID_REQUEST", "sessionId must be a non-empty string", 400);
      }

      const nextRules = validateStrictCampaignRules(campaignRules);
      const session = deps.sessionStore.requireSessionForOwner(sessionId, req.firebaseUser!.uid);
      const rulesChanged = !rulesMatch(session.activeRules, nextRules);

      const activeRules = deps.sessionStore.updateActiveRules(sessionId, nextRules);
      const invalidatedProposals = rulesChanged
        ? deps.sessionStore.invalidatePendingProposals(
            sessionId,
            "Campaign constraints updated; fresh validation and merchant approval required."
          )
        : [];

      res.status(200).json({
        sessionId,
        activeRules,
        invalidatedProposals,
        budgetScope: deps.sessionStore.getBudgetScope(sessionId),
      });
    } catch (err) {
      sendKnownError(err, res);
    }
  });

  router.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    sendKnownError(err, res);
  });

  return router;
}
