import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentQueryResponse, MenuItem, SaleOrder } from "../types";
import { postAgentQuery } from "../services/api";
import { formatPct, formatPkr } from "../utils/format";
import { MetricCard } from "../components/ui/MetricCard";
import { AgentInsightPanel } from "../components/ui/AgentInsightPanel";

interface MenuPerformanceProps {
  data: { menu: MenuItem[]; sales: SaleOrder[] };
}

export function MenuPerformance({ data }: MenuPerformanceProps) {
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [agentResponse, setAgentResponse] = useState<AgentQueryResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const allCategories = useMemo(
    () => [...new Set(data.menu.map((m) => m.category))].sort(),
    [data.menu]
  );

  const metrics = useMemo(() => {
    const filteredMenu =
      categoryFilter === "all"
        ? data.menu
        : data.menu.filter((m) => m.category === categoryFilter);
    const menuMap = new Map(filteredMenu.map((m) => [m.item_id, m]));
    const stats = new Map<
      string,
      { unitsSold: number; grossRevenue: number; foodCost: number }
    >();
    for (const m of filteredMenu) {
      stats.set(m.item_id, { unitsSold: 0, grossRevenue: 0, foodCost: 0 });
    }

    for (const order of data.sales) {
      if (order.order_status !== "completed") continue;
      for (const line of order.items) {
        const item = menuMap.get(line.item_id);
        if (!item) continue;
        const s = stats.get(line.item_id)!;
        s.unitsSold += line.quantity;
        s.grossRevenue += item.selling_price_pkr * line.quantity;
        s.foodCost += item.food_cost_pkr * line.quantity;
      }
    }

    const items = filteredMenu
      .map((m) => {
        const s = stats.get(m.item_id)!;
        const contributionProfit = s.grossRevenue - s.foodCost;
        const contributionMarginPct =
          s.grossRevenue > 0 ? (contributionProfit / s.grossRevenue) * 100 : null;
        return {
          ...m,
          unitsSold: s.unitsSold,
          grossRevenue: s.grossRevenue,
          foodCost: s.foodCost,
          contributionProfit,
          contributionMarginPct,
        };
      })
      .sort((a, b) => b.grossRevenue - a.grossRevenue);

    const catAgg = new Map<
      string,
      { unitsSold: number; grossRevenue: number; foodCost: number }
    >();
    for (const it of items) {
      const cur = catAgg.get(it.category) ?? {
        unitsSold: 0,
        grossRevenue: 0,
        foodCost: 0,
      };
      cur.unitsSold += it.unitsSold;
      cur.grossRevenue += it.grossRevenue;
      cur.foodCost += it.foodCost;
      catAgg.set(it.category, cur);
    }

    const categories = [...catAgg.entries()]
      .map(([category, agg]) => {
        const contributionProfit = agg.grossRevenue - agg.foodCost;
        const contributionMarginPct =
          agg.grossRevenue > 0 ? (contributionProfit / agg.grossRevenue) * 100 : null;
        return {
          category,
          unitsSold: agg.unitsSold,
          grossRevenue: agg.grossRevenue,
          foodCost: agg.foodCost,
          contributionProfit,
          contributionMarginPct,
        };
      })
      .sort((a, b) => b.grossRevenue - a.grossRevenue);

    const totalRevenue = items.reduce((s, i) => s + i.grossRevenue, 0);
    const totalFoodCost = items.reduce((s, i) => s + i.foodCost, 0);
    const totalProfit = totalRevenue - totalFoodCost;
    const totalMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : null;
    const maxCatRev = Math.max(1, ...categories.map((c) => c.grossRevenue));

    return { items, categories, totalRevenue, totalFoodCost, totalProfit, totalMargin, maxCatRev };
  }, [data.menu, data.sales, categoryFilter]);

  async function runAnalyzeMenuTool() {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAgentLoading(true);
    setAgentError(null);
    setAgentResponse(null);

    const filterNote =
      categoryFilter !== "all" ? ` with category "${categoryFilter}"` : "";
    const message = `Call analyzeMenuPerformance${filterNote}. Report top and bottom items by contribution profit and contribution margin (PKR), using actual menu food costs. Never use the term "net profit".`;

    try {
      const res = await postAgentQuery({ message }, controller.signal);
      setAgentResponse(res);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setAgentError(err instanceof Error ? err.message : "Failed to run analyzeMenuPerformance.");
    } finally {
      setAgentLoading(false);
    }
  }

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">ITEM & CATEGORY PROFITABILITY</div>
          <h1>Menu performance</h1>
          <p>
            Calculated from actual <code>menu.json</code> selling prices and food costs against completed orders.
          </p>
        </div>
        <div className="heading-actions">
          <label className="field compact">
            <span>CATEGORY</span>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">All categories</option>
              {allCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn-primary"
            onClick={runAnalyzeMenuTool}
            disabled={agentLoading}
          >
            {agentLoading ? "Analyzing..." : "Verify with analyzeMenuPerformance"}
          </button>
        </div>
      </section>

      <div className="data-notice">
        <span className="status-dot online" />
        Contribution profit and margin exclude rent, salaries, advertising, and operating expenses (not net profit).
      </div>

      <section className="metrics-grid">
        <MetricCard
          label="GROSS REVENUE"
          value={formatPkr(metrics.totalRevenue)}
          description="Completed item sales before discounts"
          symbol="PKR"
          featured
        />
        <MetricCard
          label="FOOD COST"
          value={formatPkr(metrics.totalFoodCost)}
          description="Actual unit food_cost_pkr × quantity"
          symbol="COST"
        />
        <MetricCard
          label="CONTRIBUTION PROFIT"
          value={formatPkr(metrics.totalProfit)}
          description="Gross revenue minus food cost"
          symbol="CP"
        />
        <MetricCard
          label="CONTRIBUTION MARGIN"
          value={metrics.totalMargin === null ? "N/A" : formatPct(metrics.totalMargin)}
          description={
            metrics.totalMargin === null
              ? "Gross revenue is zero"
              : "Contribution profit / gross revenue"
          }
          symbol="CM%"
        />
      </section>

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">CATEGORY BREAKDOWN</div>
            <h2>Performance by category</h2>
          </div>
          <span className="panel-tag">{metrics.categories.length} CATEGORIES</span>
        </div>

        {metrics.categories.length === 0 ? (
          <p className="empty-state">No categories available.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>CATEGORY</th>
                  <th className="amount-cell">UNITS SOLD</th>
                  <th className="amount-cell">GROSS REVENUE</th>
                  <th className="amount-cell">FOOD COST</th>
                  <th className="amount-cell">CONTRIB. PROFIT</th>
                  <th className="amount-cell">CONTRIB. MARGIN</th>
                </tr>
              </thead>
              <tbody>
                {metrics.categories.map((cat) => (
                  <tr key={cat.category}>
                    <td className="order-id">{cat.category}</td>
                    <td className="amount-cell">{cat.unitsSold}</td>
                    <td className="amount-cell">{formatPkr(cat.grossRevenue)}</td>
                    <td className="amount-cell">{formatPkr(cat.foodCost)}</td>
                    <td className="amount-cell">{formatPkr(cat.contributionProfit)}</td>
                    <td className="amount-cell">
                      {cat.contributionMarginPct === null
                        ? "—"
                        : formatPct(cat.contributionMarginPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading">
          <div>
            <div className="eyebrow">DISH-LEVEL RECORDS</div>
            <h2>Menu item performance</h2>
          </div>
          <span className="panel-tag">{metrics.items.length} ITEMS</span>
        </div>

        {metrics.items.length === 0 ? (
          <p className="empty-state">No menu items match the selected category.</p>
        ) : (
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>ITEM ID</th>
                  <th>NAME</th>
                  <th>CATEGORY</th>
                  <th>AVAILABILITY</th>
                  <th className="amount-cell">UNITS</th>
                  <th className="amount-cell">GROSS REVENUE</th>
                  <th className="amount-cell">FOOD COST</th>
                  <th className="amount-cell">CONTRIB. PROFIT</th>
                  <th className="amount-cell">MARGIN</th>
                </tr>
              </thead>
              <tbody>
                {metrics.items.map((item) => (
                  <tr key={item.item_id}>
                    <td className="order-id">{item.item_id}</td>
                    <td>{item.name}</td>
                    <td>{item.category}</td>
                    <td>
                      <span
                        className={`order-status ${
                          item.is_available ? "completed" : "cancelled"
                        }`}
                      >
                        {item.is_available ? "available" : "unavailable"}
                      </span>
                    </td>
                    <td className="amount-cell">{item.unitsSold}</td>
                    <td className="amount-cell">{formatPkr(item.grossRevenue)}</td>
                    <td className="amount-cell">{formatPkr(item.foodCost)}</td>
                    <td className="amount-cell">{formatPkr(item.contributionProfit)}</td>
                    <td className="amount-cell">
                      {item.contributionMarginPct === null
                        ? "—"
                        : formatPct(item.contributionMarginPct)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AgentInsightPanel
        title="Backend analyzeMenuPerformance verification"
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
