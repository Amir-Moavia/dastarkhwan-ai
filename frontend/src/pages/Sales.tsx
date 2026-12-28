import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentQueryResponse, SaleOrder } from "../types";
import { postAgentQuery } from "../services/api";
import { formatChannel, formatPct, formatPkr, isWeekendDate } from "../utils/format";
import { MetricCard } from "../components/ui/MetricCard";
import { AgentInsightPanel } from "../components/ui/AgentInsightPanel";

interface SalesProps {
  data: { sales: SaleOrder[] };
}

type DayFilter = "all" | "weekend" | "weekday";

export function Sales({ data }: SalesProps) {
  const [baselineStart, setBaselineStart] = useState("2026-10-31");
  const [baselineEnd, setBaselineEnd] = useState("2026-11-27");
  const [currentStart, setCurrentStart] = useState("2026-11-28");
  const [currentEnd, setCurrentEnd] = useState("2026-12-25");
  const [dayType, setDayType] = useState<DayFilter>("weekend");
  const [channelFilter, setChannelFilter] = useState<string>("all");

  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentResponse, setAgentResponse] = useState<AgentQueryResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const invalidRange = baselineStart > baselineEnd || currentStart > currentEnd;

  const analysis = useMemo(() => {
    const matchesFilters = (orderDate: string, channel: string) => {
      if (channelFilter !== "all" && channel !== channelFilter) return false;
      if (dayType === "weekend" && !isWeekendDate(orderDate)) return false;
      if (dayType === "weekday" && isWeekendDate(orderDate)) return false;
      return true;
    };

    const summarize = (start: string, end: string) => {
      const orders = data.sales.filter(
        (o) => o.order_date >= start && o.order_date <= end && matchesFilters(o.order_date, o.channel)
      );
      const completed = orders.filter((o) => o.order_status === "completed");
      const cancelled = orders.filter((o) => o.order_status === "cancelled");
      const revenue = completed.reduce((s, o) => s + o.total_amount_pkr, 0);
      const cancelledValue = cancelled.reduce((s, o) => s + o.total_amount_pkr, 0);
      return {
        orders,
        completedCount: completed.length,
        cancelledCount: cancelled.length,
        revenue,
        cancelledValue,
        aov: completed.length > 0 ? revenue / completed.length : 0,
      };
    };

    const baseline = summarize(baselineStart, baselineEnd);
    const current = summarize(currentStart, currentEnd);
    const deltaRevenue = current.revenue - baseline.revenue;
    const deltaPct = baseline.revenue > 0 ? (deltaRevenue / baseline.revenue) * 100 : null;

    const channels = ["dine_in", "takeaway", "delivery"];
    const byChannel = channels.map((ch) => {
      const bRev = baseline.orders
        .filter((o) => o.channel === ch && o.order_status === "completed")
        .reduce((s, o) => s + o.total_amount_pkr, 0);
      const cRev = current.orders
        .filter((o) => o.channel === ch && o.order_status === "completed")
        .reduce((s, o) => s + o.total_amount_pkr, 0);
      const bCanc = baseline.orders.filter(
        (o) => o.channel === ch && o.order_status === "cancelled"
      ).length;
      const cCanc = current.orders.filter(
        (o) => o.channel === ch && o.order_status === "cancelled"
      ).length;
      return { channel: ch, bRev, cRev, delta: cRev - bRev, bCanc, cCanc };
    });

    // Historical weekly completed revenue chart
    const weekMap = new Map<string, number>();
    for (const o of data.sales) {
      if (o.order_status !== "completed") continue;
      if (!matchesFilters(o.order_date, o.channel)) continue;
      const d = new Date(`${o.order_date}T00:00:00Z`);
      const day = d.getUTCDay();
      const diff = (day + 1) % 7; // group starting Saturday
      d.setUTCDate(d.getUTCDate() - diff);
      const key = d.toISOString().slice(0, 10);
      weekMap.set(key, (weekMap.get(key) ?? 0) + o.total_amount_pkr);
    }
    const weekly = [...weekMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([weekStart, revenue]) => ({ weekStart, revenue }));
    const maxWeekly = Math.max(1, ...weekly.map((w) => w.revenue));

    return { baseline, current, deltaRevenue, deltaPct, byChannel, weekly, maxWeekly };
  }, [data.sales, baselineStart, baselineEnd, currentStart, currentEnd, dayType, channelFilter]);

  async function runAnalyzeSalesTool() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAgentLoading(true);
    setAgentError(null);
    setAgentResponse(null);

    const chPart = channelFilter !== "all" ? ` filtered to channel "${channelFilter}"` : "";
    const message = `Call analyzeSales with baselinePeriod ${baselineStart} to ${baselineEnd}, currentPeriod ${currentStart} to ${currentEnd}, dayType "${dayType}"${chPart}. Explain the completed revenue change, cancelled order counts, and channel breakdown using only verified backend figures.`;

    try {
      const res = await postAgentQuery({ message }, controller.signal);
      setAgentResponse(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setAgentError(err instanceof Error ? err.message : "Failed to run analyzeSales.");
    } finally {
      setAgentLoading(false);
    }
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">HISTORICAL REVENUE COMPARISON</div>
          <h1>Sales analysis</h1>
          <p>
            Compare completed sales across equivalent date ranges, channels, and day types.
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={runAnalyzeSalesTool}
          disabled={invalidRange || agentLoading}
        >
          {agentLoading ? "Analyzing..." : "Verify with analyzeSales"}
        </button>
      </section>

      <section className="panel filters-panel">
        <div className="filters-grid">
          <label className="field">
            <span>BASELINE START</span>
            <input
              type="date"
              value={baselineStart}
              onChange={(e) => setBaselineStart(e.target.value)}
            />
          </label>
          <label className="field">
            <span>BASELINE END</span>
            <input
              type="date"
              value={baselineEnd}
              onChange={(e) => setBaselineEnd(e.target.value)}
            />
          </label>
          <label className="field">
            <span>CURRENT START</span>
            <input
              type="date"
              value={currentStart}
              onChange={(e) => setCurrentStart(e.target.value)}
            />
          </label>
          <label className="field">
            <span>CURRENT END</span>
            <input
              type="date"
              value={currentEnd}
              onChange={(e) => setCurrentEnd(e.target.value)}
            />
          </label>
          <label className="field">
            <span>DAY TYPE</span>
            <select value={dayType} onChange={(e) => setDayType(e.target.value as DayFilter)}>
              <option value="all">All days</option>
              <option value="weekend">Weekends (Sat/Sun)</option>
              <option value="weekday">Weekdays</option>
            </select>
          </label>
          <label className="field">
            <span>CHANNEL</span>
            <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
              <option value="all">All channels</option>
              <option value="dine_in">Dine in</option>
              <option value="takeaway">Takeaway</option>
              <option value="delivery">Delivery</option>
            </select>
          </label>
        </div>
        {invalidRange && (
          <p className="inline-error">
            Start date must be on or before end date for both periods.
          </p>
        )}
      </section>

      <div className="data-notice">
        <span className="status-dot online" />
        Historical completed orders only · Cancelled orders excluded from revenue
      </div>

      <section className="metrics-grid">
        <MetricCard
          label="CURRENT COMPLETED REVENUE"
          value={formatPkr(analysis.current.revenue)}
          description={`${analysis.current.completedCount} completed · AOV ${formatPkr(analysis.current.aov)}`}
          symbol="CUR"
          featured
        />
        <MetricCard
          label="BASELINE COMPLETED REVENUE"
          value={formatPkr(analysis.baseline.revenue)}
          description={`${analysis.baseline.completedCount} completed · AOV ${formatPkr(analysis.baseline.aov)}`}
          symbol="BASE"
        />
        <MetricCard
          label="REVENUE CHANGE (PKR)"
          value={`${analysis.deltaRevenue >= 0 ? "+" : ""}${formatPkr(analysis.deltaRevenue)}`}
          description="Current minus baseline completed revenue"
          tone={analysis.deltaRevenue > 0 ? "positive" : analysis.deltaRevenue < 0 ? "negative" : "default"}
        />
        <MetricCard
          label="REVENUE CHANGE (%)"
          value={
            analysis.deltaPct === null
              ? "N/A"
              : `${analysis.deltaPct >= 0 ? "+" : ""}${formatPct(analysis.deltaPct)}`
          }
          description={
            analysis.deltaPct === null
              ? "Baseline completed revenue is zero"
              : `${currentStart} to ${currentEnd}`
          }
          tone={
            analysis.deltaPct === null
              ? "default"
              : analysis.deltaPct > 0
              ? "positive"
              : analysis.deltaPct < 0
              ? "negative"
              : "default"
          }
        />
      </section>

      <section className="content-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">HISTORICAL TREND</div>
              <h2>Weekly completed revenue</h2>
            </div>
            <span className="panel-tag">{dayType.toUpperCase()}</span>
          </div>

          {analysis.weekly.length === 0 ? (
            <p className="empty-state">No completed orders match the current filters.</p>
          ) : (
            <div className="bar-chart">
              {analysis.weekly.map((w) => (
                <div className="bar-row" key={w.weekStart}>
                  <span className="bar-label">{w.weekStart}</span>
                  <div className="activity-track">
                    <div
                      className="activity-fill"
                      style={{ width: `${(w.revenue / analysis.maxWeekly) * 100}%` }}
                    />
                  </div>
                  <strong className="bar-value">{formatPkr(w.revenue)}</strong>
                </div>
              ))}
            </div>
          )}
        </article>

        <article className="panel">
          <div className="panel-heading">
            <div>
              <div className="eyebrow">CHANNEL COMPARISON</div>
              <h2>Revenue by channel</h2>
            </div>
            <span className="panel-tag">CANCELLED SEPARATE</span>
          </div>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>CHANNEL</th>
                  <th className="amount-cell">BASELINE</th>
                  <th className="amount-cell">CURRENT</th>
                  <th className="amount-cell">CHANGE</th>
                  <th className="amount-cell">CANC. (B/C)</th>
                </tr>
              </thead>
              <tbody>
                {analysis.byChannel.map((row) => (
                  <tr key={row.channel}>
                    <td className="order-id" style={{ textTransform: "capitalize" }}>
                      {formatChannel(row.channel)}
                    </td>
                    <td className="amount-cell">{formatPkr(row.bRev)}</td>
                    <td className="amount-cell">{formatPkr(row.cRev)}</td>
                    <td
                      className={`amount-cell ${
                        row.delta > 0 ? "tone-positive" : row.delta < 0 ? "tone-negative" : ""
                      }`}
                    >
                      {row.delta >= 0 ? "+" : ""}
                      {formatPkr(row.delta)}
                    </td>
                    <td className="amount-cell">
                      {row.bCanc} / {row.cCanc}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-footnote">
            Cancelled potential value: baseline {formatPkr(analysis.baseline.cancelledValue)} · current{" "}
            {formatPkr(analysis.current.cancelledValue)}. Not counted as completed revenue.
          </div>
        </article>
      </section>

      <AgentInsightPanel
        title="Backend analyzeSales verification"
        loading={agentLoading}
        error={agentError}
        response={agentResponse}
        onDismiss={() => {
          setAgentResponse(null);
          setAgentError(null);
        }}
      />
    </>
  );
}
