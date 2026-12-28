import { useEffect, useRef, useState } from "react";
import type { CampaignProposal, CampaignRules } from "../types";
import { SEGMENT_LABELS } from "../types";
import { ApiError, postAgentApprove, postAgentConstraints, postAgentReject } from "../services/api";
import { useWorkspace } from "../state/WorkspaceContext";
import { formatChannel, formatPkr, formatPct } from "../utils/format";

interface CampaignsProps {
  campaignRules?: CampaignRules;
}

type Decision =
  | { kind: "approve"; proposal: CampaignProposal }
  | { kind: "reject"; proposal: CampaignProposal; feedback: string };

interface CampaignRulesDraft {
  monthly_budget_pkr: string;
  max_discount_pct: string;
  min_profit_margin_pct: string;
  allowed_campaign_channels: string[];
  excluded_days: string[];
}

const CHANNEL_OPTIONS = [
  ["dine_in", "Dine-in"],
  ["takeaway", "Takeaway"],
  ["delivery", "Delivery"],
] as const;
const WEEKDAY_OPTIONS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function toRulesDraft(rules?: CampaignRules): CampaignRulesDraft {
  if (!rules) {
    return {
      monthly_budget_pkr: "",
      max_discount_pct: "",
      min_profit_margin_pct: "",
      allowed_campaign_channels: [],
      excluded_days: [],
    };
  }
  return {
    monthly_budget_pkr: String(rules.monthly_budget_pkr),
    max_discount_pct: String(rules.max_discount_pct),
    min_profit_margin_pct: String(rules.min_profit_margin_pct),
    allowed_campaign_channels: [...rules.allowed_campaign_channels],
    excluded_days: [...rules.excluded_days],
  };
}

