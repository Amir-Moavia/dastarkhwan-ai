import type {
  AgentResponseSource,
  CampaignAssumptions,
  CampaignProposalSummary,
  DiscountScope,
  EvidenceReferences,
  ToolExecutionTrace,
} from "../../types";
import { SEGMENT_LABELS } from "../../types";
import { formatChannel, formatPkr, formatPct } from "../../utils/format";

interface EvidenceDisplayProps {
  evidence: EvidenceReferences;
  responseSource?: AgentResponseSource;
  traces?: ToolExecutionTrace[];
  proposal?: CampaignProposalSummary;
  /** records: historical IDs only. provenance: classify every returned evidence class. */
  variant?: "records" | "provenance";
  compact?: boolean;
}

const PREVIEW_LIMIT = 8;

function formatPreview(ids: string[] | undefined): string {
  if (!ids || ids.length === 0) return "None cited";
  if (ids.length <= PREVIEW_LIMIT) return ids.join(", ");
  return `${ids.slice(0, PREVIEW_LIMIT).join(", ")} (+${ids.length - PREVIEW_LIMIT} more)`;
}

export function evidenceHasRecords(evidence: EvidenceReferences | undefined): boolean {
  if (!evidence) return false;
  return (
    (evidence.orderIds?.length ?? 0) > 0 ||
    (evidence.customerIds?.length ?? 0) > 0 ||
    (evidence.itemIds?.length ?? 0) > 0 ||
    (evidence.dateRanges?.length ?? 0) > 0
  );
}

function describeDiscountScope(scope: DiscountScope): string {
  if (scope.type === "full_basket") return "Full basket";
  if (scope.type === "selected_items") return `Selected items (${scope.itemIds.join(", ")})`;
  return `Categories (${scope.categories.join(", ")})`;
}

function AssumptionsList({ assumptions }: { assumptions: CampaignAssumptions }) {
  return (
    <div className="evidence-grid">
      <div className="evidence-row">
        <span>Eligible customers (assumption input)</span>
        <strong>{assumptions.eligibleCustomerCount}</strong>
      </div>
      <div className="evidence-row">
        <span>Expected redemption rate (0–1 assumption)</span>
        <strong>{assumptions.expectedRedemptionRate}</strong>
      </div>
      <div className="evidence-row">
        <span>Discount</span>
        <strong>{formatPct(assumptions.discountPct)}</strong>
      </div>
      <div className="evidence-row">
        <span>Discount scope</span>
        <strong>{describeDiscountScope(assumptions.discountScope)}</strong>
      </div>
      <div className="evidence-row">
        <span>Channel</span>
        <strong>{formatChannel(assumptions.channel)}</strong>
      </div>
      <div className="evidence-row">
        <span>Scheduled days</span>
        <strong>{assumptions.scheduledDays.join(", ") || "None returned"}</strong>
      </div>
      <div className="evidence-row">
        <span>Reference date</span>
        <strong>{assumptions.referenceDate}</strong>
      </div>
      {assumptions.simulationPeriod && (
        <div className="evidence-row">
          <span>Simulation period</span>
          <strong>
            {assumptions.simulationPeriod.startDate} to {assumptions.simulationPeriod.endDate}
          </strong>
        </div>
      )}
    </div>
  );
}

