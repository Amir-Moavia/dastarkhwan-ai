import type { DatasetBundle, SaleOrder } from "../types/data.js";
import type {
  AnalyzeSalesInput,
  AnalyzeSalesOutput,
  ChannelSalesComparison,
  DateRange,
  DayType,
  PeriodSalesMetrics,
} from "../types/agent.js";
import {
  assertValidDateRange,
  isInDateRange,
  isWeekendDate,
  round2,
} from "./finance.js";

function matchesDayType(dateStr: string, dayType: DayType): boolean {
  if (dayType === "all") return true;
  const weekend = isWeekendDate(dateStr);
  return dayType === "weekend" ? weekend : !weekend;
}

function summarizePeriod(orders: SaleOrder[], dateRange: DateRange): PeriodSalesMetrics {
  let completedRevenue = 0;
  let completedOrders = 0;
  let cancelledOrders = 0;
  let cancelledValue = 0;

  for (const order of orders) {
    if (order.order_status === "completed") {
      completedRevenue += order.total_amount_pkr;
      completedOrders += 1;
    } else if (order.order_status === "cancelled") {
      cancelledOrders += 1;
      cancelledValue += order.total_amount_pkr;
    }
  }

  const zeroDenominatorFlagged = completedOrders === 0;
  const averageOrderValuePkr = zeroDenominatorFlagged
    ? 0
    : round2(completedRevenue / completedOrders);

  return {
    dateRange,
    completedRevenuePkr: round2(completedRevenue),
    completedOrderCount: completedOrders,
    cancelledOrderCount: cancelledOrders,
    cancelledPotentialValuePkr: round2(cancelledValue),
    averageOrderValuePkr,
    zeroDenominatorFlagged,
  };
}

export function analyzeSales(
  bundle: DatasetBundle,
  input: AnalyzeSalesInput
): AnalyzeSalesOutput {
  assertValidDateRange(input.baselinePeriod, "baselinePeriod");
  assertValidDateRange(input.currentPeriod, "currentPeriod");

  const dayType: DayType = input.dayType ?? "all";
  if (!["all", "weekend", "weekday"].includes(dayType)) {
    throw new Error(`Invalid dayType: "${dayType}"`);
  }

  const channelFilter = input.channel ?? "all";

  const filterOrders = (range: DateRange): SaleOrder[] =>
    bundle.sales.filter((order) => {
      if (!isInDateRange(order.order_date, range)) return false;
      if (!matchesDayType(order.order_date, dayType)) return false;
      if (channelFilter !== "all" && order.channel !== channelFilter) return false;
      return true;
    });

  const baselineOrders = filterOrders(input.baselinePeriod);
  const currentOrders = filterOrders(input.currentPeriod);

  const baseline = summarizePeriod(baselineOrders, input.baselinePeriod);
  const current = summarizePeriod(currentOrders, input.currentPeriod);

  const deltaRevenuePkr = round2(current.completedRevenuePkr - baseline.completedRevenuePkr);
  const percentageDenominatorZeroFlagged = baseline.completedRevenuePkr === 0;
  const deltaRevenuePct = percentageDenominatorZeroFlagged
    ? 0
    : round2((deltaRevenuePkr / baseline.completedRevenuePkr) * 100);

  const channels = new Set<string>();
  for (const o of baselineOrders) channels.add(o.channel);
  for (const o of currentOrders) channels.add(o.channel);

  const byChannel: ChannelSalesComparison[] = [...channels].sort().map((ch) => {
    const bOrders = baselineOrders.filter((o) => o.channel === ch);
    const cOrders = currentOrders.filter((o) => o.channel === ch);

    const bRev = bOrders
      .filter((o) => o.order_status === "completed")
      .reduce((sum, o) => sum + o.total_amount_pkr, 0);
    const cRev = cOrders
      .filter((o) => o.order_status === "completed")
      .reduce((sum, o) => sum + o.total_amount_pkr, 0);

    return {
      channel: ch,
      baselineCompletedRevenuePkr: round2(bRev),
      currentCompletedRevenuePkr: round2(cRev),
      deltaRevenuePkr: round2(cRev - bRev),
      baselineCompletedOrders: bOrders.filter((o) => o.order_status === "completed").length,
      currentCompletedOrders: cOrders.filter((o) => o.order_status === "completed").length,
      baselineCancelledOrders: bOrders.filter((o) => o.order_status === "cancelled").length,
      currentCancelledOrders: cOrders.filter((o) => o.order_status === "cancelled").length,
    };
  });

  const orderIds = [
    ...baselineOrders.map((o) => o.order_id),
    ...currentOrders.map((o) => o.order_id),
  ];

  return {
    dayType,
    channelFilter,
    baseline,
    current,
    deltaRevenuePkr,
    deltaRevenuePct,
    percentageDenominatorZeroFlagged,
    byChannel,
    evidence: {
      orderIds,
      dateRanges: [input.baselinePeriod, input.currentPeriod],
    },
  };
}
