import type { DatasetCoverage, DateRange } from "../types/agent.js";
import type { SaleOrder } from "../types/data.js";
import { addDaysUtc, assertValidIsoDate } from "../tools/finance.js";

export interface SalesComparisonPeriods {
  baselinePeriod: DateRange;
  currentPeriod: DateRange;
}

/**
 * Resolves the default comparison to the latest two consecutive 28-calendar-day
 * windows fully contained in dataset coverage. Returns null when coverage is
 * unavailable or too short for both windows.
 */
export function resolveDefaultSalesComparisonPeriods(
  coverage: DatasetCoverage
): SalesComparisonPeriods | null {
  if (
    !coverage.hasUsableSalesDateCoverage ||
    !coverage.earliestOrderDate ||
    !coverage.latestOrderDate
  ) {
    return null;
  }

  const currentEnd = coverage.latestOrderDate;
  const currentStart = addDaysUtc(currentEnd, -27);
  const baselineEnd = addDaysUtc(currentStart, -1);
  const baselineStart = addDaysUtc(baselineEnd, -27);
  if (baselineStart < coverage.earliestOrderDate) return null;

  return {
    baselinePeriod: { startDate: baselineStart, endDate: baselineEnd },
    currentPeriod: { startDate: currentStart, endDate: currentEnd },
  };
}

/**
 * Derives backend-authoritative sales date coverage from actual order records.
 * Empty sales datasets return an explicit unavailable-coverage result rather
 * than inventing a date range.
 */
export function calculateDatasetCoverage(sales: readonly SaleOrder[]): DatasetCoverage {
  if (!Array.isArray(sales)) {
    throw new Error("sales dataset must be an array");
  }

  let earliestOrderDate: string | null = null;
  let latestOrderDate: string | null = null;
  let completedOrderCount = 0;
  let cancelledOrderCount = 0;

  for (const order of sales) {
    const orderDate = order.order_date;
    assertValidIsoDate(orderDate, `order ${order.order_id} order_date`);

    if (earliestOrderDate === null || orderDate < earliestOrderDate) {
      earliestOrderDate = orderDate;
    }
    if (latestOrderDate === null || orderDate > latestOrderDate) {
      latestOrderDate = orderDate;
    }

    if (order.order_status === "completed") {
      completedOrderCount += 1;
    } else if (order.order_status === "cancelled") {
      cancelledOrderCount += 1;
    }
  }

  const totalOrderCount = sales.length;
  const hasUsableSalesDateCoverage =
    totalOrderCount > 0 && earliestOrderDate !== null && latestOrderDate !== null;

  return {
    hasUsableSalesDateCoverage,
    earliestOrderDate,
    latestOrderDate,
    totalOrderCount,
    completedOrderCount,
    cancelledOrderCount,
  };
}
