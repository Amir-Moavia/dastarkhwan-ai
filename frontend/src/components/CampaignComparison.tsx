import type { ReactNode } from "react";
import type { CampaignSimulationResult, CompareCampaignsOutput, EvidenceReferences } from "../types";
import { SEGMENT_LABELS } from "../types";
import { formatChannel, formatPct, formatPkr } from "../utils/format";

interface CampaignComparisonProps {
  comparisons: CompareCampaignsOutput[];
}

const COUNT_FORMAT = new Intl.NumberFormat("en-PK", { maximumFractionDigits: 0 });
const RATE_FORMAT = new Intl.NumberFormat("en-PK", {
  style: "percent",
  maximumFractionDigits: 2,
});

function formatCount(value: number): string {
  return COUNT_FORMAT.format(value);
}

function describeScope(candidate: CampaignSimulationResult): string {
  const scope = candidate.assumptions.discountScope;
  if (scope.type === "full_basket") return "Full basket";
  if (scope.type === "selected_items") {
    return scope.itemIds.length > 0 ? `Selected items: ${scope.itemIds.join(", ")}` : "Selected items (none listed)";
  }
  return scope.categories.length > 0 ? `Categories: ${scope.categories.join(", ")}` : "Categories (none listed)";
}

function EvidenceReferencesList({ evidence }: { evidence: EvidenceReferences }) {
  const entries: Array<[string, string[]]> = [
    ["Order IDs", evidence.orderIds ?? []],
    ["Menu item IDs", evidence.itemIds ?? []],
  ];
  const hasEntries = entries.some(([, values]) => values.length > 0) ||
    (evidence.customerIds?.length ?? 0) > 0 || (evidence.dateRanges?.length ?? 0) > 0;

  if (!hasEntries) return <p className="campaign-comparison-empty">No evidence references were returned for this simulation.</p>;

  return (
    <ul className="campaign-comparison-evidence-list">
      {entries.map(([label, values]) =>
        values.length > 0 ? (
          <li key={label}><span>{label}</span><strong>{values.join(", ")}</strong></li>
        ) : null
      )}
      {(evidence.customerIds?.length ?? 0) > 0 && (
        <li className="campaign-comparison-customer-refs">
          <span>Customer references ({evidence.customerIds!.length})</span>
          <details>
            <summary>Show customer IDs</summary>
            <div>{evidence.customerIds!.join(", ")}</div>
          </details>
        </li>
      )}
      {(evidence.dateRanges ?? []).map((range, index) => (
        <li key={`range-${index}`}><span>Date range</span><strong>{range.startDate} to {range.endDate}</strong></li>
      ))}
    </ul>
  );
}

function FinancialRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="campaign-comparison-financial-row"><span>{label}</span><strong>{children}</strong></div>;
}