export function EvidenceDisplay({
  evidence,
  responseSource,
  traces,
  proposal,
  variant = "provenance",
  compact = false,
}: EvidenceDisplayProps) {
  const hasRecords = evidenceHasRecords(evidence);
  const summaries = (traces ?? []).filter((tr) => tr.resultSummary || tr.error || tr.status);
  const financials = proposal?.validation?.recalculatedFinancials ?? null;
  const assumptions = proposal?.assumptions;

  if (variant === "records") {
    if (!hasRecords) {
      return <p className="evidence-empty">No evidence references on this trace.</p>;
    }
    return (
      <div className={`evidence-box compact records-only`}>
        <div className="evidence-grid">
          <HistoricalRows evidence={evidence} />
        </div>
      </div>
    );
  }

  return (
    <div className={`evidence-box ${compact ? "compact" : ""}`}>
      <div className="evidence-header">
        <span className="eyebrow" style={{ marginBottom: 0 }}>
          EVIDENCE
        </span>
        {responseSource === "gemini_analysis" && (
          <span className="panel-tag">AI INTERPRETATION</span>
        )}
        {responseSource === "deterministic_limit_summary" && (
          <span className="panel-tag">DETERMINISTIC LIMIT SUMMARY</span>
        )}
      </div>

      <div className="provenance-block">
        <div className="provenance-label">Historical business facts</div>
        {hasRecords ? (
          <>
            <div className="evidence-grid">
              <HistoricalRows evidence={evidence} />
            </div>
            <p className="provenance-note">
              Record identifiers and date ranges cited by deterministic backend tools.
            </p>
          </>
        ) : (
          <p className="evidence-empty">
            The backend did not cite order, customer, menu item, or date-range records for this
            response.
          </p>
        )}
      </div>

      <div className="provenance-block">
        <div className="provenance-label">Deterministic calculations</div>
        {summaries.length > 0 ? (
          <ul className="summary-list">
            {summaries.map((tr) => (
              <li key={tr.traceId} className={tr.status === "error" ? "summary-error" : undefined}>
                <strong>{tr.toolName}</strong>
                {tr.status === "success"
                  ? tr.resultSummary
                    ? ` — ${tr.resultSummary}`
                    : " — completed, with no result summary in the response."
                  : ` — error: ${tr.error ?? "The backend did not include an error message."}`}
              </li>
            ))}
          </ul>
        ) : (
          <p className="evidence-empty">
            Structured tool results were not included. Only record references and the written
            answer are available.
          </p>
        )}
        {financials && (
          <p className="evidence-empty">From proposal validation returned by the backend.</p>
        )}
        {financials && (
          <div className="evidence-grid" style={{ marginTop: 8 }}>
            <div className="evidence-row">
              <span>Gross revenue</span>
              <strong>{formatPkr(financials.grossRevenuePkr)}</strong>
            </div>
            <div className="evidence-row">
              <span>Discount expenditure</span>
              <strong>{formatPkr(financials.discountExpenditurePkr)}</strong>
            </div>
            <div className="evidence-row">
              <span>Discounted revenue</span>
              <strong>{formatPkr(financials.discountedRevenuePkr)}</strong>
            </div>
            <div className="evidence-row">
              <span>Food cost</span>
              <strong>{formatPkr(financials.foodCostPkr)}</strong>
            </div>
            <div className="evidence-row">
              <span>Contribution profit</span>
              <strong>{formatPkr(financials.contributionProfitPkr)}</strong>
            </div>
            <div className="evidence-row">
              <span>Contribution margin</span>
              <strong>
                {financials.zeroDenominatorFlagged
                  ? "Undefined (zero denominator flagged)"
                  : formatPct(financials.contributionMarginPct)}
              </strong>
            </div>
          </div>
        )}
        {financials && (
          <p className="evidence-empty">
            Contribution profit is revenue after food cost and discount. It is not net profit and
            excludes rent, salaries, and other operating expenses. These figures come from backend
            validation, not from this screen.
          </p>
        )}
      </div>

      <div className="provenance-block">
        <div className="provenance-label">Simulation assumptions</div>
        {assumptions ? (
          <>
            {proposal?.validation?.eligibleCustomerCountSource && (
              <p className="evidence-empty">
                Eligible-customer source:{" "}
                {proposal.validation.eligibleCustomerCountSource === "verified_segment"
                  ? "verified segment count"
                  : "explicit assumption"}
                .
              </p>
            )}
            <AssumptionsList assumptions={assumptions} />
          </>
        ) : (
          <p className="evidence-empty">
            No simulation assumptions were returned for this response.
          </p>
        )}
      </div>

      <div className="provenance-block">
        <div className="provenance-label">
          {responseSource === "deterministic_limit_summary"
            ? "Deterministic limit summary"
            : "AI interpretation"}
        </div>
        <p className="evidence-empty">
          {responseSource === "deterministic_limit_summary"
            ? "The answer text is a backend summary produced because the tool-call limit was reached. It is not an additional Gemini interpretation."
            : responseSource === "gemini_analysis"
              ? "The answer text is Gemini’s interpretation of deterministic tool outputs. It is not itself a business record."
              : "No response source was provided, so this answer is not labeled as verified data."}
        </p>
      </div>

      <div className="provenance-block">
        <div className="provenance-label">Recommendations</div>
        {proposal ? (
          <p className="evidence-empty">
            Proposal {proposal.proposalId} ({proposal.campaignId}
            {proposal.targetSegment
              ? `, ${SEGMENT_LABELS[proposal.targetSegment] ?? proposal.targetSegment}`
              : ""}
            ) is {proposal.status}. Executed: {String(proposal.executed)}. This is a read-only
            recommendation; campaign approval, rejection, and execution are not available in this
            workspace.
          </p>
        ) : (
          <p className="evidence-empty">
            No campaign proposal was returned. Any recommendation in the answer is an
            interpretation, not an approved or executed campaign.
          </p>
        )}
      </div>

      <p className="evidence-footnote">
        Evidence classes are kept separate: historical record references, deterministic tool
        calculations, simulation assumptions, AI interpretation or deterministic limit summary,
        and recommendations. This panel does not invent, recompute, or approve business data.
      </p>
    </div>
  );
}

function EvidenceIdRow({ label, ids }: { label: string; ids: string[] }) {
  return (
    <div className="evidence-row">
      <span>{label}</span>
      <div className="evidence-id-cell">
        <strong>{formatPreview(ids)}</strong>
        {ids.length > PREVIEW_LIMIT && (
          <details className="evidence-more">
            <summary>Show all {ids.length}</summary>
            <div className="evidence-all-ids">{ids.join(", ")}</div>
          </details>
        )}
      </div>
    </div>
  );
}

function HistoricalRows({ evidence }: { evidence: EvidenceReferences }) {
  const hasOrders = (evidence.orderIds?.length ?? 0) > 0;
  const hasCustomers = (evidence.customerIds?.length ?? 0) > 0;
  const hasItems = (evidence.itemIds?.length ?? 0) > 0;
  const hasRanges = (evidence.dateRanges?.length ?? 0) > 0;

  return (
    <>
      {hasRanges && (
        <div className="evidence-row">
          <span>Date ranges</span>
          <strong>
            {evidence.dateRanges!.map((r) => `${r.startDate} to ${r.endDate}`).join(" · ")}
          </strong>
        </div>
      )}
      {hasOrders && <EvidenceIdRow label={`Orders (${evidence.orderIds!.length})`} ids={evidence.orderIds!} />}
      {hasCustomers && (
        <EvidenceIdRow
          label={`Customers (${evidence.customerIds!.length})`}
          ids={evidence.customerIds!}
        />
      )}
      {hasItems && <EvidenceIdRow label={`Menu items (${evidence.itemIds!.length})`} ids={evidence.itemIds!} />}
    </>
  );
}
