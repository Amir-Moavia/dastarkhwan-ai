import type { DatasetBundle } from "../types/data.js";
import type {
  AnalyzeMenuPerformanceInput,
  AnalyzeMenuPerformanceOutput,
  MenuCategoryPerformance,
  MenuItemPerformance,
} from "../types/agent.js";
import {
  assertValidDateRange,
  computeContributionMarginPct,
  isInDateRange,
  round2,
} from "./finance.js";

export function analyzeMenuPerformance(
  bundle: DatasetBundle,
  input: AnalyzeMenuPerformanceInput = {}
): AnalyzeMenuPerformanceOutput {
  if (input.dateRange) {
    assertValidDateRange(input.dateRange, "dateRange");
  }

  const filteredMenu = input.category
    ? bundle.menu.filter((m) => m.category.toLowerCase() === input.category!.toLowerCase())
    : bundle.menu;

  const itemStats = new Map<
    string,
    {
      unitsSold: number;
      grossRevenue: number;
      foodCost: number;
    }
  >();
  const menuMap = new Map(filteredMenu.map((m) => [m.item_id, m]));

  for (const item of filteredMenu) {
    itemStats.set(item.item_id, { unitsSold: 0, grossRevenue: 0, foodCost: 0 });
  }

  const orderIds: string[] = [];

  for (const order of bundle.sales) {
    if (order.order_status !== "completed") continue;
    if (input.dateRange && !isInDateRange(order.order_date, input.dateRange)) continue;

    let matchedOrder = false;
    for (const line of order.items) {
      const menuItem = menuMap.get(line.item_id);
      if (!menuItem) continue;
      matchedOrder = true;
      const stats = itemStats.get(line.item_id)!;
      stats.unitsSold += line.quantity;
      stats.grossRevenue += menuItem.selling_price_pkr * line.quantity;
      stats.foodCost += menuItem.food_cost_pkr * line.quantity;
    }
    if (matchedOrder) {
      orderIds.push(order.order_id);
    }
  }

  const items: MenuItemPerformance[] = filteredMenu.map((m) => {
    const s = itemStats.get(m.item_id)!;
    const contributionProfit = s.grossRevenue - s.foodCost;
    const { marginPct, zeroDenominatorFlagged } = computeContributionMarginPct(
      contributionProfit,
      s.grossRevenue
    );
    return {
      itemId: m.item_id,
      name: m.name,
      category: m.category,
      isAvailable: m.is_available,
      unitsSold: s.unitsSold,
      grossRevenuePkr: round2(s.grossRevenue),
      foodCostPkr: round2(s.foodCost),
      contributionProfitPkr: round2(contributionProfit),
      contributionMarginPct: round2(marginPct),
      zeroDenominatorFlagged,
    };
  });

  const catMap = new Map<
    string,
    { unitsSold: number; grossRevenue: number; foodCost: number }
  >();
  for (const item of items) {
    const existing = catMap.get(item.category) ?? {
      unitsSold: 0,
      grossRevenue: 0,
      foodCost: 0,
    };
    existing.unitsSold += item.unitsSold;
    existing.grossRevenue += item.grossRevenuePkr;
    existing.foodCost += item.foodCostPkr;
    catMap.set(item.category, existing);
  }

  const categories: MenuCategoryPerformance[] = [...catMap.entries()]
    .map(([category, agg]) => {
      const profit = agg.grossRevenue - agg.foodCost;
      const { marginPct, zeroDenominatorFlagged } = computeContributionMarginPct(
        profit,
        agg.grossRevenue
      );
      return {
        category,
        unitsSold: agg.unitsSold,
        grossRevenuePkr: round2(agg.grossRevenue),
        foodCostPkr: round2(agg.foodCost),
        contributionProfitPkr: round2(profit),
        contributionMarginPct: round2(marginPct),
        zeroDenominatorFlagged,
      };
    })
    .sort((a, b) => b.grossRevenuePkr - a.grossRevenuePkr);

  const totalGrossRevenue = items.reduce((sum, i) => sum + i.grossRevenuePkr, 0);
  const totalFoodCost = items.reduce((sum, i) => sum + i.foodCostPkr, 0);
  const totalProfit = totalGrossRevenue - totalFoodCost;
  const { marginPct: totalMarginPct } = computeContributionMarginPct(
    totalProfit,
    totalGrossRevenue
  );

  return {
    dateRange: input.dateRange,
    categoryFilter: input.category,
    items: items.sort((a, b) => b.grossRevenuePkr - a.grossRevenuePkr),
    categories,
    totalGrossRevenuePkr: round2(totalGrossRevenue),
    totalFoodCostPkr: round2(totalFoodCost),
    totalContributionProfitPkr: round2(totalProfit),
    totalContributionMarginPct: round2(totalMarginPct),
    evidence: {
      itemIds: items.map((i) => i.itemId),
      orderIds,
      dateRanges: input.dateRange ? [input.dateRange] : undefined,
    },
  };
}