function CandidatePanel({ candidate }: { candidate: CampaignSimulationResult }) {
  const { assumptions, projectedFinancials, pricingReference } = candidate;
  const sourceLabel = candidate.eligibleCustomerCountSource === "verified_segment"
    ? "Verified segment count"
    : "Merchant-supplied assumption";

  return (
    <article className="campaign-comparison-candidate">
      <header className="campaign-comparison-candidate-heading">
        <h4>{candidate.name}</h4>
        <code>{candidate.campaignId}</code>
        {candidate.targetSegment && (
          <span className="campaign-comparison-segment">
            {SEGMENT_LABELS[candidate.targetSegment] ?? candidate.targetSegment}
          </span>
        )}
      </header>

      <section className="campaign-comparison-block" aria-label={`${candidate.name} eligibility`}>
        <h5>Eligibility</h5>
        <dl className="campaign-comparison-details">
          <div><dt>Eligible customers</dt><dd>{formatCount(assumptions.eligibleCustomerCount)}</dd></div>
          <div><dt>Count source</dt><dd>{sourceLabel}</dd></div>
        </dl>
        <p className="campaign-comparison-note">
          Source classification only; it does not by itself establish customer-level evidence.
        </p>
      </section>

      <section className="campaign-comparison-block" aria-label={`${candidate.name} campaign assumptions`}>
        <h5>Campaign assumptions</h5>
        <dl className="campaign-comparison-details">
          <div><dt>Expected redemption rate</dt><dd>{RATE_FORMAT.format(assumptions.expectedRedemptionRate)}</dd></div>
          <div><dt>Discount</dt><dd>{formatPct(assumptions.discountPct)}</dd></div>
          <div><dt>Discount scope</dt><dd>{describeScope(candidate)}</dd></div>
          {assumptions.discountScope.type === "full_basket" && assumptions.discountScope.basketItems.length > 0 && (
            <div><dt>Basket items</dt><dd>{assumptions.discountScope.basketItems.map((item) => `${item.item_id} × ${formatCount(item.quantity)}`).join(", ")}</dd></div>
          )}
          <div><dt>Channel</dt><dd>{formatChannel(assumptions.channel)}</dd></div>
          <div><dt>Scheduled days</dt><dd>{assumptions.scheduledDays.join(", ") || "None returned"}</dd></div>
          <div><dt>Reference date</dt><dd>{assumptions.referenceDate}</dd></div>
          {assumptions.simulationPeriod && (
            <div><dt>Simulation period</dt><dd>{assumptions.simulationPeriod.startDate} to {assumptions.simulationPeriod.endDate}</dd></div>
          )}
        </dl>
      </section>

      <section className="campaign-comparison-block" aria-label={`${candidate.name} projected financials`}>
        <h5>Projected financials</h5>
        <div className="campaign-comparison-financials">
          <FinancialRow label="Expected redemption count">{formatCount(projectedFinancials.derivedRedemptionCount)}</FinancialRow>
          <FinancialRow label="Gross revenue">{formatPkr(projectedFinancials.grossRevenuePkr, 2)}</FinancialRow>
          <FinancialRow label="Eligible gross revenue">{formatPkr(projectedFinancials.eligibleGrossRevenuePkr, 2)}</FinancialRow>
          <FinancialRow label="Discount expenditure">{formatPkr(projectedFinancials.discountExpenditurePkr, 2)}</FinancialRow>
          <FinancialRow label="Discounted revenue">{formatPkr(projectedFinancials.discountedRevenuePkr, 2)}</FinancialRow>
          <FinancialRow label="Food cost">{formatPkr(projectedFinancials.foodCostPkr, 2)}</FinancialRow>
          <FinancialRow label="Contribution profit">{formatPkr(projectedFinancials.contributionProfitPkr, 2)}</FinancialRow>
          <FinancialRow label="Contribution margin">
            {formatPct(projectedFinancials.contributionMarginPct)}
            {projectedFinancials.zeroDenominatorFlagged && <span className="campaign-comparison-flag"> · zero denominator flagged</span>}
          </FinancialRow>
          <FinancialRow label="Zero denominator flagged">{projectedFinancials.zeroDenominatorFlagged ? "Yes" : "No"}</FinancialRow>
        </div>
        <p className="campaign-comparison-note">Backend simulation values; contribution profit is not net profit.</p>
      </section>

      <section className="campaign-comparison-block" aria-label={`${candidate.name} pricing basis`}>
        <h5>Pricing basis</h5>
        <p className="campaign-comparison-reference">Reference date: {pricingReference.referenceDate}</p>
        {pricingReference.menuItemsUsed.length > 0 ? (
          <div className="campaign-comparison-table-scroll">
            <table className="campaign-comparison-pricing">
              <thead><tr><th scope="col">Menu item ID</th><th scope="col">Selling price</th><th scope="col">Food cost</th></tr></thead>
              <tbody>{pricingReference.menuItemsUsed.map((item, index) => (
                <tr key={`${item.itemId}-${index}`}>
                  <td>{item.itemId}</td><td>{formatPkr(item.sellingPricePkr, 2)}</td><td>{formatPkr(item.foodCostPkr, 2)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="campaign-comparison-empty">No menu items were listed in the pricing reference.</p>}
      </section>

      <section className="campaign-comparison-block" aria-label={`${candidate.name} evidence`}>
        <h5>Historical evidence references</h5>
        <EvidenceReferencesList evidence={candidate.evidence} />
      </section>
    </article>
  );
}

export function CampaignComparison({ comparisons }: CampaignComparisonProps) {
  if (comparisons.length === 0) return null;

  return (
    <section className="campaign-comparison" aria-label="Structured campaign comparisons">
      <header className="campaign-comparison-heading">
        <div>
          <div className="eyebrow">BACKEND COMPARISON OUTPUT</div>
          <h3>Campaign simulations</h3>
        </div>
        <p>Scenario assumptions and projected outcomes. These results are not validation, approval, or campaign execution.</p>
      </header>
      {comparisons.map((comparison, index) => (
        <section className="campaign-comparison-output" key={`comparison-${index}`} aria-labelledby={`campaign-comparison-title-${index}`}>
          <h4 id={`campaign-comparison-title-${index}`}>Comparison {index + 1}<span>{comparison.simulations.length} candidates</span></h4>
          <div className="campaign-comparison-candidates">
            {comparison.simulations.map((candidate, candidateIndex) => (
              <CandidatePanel key={`${candidate.campaignId}-${candidateIndex}`} candidate={candidate} />
            ))}
          </div>
          <div className="campaign-comparison-output-evidence">
            <strong>Comparison-level evidence references</strong>
            <EvidenceReferencesList evidence={comparison.evidence} />
          </div>
        </section>
      ))}
    </section>
  );
}
