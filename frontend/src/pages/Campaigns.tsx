import { useEffect, useRef, useState } from "react";
import type { CampaignProposal, DashboardData } from "../types";
import { SEGMENT_LABELS } from "../types";
import { ApiError, postAgentApprove, postAgentReject } from "../services/api";
import { useWorkspace } from "../state/WorkspaceContext";
import { formatChannel, formatPkr, formatPct } from "../utils/format";

interface CampaignsProps {
  data: DashboardData;
}

type Decision =
  | { kind: "approve"; proposal: CampaignProposal }
  | { kind: "reject"; proposal: CampaignProposal; feedback: string };

function formattedDate(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value : new Date(timestamp).toLocaleString();
}

function available(value: number | null | undefined, formatter: (number: number) => string): string {
  return value === null || value === undefined ? "Not available" : formatter(value);
}

export function Campaigns(_props: CampaignsProps) {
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
  } = useWorkspace();
  const [feedbackByProposal, setFeedbackByProposal] = useState<Record<string, string>>({});
  const [decision, setDecision] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const requestPending = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sessionExpired = Boolean(sessionId && expiredSessionId === sessionId);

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
                          onChange={(event) => setFeedbackByProposal((current) => ({ ...current, [proposal.proposalId]: event.target.value }))}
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