function checkedRules(draft: CampaignRulesDraft): { rules?: CampaignRules; error?: string } {
  const parseNumber = (value: string): number | undefined => {
    if (value.trim() === "") return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const budget = parseNumber(draft.monthly_budget_pkr);
  const maxDiscount = parseNumber(draft.max_discount_pct);
  const minMargin = parseNumber(draft.min_profit_margin_pct);
  if (budget === undefined) return { error: "Monthly budget must be a finite number greater than zero." };
  if (budget <= 0) return { error: "Monthly budget must be greater than zero." };
  if (maxDiscount === undefined || maxDiscount < 0 || maxDiscount > 100) {
    return { error: "Maximum discount must be a finite number from 0 to 100." };
  }
  if (minMargin === undefined || minMargin < 0 || minMargin > 100) {
    return { error: "Minimum contribution margin must be a finite number from 0 to 100." };
  }
  if (draft.allowed_campaign_channels.length === 0) {
    return { error: "Select at least one allowed campaign channel." };
  }
  const channelOrder = CHANNEL_OPTIONS.map(([channel]) => channel);
  const weekdayOrder = [...WEEKDAY_OPTIONS];
  return {
    rules: {
      monthly_budget_pkr: budget,
      max_discount_pct: maxDiscount,
      min_profit_margin_pct: minMargin,
      allowed_campaign_channels: channelOrder.filter((item) => draft.allowed_campaign_channels.includes(item)),
      excluded_days: weekdayOrder.filter((item) => draft.excluded_days.includes(item)),
    },
  };
}

function formattedDate(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value : new Date(timestamp).toLocaleString();
}

function available(value: number | null | undefined, formatter: (number: number) => string): string {
  return value === null || value === undefined ? "Not available" : formatter(value);
}

export function Campaigns({ campaignRules }: CampaignsProps) {
  const {
    sessionId,
    budgetScope,
    proposals,
    applyProposalUpdate,
    expiredSessionId,
    unavailableProposals,
    backendConfirmedProposals,
    markSessionExpired,
    markProposalUnavailable,
    clearProposalUnavailable,
    workspace,
    applyConstraintsResponse,
  } = useWorkspace();
  const [feedbackByProposal, setFeedbackByProposal] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const requestPending = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionExpired = Boolean(sessionId && expiredSessionId === sessionId);
  const rulesSnapshot = workspace.campaignRulesSnapshot?.sessionId === sessionId
    ? workspace.campaignRulesSnapshot
    : null;
  const activeRulesSource = rulesSnapshot?.rules ?? campaignRules;
  const rulesAvailable = activeRulesSource !== undefined;
  const [rulesDraft, setRulesDraft] = useState<CampaignRulesDraft>(() =>
    toRulesDraft(activeRulesSource)
  );
  const [constraintsBusy, setConstraintsBusy] = useState(false);
  const constraintsPending = useRef(false);
  const activeSessionRef = useRef(sessionId);
  activeSessionRef.current = sessionId;
  const [constraintsError, setConstraintsError] = useState<string | null>(null);
  const [constraintsNotice, setConstraintsNotice] = useState<string | null>(null);

  useEffect(() => {
    setRulesDraft(toRulesDraft(activeRulesSource));
    setConstraintsError(null);
  }, [sessionId, rulesSnapshot, campaignRules]);

  function cancelRulesEdit() {
    setRulesDraft(toRulesDraft(activeRulesSource));
    setConstraintsError(null);
    setConstraintsNotice(null);
  }

  async function saveRules() {
    if (constraintsPending.current || !rulesAvailable || !sessionId || sessionExpired) return;
    const checked = checkedRules(rulesDraft);
    if (!checked.rules) {
      setConstraintsError(checked.error ?? "Review the campaign rules and try again.");
      setConstraintsNotice(null);
      return;
    }
    const submittedSessionId = sessionId;
    constraintsPending.current = true;
    setConstraintsBusy(true);
    setConstraintsError(null);
    setConstraintsNotice(null);
    try {
      const response = await postAgentConstraints(submittedSessionId, checked.rules);
      if (activeSessionRef.current !== submittedSessionId) {
        setConstraintsError("The active session changed while this request was pending. The response was not applied to the current workspace.");
        return;
      }
      applyConstraintsResponse(response);
      setRulesDraft(toRulesDraft(response.activeRules));
      setConstraintsNotice(
        `${response.invalidatedProposals.length} pending proposal${response.invalidatedProposals.length === 1 ? " was" : "s were"} invalidated. Each requires fresh validation and merchant approval; no replacement proposal was generated and no campaign was executed.`
      );
    } catch (cause) {
      if (cause instanceof ApiError) {
        const detail = `${cause.code ? `${cause.code}: ` : ""}${cause.message}`;
        if (cause.code === "SESSION_NOT_FOUND_OR_EXPIRED" || cause.code === "SESSION_EXPIRED_PROTECTED") {
          markSessionExpired(submittedSessionId);
          setConstraintsError(cause.code === "SESSION_NOT_FOUND_OR_EXPIRED"
            ? `The backend session is unavailable or expired. No replacement session was created and this request was not retried. ${detail}`
            : `The backend reports that this session expired while protected proposals remain. No retry was made. ${detail}`);
        } else if (cause.code === "INVALID_REQUEST") {
          setConstraintsError(`The backend rejected the constraint values. Review the fields and try again. ${detail}`);
        } else {
          setConstraintsError(detail);
        }
      } else {
        setConstraintsError(cause instanceof Error ? cause.message : "Unable to save campaign constraints.");
      }
    } finally {
      constraintsPending.current = false;
      setConstraintsBusy(false);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (decision && !dialog.open) dialog.showModal();
    if (!decision && dialog.open) dialog.close();
  }, [decision]);

  function openApprove(proposal: CampaignProposal) {
    setError(null);
    setNotice(null);
    setDecision({ kind: "approve", proposal });
  }

  function openReject(proposal: CampaignProposal) {
    const feedback = (feedbackByProposal[proposal.proposalId] ?? "").trim();
    if (!feedback) {
      setError("Enter non-empty rejection feedback before continuing.");
      return;
    }
    setError(null);
    setNotice(null);
    setDecision({ kind: "reject", proposal, feedback });
  }

  async function confirmDecision() {
    if (!decision || !sessionId || requestPending.current || sessionExpired) return;
    requestPending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    const selected = decision;
    const proposalId = selected.proposal.proposalId;
    try {
      const response = selected.kind === "approve"
        ? await postAgentApprove(sessionId, proposalId)
        : await postAgentReject(sessionId, proposalId, selected.feedback.trim());
      applyProposalUpdate(response.proposal, response.budgetScope);
      clearProposalUnavailable(sessionId, proposalId);
      setNotice(selected.kind === "approve"
        ? "Approval recorded. No campaign was executed or sent."
        : "Rejection recorded. The campaign was not executed or sent.");
      setDecision(null);
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.code === "SESSION_NOT_FOUND_OR_EXPIRED") {
          markSessionExpired(sessionId);
          setError("This backend session is no longer available (it may have expired). Its locally stored proposals cannot be acted on. Start a fresh investigation to create a new session; no replacement session was created.");
        } else if (cause.proposal) {
          applyProposalUpdate(cause.proposal, cause.budgetScope);
          clearProposalUnavailable(sessionId, proposalId);
          setError(
            `The backend returned the authoritative status ${cause.proposal.status}${cause.proposal.invalidationReason ? `: ${cause.proposal.invalidationReason}` : cause.message ? `. ${cause.message}` : "."}`
          );
        } else if (cause.code === "PROPOSAL_NOT_FOUND") {
          markProposalUnavailable(sessionId, proposalId, "not_found");
          setError("This proposal was not found in the backend session. The locally persisted copy is not evidence that it is still pending.");
        } else if (cause.code === "PROPOSAL_NOT_APPROVABLE") {
          markProposalUnavailable(sessionId, proposalId, "not_approvable");
          setError(`The backend says this proposal is not approvable: ${cause.message} No authoritative proposal snapshot was included, so the local status remains unverified.`);
        } else {
          setError(cause.message);
        }
      } else {
        setError(cause instanceof Error ? cause.message : "Unable to record this merchant decision.");
      }
      setDecision(null);
    } finally {
      requestPending.current = false;
      setBusy(false);
    }
  }

  const counts = {
    pending: proposals.filter((proposal) => proposal.status === "PENDING_APPROVAL").length,
    approved: proposals.filter((proposal) => proposal.status === "APPROVED").length,
    rejected: proposals.filter((proposal) => proposal.status === "REJECTED").length,
    invalidated: proposals.filter((proposal) => proposal.status === "INVALIDATED").length,
  };

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">MERCHANT DECISIONS</div>
          <h1>Campaign proposals</h1>
          <p>Review backend-provided validation and financials before recording an approval or rejection.</p>
          <p className="inv-note" style={{ marginTop: 6 }}>
            {sessionId ? `Shared session ${sessionId}.` : "No investigation session is active."}{" "}
            {budgetScope
              ? `Approved campaign spend ${formatPkr(budgetScope.sessionApprovedDiscountSpendPkr)} of ${formatPkr(budgetScope.monthlyBudgetLimitPkr)}.`
              : "No budget scope reported by the backend yet."}
          </p>
        </div>
      </section>

      {!sessionExpired && sessionId && (
        <p className="campaign-session-note" role="note">
          Backend session availability is not independently checked. A locally persisted status is a saved snapshot, not live synchronization; the backend is consulted only when you confirm an action.
        </p>
      )}
      {!sessionId && (
        <p className="campaign-session-note" role="note">Proposals below are local workspace history. No backend session is available to verify or change their status.</p>
      )}
      {sessionExpired && (
        <div className="campaign-feedback campaign-feedback-error" role="alert">
          This backend session is no longer available (it may have expired). Approval and rejection are disabled. Start a fresh investigation to create a new session; no replacement was created automatically.
        </div>
      )}
      {error && <div className="campaign-feedback campaign-feedback-error" role="alert">{error}</div>}
      {notice && <div className="campaign-feedback" role="status">{notice}</div>}

      <section className="campaign-status-summary" aria-label="Locally persisted proposal counts">
        <div><span>Pending approval</span><strong>{counts.pending}</strong></div>
        <div><span>Approved</span><strong>{counts.approved}</strong></div>
        <div><span>Rejected</span><strong>{counts.rejected}</strong></div>
        <div><span>Invalidated</span><strong>{counts.invalidated}</strong></div>
        <p>Counts reflect locally persisted proposal snapshots, not a live backend list.</p>
      </section>

      <section className="campaign-constraints panel" aria-labelledby="campaign-constraints-title">
        <div className="panel-heading">
          <div><div className="eyebrow">SESSION CAMPAIGN RULES</div><h2 id="campaign-constraints-title">Campaign constraints</h2></div>
          <span className="panel-tag">{rulesSnapshot ? "Locally saved snapshot" : "Baseline defaults"}</span>
        </div>
        <p className="campaign-constraints-intro">
          {rulesSnapshot
            ? `Restored from this browser's workspace for session ${rulesSnapshot.sessionId}. This snapshot has not been independently verified against the backend.`
            : rulesAvailable
              ? "These are baseline/default values, not verified active rules for a backend session."
              : "Campaign rules could not be loaded. Proposal review remains available, but constraint editing is disabled until rules load."}
        </p>
        <p className="campaign-session-note campaign-rules-scope-note">
          Rules are session-scoped. The backend stores sessions in memory and they may expire. Locally persisted rules are snapshots, not proof of current backend state. Saving changed constraints can invalidate every pending proposal in this session. This is not a permanent restaurant-wide setting.
        </p>
        {budgetScope && (
          <div className="campaign-budget-scope" aria-label="Backend-returned session budget scope">
            <span>Session-approved discount spend</span><strong>{formatPkr(budgetScope.sessionApprovedDiscountSpendPkr)}</strong>
            <span>Monthly budget limit</span><strong>{formatPkr(budgetScope.monthlyBudgetLimitPkr)}</strong>
            <p>{budgetScope.note} Previously approved spend is not reversed if the limit is lowered; spend may exceed the current limit.</p>
          </div>
        )}
        <div className="campaign-rules-fields">
          <label className="field">
            <span>MONTHLY BUDGET (PKR)</span>
            <input
              type="number"
              min="0.01"
              step="any"
              inputMode="decimal"
              value={rulesDraft.monthly_budget_pkr}
              disabled={constraintsBusy || !rulesAvailable}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setRulesDraft((current) => ({ ...current, monthly_budget_pkr: value }));
              }}
            />
          </label>
          <label className="field">
            <span>MAXIMUM DISCOUNT (%)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="any"
              inputMode="decimal"
              value={rulesDraft.max_discount_pct}
              disabled={constraintsBusy || !rulesAvailable}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setRulesDraft((current) => ({ ...current, max_discount_pct: value }));
              }}
            />
          </label>
          <label className="field">
            <span>MINIMUM CONTRIBUTION MARGIN (%)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="any"
              inputMode="decimal"
              value={rulesDraft.min_profit_margin_pct}
              disabled={constraintsBusy || !rulesAvailable}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setRulesDraft((current) => ({ ...current, min_profit_margin_pct: value }));
              }}
            />
          </label>
        </div>
        <fieldset className="campaign-rules-choice-group" disabled={constraintsBusy || !rulesAvailable}>
          <legend>Allowed campaign channels <span>(select at least one)</span></legend>
          <div className="campaign-rules-options">
            {CHANNEL_OPTIONS.map(([value, label]) => (
              <label key={value}>
                <input type="checkbox" checked={rulesDraft.allowed_campaign_channels.includes(value)} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setRulesDraft((current) => ({ ...current, allowed_campaign_channels: checked ? [...current.allowed_campaign_channels, value] : current.allowed_campaign_channels.filter((item) => item !== value) }));
                }} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="campaign-rules-choice-group" disabled={constraintsBusy || !rulesAvailable}>
          <legend>Excluded weekdays <span>(none is valid)</span></legend>
          <div className="campaign-rules-options campaign-weekday-options">
            {WEEKDAY_OPTIONS.map((day) => (
              <label key={day}>
                <input type="checkbox" checked={rulesDraft.excluded_days.includes(day)} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setRulesDraft((current) => ({ ...current, excluded_days: checked ? [...current.excluded_days, day] : current.excluded_days.filter((item) => item !== day) }));
                }} />
                {day}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="campaign-constraints-warning" role="note">Changing any constraint value invalidates all pending proposals in this session. Approved and rejected proposals are not changed by this endpoint.</p>
        {constraintsError && <div className="campaign-feedback campaign-feedback-error" role="alert">{constraintsError}</div>}
        {constraintsNotice && <div className="campaign-feedback" role="status">{constraintsNotice}</div>}
        {!sessionId && <p className="campaign-note">Start an investigation to create a backend session before saving constraints.</p>}
        {sessionExpired && <p className="campaign-note">The backend session is known to be expired or unavailable. Saving constraints is disabled; start a fresh investigation to create a new session.</p>}
        <div className="campaign-rules-actions">
          <button className="btn-secondary" type="button" disabled={constraintsBusy || !rulesAvailable} onClick={cancelRulesEdit}>Cancel</button>
          <button className="btn-primary" type="button" disabled={constraintsBusy || !rulesAvailable || !sessionId || sessionExpired} onClick={() => void saveRules()}>{constraintsBusy ? "Saving…" : "Save changes"}</button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div><div className="eyebrow">SHARED WORKSPACE HISTORY</div><h2>Proposals</h2></div>
          <span className="panel-tag">Saved snapshots</span>
        </div>
        {proposals.length === 0 ? (
          <p className="evidence-empty">No persisted campaign proposals. Ask the investigation agent to compare and validate campaign options.</p>
        ) : (
          <div className="campaign-proposal-list">
            {proposals.map((proposal) => {
              const unavailable = unavailableProposals?.sessionId === sessionId
                ? unavailableProposals.proposalIds.includes(proposal.proposalId)
                : false;
              const locallyPending = proposal.status === "PENDING_APPROVAL";
              const actionable = Boolean(sessionId) && !sessionExpired && !unavailable && locallyPending && proposal.validation.valid && proposal.validation.checks.every((check) => check.passed);
              const financials = proposal.validation.recalculatedFinancials;
              const assumptions = proposal.validation.assumptionsUsed;
              const verificationLabel = unavailable
                ? unavailableProposals?.reasons[proposal.proposalId] === "not_found"
                  ? "NOT FOUND IN BACKEND"
                  : "NOT APPROVABLE IN BACKEND"
                : backendConfirmedProposals?.sessionId === sessionId && backendConfirmedProposals.proposalIds.includes(proposal.proposalId)
                  ? "BACKEND RESPONSE · NOT LIVE"
                  : "LOCAL SNAPSHOT · UNVERIFIED";
              const visibleStatus = unavailable
                ? unavailableProposals?.reasons[proposal.proposalId] === "not_found"
                  ? "NOT FOUND"
                  : "NOT APPROVABLE"
                : backendConfirmedProposals?.sessionId === sessionId && backendConfirmedProposals.proposalIds.includes(proposal.proposalId)
                  ? proposal.status.replaceAll("_", " ")
                  : `LOCAL · ${proposal.status.replaceAll("_", " ")}`;
              return (
                <article className="campaign-proposal" key={proposal.proposalId}>
                  <div className="campaign-proposal-heading">
                    <div>
                      <div className="eyebrow">{proposal.targetSegment ? SEGMENT_LABELS[proposal.targetSegment] : "CAMPAIGN PROPOSAL"}</div>
                      <h3>{proposal.campaignId || proposal.proposalId}</h3>
                      <p className="evidence-empty">Proposal ID: {proposal.proposalId} · Created {formattedDate(proposal.createdAt)}</p>
                    </div>
                    <div className="campaign-proposal-badges">
                      <span className={`campaign-status campaign-status-${proposal.status.toLowerCase()}`}>{visibleStatus}</span>
                      <span className="campaign-snapshot-badge">{verificationLabel}</span>
                    </div>
                  </div>

                  <div className="campaign-metrics">
                    <Metric label="Eligible customers" value={String(assumptions.eligibleCustomerCount)} />
                    <Metric label="Eligible count source" value={proposal.validation.eligibleCustomerCountSource === "verified_segment" ? "Verified segment count" : "Explicit assumption"} />
                    <Metric label="Discount" value={formatPct(assumptions.discountPct)} />
                    <Metric label="Channel" value={formatChannel(assumptions.channel)} />
                    <Metric label="Expected redemption count" value={available(financials?.derivedRedemptionCount, (value) => String(value))} />
                    <Metric label="Expected redemption rate" value={formatPct(assumptions.expectedRedemptionRate * 100)} />
                    <Metric label="Gross revenue" value={available(financials?.grossRevenuePkr, formatPkr)} />
                    <Metric label="Eligible gross revenue" value={available(financials?.eligibleGrossRevenuePkr, formatPkr)} />
                    <Metric label="Discount expenditure" value={available(financials?.discountExpenditurePkr, formatPkr)} />
                    <Metric label="Discounted revenue" value={available(financials?.discountedRevenuePkr, formatPkr)} />
                    <Metric label="Food cost" value={available(financials?.foodCostPkr, formatPkr)} />
                    <Metric label="Contribution profit" value={available(financials?.contributionProfitPkr, formatPkr)} />
                    <Metric label="Contribution margin" value={financials?.zeroDenominatorFlagged ? "Not available" : available(financials?.contributionMarginPct, formatPct)} />
                    <Metric label="Remaining session budget before" value={formatPkr(proposal.validation.remainingBudgetBeforePkr)} />
                    <Metric label="Remaining session budget after" value={available(proposal.validation.remainingBudgetAfterPkr, formatPkr)} />
                  </div>

                  <div className="campaign-validation">
                    <h4>Backend validation checks</h4>
                    {proposal.validation.checks.length === 0
                      ? <p className="evidence-empty">No individual checks were returned.</p>
                      : <ul>{proposal.validation.checks.map((check, index) => (
                        <li className={check.passed ? "campaign-check-passed" : "campaign-check-failed"} key={`${check.name}-${index}`}>
                          <div className="campaign-check-heading"><strong>{check.name}</strong><span>{check.passed ? "Passed" : "Failed"}</span></div>
                          <p>Actual: {String(check.actualValue)} · Limit: {String(check.limitValue)}</p>
                          <p>{check.message}</p>
                        </li>
                      ))}</ul>}
                    {proposal.validation.violations.length > 0 && (
                      <div className="campaign-violations"><strong>Violations</strong><ul>{proposal.validation.violations.map((violation, index) => <li key={`${violation.code}-${index}`}>{violation.message}</li>)}</ul></div>
                    )}
                  </div>

                  {proposal.invalidationReason && <p className="campaign-note">Backend invalidation reason: {proposal.invalidationReason}</p>}
                  {proposal.supersededByProposalId && <p className="campaign-note">Superseded by proposal {proposal.supersededByProposalId}.</p>}
                  {proposal.rejectionFeedback && <p className="campaign-note">Merchant feedback: {proposal.rejectionFeedback}</p>}
                  {proposal.decidedAt && <p className="campaign-note">Decision recorded {formattedDate(proposal.decidedAt)}.</p>}

                  {locallyPending && !unavailable && (
                    <div className="campaign-actions">
                      <label className="field campaign-feedback-field">
                        <span>REJECTION FEEDBACK (REQUIRED TO REJECT)</span>
                        <input
                          value={feedbackByProposal[proposal.proposalId] ?? ""}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            setFeedbackByProposal((current) => ({
                              ...current,
                              [proposal.proposalId]: value,
                            }));
                          }}
                          placeholder="Why is this proposal being rejected?"
                          disabled={!actionable || busy}
                        />
                      </label>
                      <div className="campaign-action-buttons">
                        <button className="btn-secondary" type="button" disabled={!actionable || busy || !(feedbackByProposal[proposal.proposalId] ?? "").trim()} onClick={() => openReject(proposal)}>Reject proposal</button>
                        <button className="btn-primary" type="button" disabled={!actionable || busy} onClick={() => openApprove(proposal)}>Approve proposal</button>
                      </div>
                    </div>
                  )}
                  {locallyPending && !proposal.validation.valid && <p className="campaign-note">The saved backend validation failed. This proposal cannot be approved from this page.</p>}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <dialog
        className="campaign-confirm-dialog"
        ref={dialogRef}
        aria-labelledby="campaign-confirm-title"
        aria-describedby="campaign-confirm-description"
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setDecision(null);
        }}
      >
        {decision && (
          <>
            <div className="eyebrow">MERCHANT DECISION</div>
            <h2 id="campaign-confirm-title">Confirm {decision.kind === "approve" ? "approval" : "rejection"}</h2>
            <div id="campaign-confirm-description" className="campaign-confirm-content">
              <p><strong>Campaign:</strong> {decision.proposal.campaignId || decision.proposal.proposalId}</p>
              <p><strong>Proposal ID:</strong> {decision.proposal.proposalId}</p>
              {decision.kind === "approve" ? (
                <>
                  <p><strong>Expected discount expenditure:</strong> {available(decision.proposal.validation.recalculatedFinancials?.discountExpenditurePkr, formatPkr)}</p>
                  <p><strong>Expected contribution profit:</strong> {available(decision.proposal.validation.recalculatedFinancials?.contributionProfitPkr, formatPkr)}</p>
                  <p><strong>Expected contribution margin:</strong> {decision.proposal.validation.recalculatedFinancials?.zeroDenominatorFlagged ? "Not available" : available(decision.proposal.validation.recalculatedFinancials?.contributionMarginPct, formatPct)}</p>
                  <p>Approval records your merchant decision only. It does not execute the campaign or send messages.</p>
                </>
              ) : (
                <p><strong>Rejection feedback:</strong> {decision.feedback}</p>
              )}
            </div>
            <div className="campaign-dialog-actions">
              <button className="btn-secondary" type="button" disabled={busy} onClick={() => setDecision(null)}>Cancel</button>
              <button className="btn-primary" type="button" disabled={busy || sessionExpired} onClick={() => void confirmDecision()}>{busy ? "Submitting…" : `Confirm ${decision.kind === "approve" ? "approval" : "rejection"}`}</button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div><span>{label}</span><strong>{value}</strong></div>;
}
