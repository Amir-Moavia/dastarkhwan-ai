import type { DatasetBundle } from "../types/data.js";
import type {
  AnalyzeCustomerInput,
  AnalyzeCustomerOutput,
  PurchasedMenuItemSummary,
} from "../types/agent.js";
import { round2 } from "./finance.js";

export function analyzeCustomer(
  bundle: DatasetBundle,
  input: AnalyzeCustomerInput
): AnalyzeCustomerOutput {
  if (!input?.customerId || typeof input.customerId !== "string") {
    throw new Error("customerId must be a non-empty string");
  }

  const customer = bundle.customers.find((c) => c.customer_id === input.customerId);
  if (!customer) {
    throw new Error(`Customer not found: ${input.customerId}`);
  }

  const menuMap = new Map(bundle.menu.map((m) => [m.item_id, m]));
  const orders = bundle.sales
    .filter((o) => o.customer_id === input.customerId)
    .sort((a, b) => a.order_date.localeCompare(b.order_date));

  let completedOrderCount = 0;
  let cancelledOrderCount = 0;
  let completedSpend = 0;
  let lastCompletedOrderDate: string | null = null;
  const channelDistribution: Record<string, number> = {};
  const itemAgg = new Map<string, PurchasedMenuItemSummary>();

  for (const order of orders) {
    channelDistribution[order.channel] = (channelDistribution[order.channel] ?? 0) + 1;

    if (order.order_status === "completed") {
      completedOrderCount += 1;
      completedSpend += order.total_amount_pkr;
      if (!lastCompletedOrderDate || order.order_date > lastCompletedOrderDate) {
        lastCompletedOrderDate = order.order_date;
      }

      for (const line of order.items) {
        const menuItem = menuMap.get(line.item_id);
        const existing = itemAgg.get(line.item_id);
        const lineRevenue = line.quantity * line.unit_price_pkr;
        if (existing) {
          existing.quantity += line.quantity;
          existing.grossRevenuePkr = round2(existing.grossRevenuePkr + lineRevenue);
        } else {
          itemAgg.set(line.item_id, {
            itemId: line.item_id,
            name: menuItem?.name ?? line.item_id,
            category: menuItem?.category ?? "Unknown",
            quantity: line.quantity,
            grossRevenuePkr: round2(lineRevenue),
          });
        }
      }
    } else if (order.order_status === "cancelled") {
      cancelledOrderCount += 1;
    }
  }

  const zeroDenominatorFlagged = completedOrderCount === 0;
  const averageCompletedOrderValuePkr = zeroDenominatorFlagged
    ? 0
    : round2(completedSpend / completedOrderCount);

  return {
    customer,
    completedOrderCount,
    cancelledOrderCount,
    completedSpendPkr: round2(completedSpend),
    averageCompletedOrderValuePkr,
    zeroDenominatorFlagged,
    lastCompletedOrderDate,
    channelDistribution,
    purchasedItems: [...itemAgg.values()].sort((a, b) => b.grossRevenuePkr - a.grossRevenuePkr),
    orders,
    evidence: {
      customerIds: [customer.customer_id],
      orderIds: orders.map((o) => o.order_id),
      itemIds: [...itemAgg.keys()],
    },
  };
}
