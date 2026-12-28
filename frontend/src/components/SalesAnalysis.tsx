import type { AnalyzeSalesOutput, PeriodSalesMetrics } from "../types";
import { formatPkr, formatPct, formatChannel } from "../utils/format";

function PeriodSection({
  label,
  period,
}: {
  label: string;
  period: PeriodSalesMetrics;
}) {
  return (
    <section className="sales-analysis-period">
      <h4>{label}</h4>
      <p className="sales-analysis-range">
        {period.dateRange.startDate} to {period.dateRange.endDate}
      </p>
      <dl className="sales-analysis-metrics">
        <div><dt>Completed revenue</dt><dd>{formatPkr(period.completedRevenuePkr)}</dd></div>
        <div><dt>Completed orders</dt><dd>{period.completedOrderCount}</dd></div>
        <div>
          <dt>Average order value</dt>
          <dd>
            {period.zeroDenominatorFlagged
              ? "Undefined (zero denominator flagged)"
              : formatPkr(period.averageOrderValuePkr)}
          </dd>
        </div>
        <div><dt>Cancelled orders</dt><dd>{period.cancelledOrderCount}</dd></div>
        <div><dt>Cancelled potential value</dt><dd>{formatPkr(period.cancelledPotentialValuePkr)}</dd></div>
      </dl>
    </section>
  );
}

function AnalysisBlock({ analysis, index }: { analysis: AnalyzeSalesOutput; index: number }) {
  return (
    <article className="sales-analysis-result">
      {index > 0 && <h3>Sales analysis {index + 1}</h3>}
      <p className="sales-analysis-scope">
        Filter: {analysis.dayType} days · {formatChannel(analysis.channelFilter)}
      </p>
      <div className="sales-analysis-periods">
        <PeriodSection label="Baseline" period={analysis.baseline} />
        <PeriodSection label="Current" period={analysis.current} />
      </div>
      <div className="sales-analysis-delta">
        <span>Completed revenue change</span>
        <strong>
          {formatPkr(analysis.deltaRevenuePkr)}
          {analysis.percentageDenominatorZeroFlagged
            ? " · percentage unavailable (zero baseline)"
            : ` · ${formatPct(analysis.deltaRevenuePct)}`}
        </strong>
      </div>
      {analysis.byChannel.length > 0 && (
        <div className="sales-analysis-table-wrap" role="region" aria-label="Channel sales breakdown" tabIndex={0}>
          <table className="sales-analysis-table">
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col">Baseline revenue</th>
                <th scope="col">Current revenue</th>
                <th scope="col">Revenue change</th>
                <th scope="col">Completed orders (baseline/current)</th>
                <th scope="col">Cancelled orders (baseline/current)</th>
              </tr>
            </thead>
            <tbody>
              {analysis.byChannel.map((channel) => (
                <tr key={channel.channel}>
                  <th scope="row">{formatChannel(channel.channel)}</th>
                  <td>{formatPkr(channel.baselineCompletedRevenuePkr)}</td>
                  <td>{formatPkr(channel.currentCompletedRevenuePkr)}</td>
                  <td>{formatPkr(channel.deltaRevenuePkr)}</td>
                  <td>{channel.baselineCompletedOrders} / {channel.currentCompletedOrders}</td>
                  <td>{channel.baselineCancelledOrders} / {channel.currentCancelledOrders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="sales-analysis-evidence">
        <strong>Backend evidence references</strong>
        <span>
          {analysis.evidence.dateRanges?.map((range) => `${range.startDate} to ${range.endDate}`).join(" · ") || "No date references returned"}
        </span>
        {analysis.evidence.orderIds && (
          <span>{analysis.evidence.orderIds.length} order references returned; identifiers are not displayed here.</span>
        )}
      </div>
    </article>
  );
}

export function SalesAnalysis({ analyses }: { analyses: AnalyzeSalesOutput[] }) {
  if (analyses.length === 0) return null;
  return (
    <section className="sales-analysis-panel" aria-label="Backend-calculated sales analysis">
      <div className="sales-analysis-heading">
        <div className="eyebrow">BACKEND-CALCULATED RESULTS</div>
        <p>Historical results from deterministic sales analysis. These values and dates are returned by the backend.</p>
      </div>
      {analyses.map((analysis, index) => (
        <AnalysisBlock key={`${analysis.baseline.dateRange.startDate}-${analysis.current.dateRange.startDate}-${index}`} analysis={analysis} index={index} />
      ))}
    </section>
  );
}
