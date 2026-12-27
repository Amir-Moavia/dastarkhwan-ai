import type { DatasetBundle } from "../types/data.js";
import type {
  CustomerSegmentName,
  CustomerSegmentSummary,
  DateRange,
  SegmentCustomerDetail,
  SegmentCustomersInput,
  SegmentCustomersOutput,
} from "../types/agent.js";
import { addDaysUtc, assertValidIsoDate, isInDateRange, round2 } from "./finance.js";

const SEGMENT_ORDER: CustomerSegmentName[] = [
  "new",
  "never_purchased",
  "recently_inactive_high_ticket",
  "recently_inactive_low_ticket",
  "frequent",
  "high_ticket_active",
  "occasional",
];

export function segmentCustomers(
  bundle: DatasetBundle,
  input: SegmentCustomersInput
): SegmentCustomersOutput {
  if (!input || typeof input !== "object") {
    throw new Error("segmentCustomers input object is required");
  }
  assertValidIsoDate(input.referenceDate, "referenceDate");

  const windowDays = input.windowDays ?? 28;
  const highTicketThresholdPkr = input.highTicketThresholdPkr ?? 2500;
  const frequentMinOrders = input.frequentMinOrders ?? 3;

  if (
    typeof windowDays !== "number" ||
    !Number.isFinite(windowDays) ||
    !Number.isInteger(windowDays) ||
    windowDays <= 0
  ) {
    throw new Error("windowDays must be a finite positive integer");
  }
  if (
    typeof highTicketThresholdPkr !== "number" ||
    !Number.isFinite(highTicketThresholdPkr) ||
    highTicketThresholdPkr < 0
  ) {
    throw new Error("highTicketThresholdPkr must be a finite non-negative number");
  }
  if (
    typeof frequentMinOrders !== "number" ||
    !Number.isFinite(frequentMinOrders) ||
    !Number.isInteger(frequentMinOrders) ||
    frequentMinOrders < 3
  ) {
    throw new Error("frequentMinOrders must be a finite integer >= 3");
  }

  // Inclusive 28-day current window ending at referenceDate
  const currentWindow: DateRange = {
    startDate: addDaysUtc(input.referenceDate, -(windowDays - 1)),
    endDate: input.referenceDate,
  };
  // Inclusive 56-day (8-week) history window ending at referenceDate
  const historyWindow: DateRange = {
    startDate: addDaysUtc(input.referenceDate, -(windowDays * 2 - 1)),
    endDate: input.referenceDate,
  };

  // Build transaction aggregates strictly from sales.json up to referenceDate
  const txMap = new Map<
    string,
    {
      completedOrders: number;
      completedOrdersInHistory: number;
      completedOrdersInCurrent: number;
      cancelledOrders: number;
      completedSpendRaw: number;
      lastCompletedDate: string | null;
      channels: Set<string>;
    }
  >();

  for (const c of bundle.customers) {
    txMap.set(c.customer_id, {
      completedOrders: 0,
      completedOrdersInHistory: 0,
      completedOrdersInCurrent: 0,
      cancelledOrders: 0,
      completedSpendRaw: 0,
      lastCompletedDate: null,
      channels: new Set(),
    });
  }

  let totalCompletedRevenueRaw = 0;
  const lifetimeOrderIds: string[] = [];
  const historyWindowOrderIds: string[] = [];

  for (const order of bundle.sales) {
    if (order.order_date > input.referenceDate) continue;
    const stats = txMap.get(order.customer_id);
    if (!stats) continue;

    lifetimeOrderIds.push(order.order_id);
    const inHistory = isInDateRange(order.order_date, historyWindow);
    if (inHistory) {
      historyWindowOrderIds.push(order.order_id);
    }

    if (order.order_status === "completed") {
      stats.completedOrders += 1;
      stats.completedSpendRaw += order.total_amount_pkr;
      totalCompletedRevenueRaw += order.total_amount_pkr;
      stats.channels.add(order.channel);

      if (!stats.lastCompletedDate || order.order_date > stats.lastCompletedDate) {
        stats.lastCompletedDate = order.order_date;
      }
      if (inHistory) {
        stats.completedOrdersInHistory += 1;
      }
      if (isInDateRange(order.order_date, currentWindow)) {
        stats.completedOrdersInCurrent += 1;
      }
    } else if (order.order_status === "cancelled") {
      stats.cancelledOrders += 1;
    }
  }

  const rawRecords: Array<{
    detail: SegmentCustomerDetail;
    rawSpend: number;
  }> = bundle.customers.map((customer) => {
    const stats = txMap.get(customer.customer_id)!;
    const avgTicketRaw =
      stats.completedOrders > 0 ? stats.completedSpendRaw / stats.completedOrders : 0;

    // Exact documented precedence:
    // 1. new
    // 2. never_purchased
    // 3. recently_inactive_high_ticket
    // 4. recently_inactive_low_ticket
    // 5. frequent (completedOrdersInHistory >= frequentMinOrders, always >= 3)
    // 6. high_ticket_active
    // 7. occasional
    let primarySegment: CustomerSegmentName;
    if (isInDateRange(customer.registration_date, currentWindow)) {
      primarySegment = "new";
    } else if (stats.completedOrders === 0) {
      primarySegment = "never_purchased";
    } else if (stats.completedOrdersInCurrent === 0) {
      primarySegment =
        avgTicketRaw >= highTicketThresholdPkr
          ? "recently_inactive_high_ticket"
          : "recently_inactive_low_ticket";
    } else if (stats.completedOrdersInHistory >= frequentMinOrders) {
      primarySegment = "frequent";
    } else if (avgTicketRaw >= highTicketThresholdPkr) {
      primarySegment = "high_ticket_active";
    } else {
      primarySegment = "occasional";
    }

    return {
      rawSpend: stats.completedSpendRaw,
      detail: {
        customerId: customer.customer_id,
        name: customer.name,
        city: customer.city,
        registrationDate: customer.registration_date,
        completedOrderCount: stats.completedOrders,
        cancelledOrderCount: stats.cancelledOrders,
        completedSpendPkr: round2(stats.completedSpendRaw),
        averageTicketPkr: round2(avgTicketRaw),
        lastCompletedOrderDate: stats.lastCompletedDate,
        channelsUsed: [...stats.channels].sort(),
        primarySegment,
      },
    };
  });

  // Aggregate raw unrounded spend before rounding final segment outputs
  const segments: CustomerSegmentSummary[] = SEGMENT_ORDER.map((segment) => {
    const members = rawRecords.filter((r) => r.detail.primarySegment === segment);
    const totalSpendRaw = members.reduce((sum, m) => sum + m.rawSpend, 0);
    const totalOrders = members.reduce((sum, m) => sum + m.detail.completedOrderCount, 0);
    return {
      segment,
      customerCount: members.length,
      totalCompletedSpendPkr: round2(totalSpendRaw),
      averageTicketPkr: totalOrders > 0 ? round2(totalSpendRaw / totalOrders) : 0,
      customerIds: members.map((m) => m.detail.customerId),
    };
  });

  return {
    referenceDate: input.referenceDate,
    currentWindow,
    historyWindow,
    totalCustomers: bundle.customers.length,
    totalCompletedRevenuePkr: round2(totalCompletedRevenueRaw),
    segments,
    customers: rawRecords.map((r) => r.detail),
    evidence: {
      customerIds: bundle.customers.map((c) => c.customer_id),
      lifetimeOrderIds,
      historyWindowOrderIds,
      dateRanges: [historyWindow, currentWindow],
    },
  };
}
