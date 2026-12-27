import type {
  CampaignRules,
  Customer,
  DatasetBundle,
  MenuItem,
  SaleOrder,
} from "../types/data.js";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertValidDate(value: string, label: string): void {
  if (!ISO_DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`Invalid date for ${label}: "${value}"`);
  }
}

export function validateCustomers(customers: Customer[]): Set<string> {
  if (!Array.isArray(customers)) {
    throw new Error("customers dataset must be an array");
  }
  const ids = new Set<string>();
  for (const c of customers) {
    if (!c.customer_id || typeof c.customer_id !== "string") {
      throw new Error("Customer missing valid customer_id");
    }
    if (ids.has(c.customer_id)) {
      throw new Error(`Duplicate customer_id: ${c.customer_id}`);
    }
    ids.add(c.customer_id);
    assertValidDate(c.registration_date, `customer ${c.customer_id} registration_date`);
    assertValidDate(c.last_order_date, `customer ${c.customer_id} last_order_date`);
    if (typeof c.total_orders !== "number" || c.total_orders < 0) {
      throw new Error(`Invalid total_orders for customer ${c.customer_id}`);
    }
  }
  return ids;
}

export function validateMenu(menu: MenuItem[]): Map<string, MenuItem> {
  if (!Array.isArray(menu)) {
    throw new Error("menu dataset must be an array");
  }
  const map = new Map<string, MenuItem>();
  for (const item of menu) {
    if (!item.item_id || typeof item.item_id !== "string") {
      throw new Error("Menu item missing valid item_id");
    }
    if (map.has(item.item_id)) {
      throw new Error(`Duplicate item_id: ${item.item_id}`);
    }
    if (typeof item.selling_price_pkr !== "number" || item.selling_price_pkr <= 0) {
      throw new Error(`Invalid selling_price_pkr for ${item.item_id}`);
    }
    if (typeof item.food_cost_pkr !== "number" || item.food_cost_pkr <= 0) {
      throw new Error(`Invalid food_cost_pkr for ${item.item_id}`);
    }
    if (item.food_cost_pkr >= item.selling_price_pkr) {
      throw new Error(`food_cost_pkr must be lower than selling_price_pkr for ${item.item_id}`);
    }
    map.set(item.item_id, item);
  }
  return map;
}

export function validateSales(
  sales: SaleOrder[],
  customerIds: Set<string>,
  menuMap: Map<string, MenuItem>
): void {
  if (!Array.isArray(sales)) {
    throw new Error("sales dataset must be an array");
  }
  const orderIds = new Set<string>();
  for (const order of sales) {
    if (!order.order_id || typeof order.order_id !== "string") {
      throw new Error("Order missing valid order_id");
    }
    if (orderIds.has(order.order_id)) {
      throw new Error(`Duplicate order_id: ${order.order_id}`);
    }
    orderIds.add(order.order_id);

    if (!customerIds.has(order.customer_id)) {
      throw new Error(`Order ${order.order_id} references unknown customer_id: ${order.customer_id}`);
    }
    assertValidDate(order.order_date, `order ${order.order_id} order_date`);

    if (!Array.isArray(order.items) || order.items.length === 0) {
      throw new Error(`Order ${order.order_id} must contain at least one item`);
    }

    let computedTotal = 0;
    for (const line of order.items) {
      if (!menuMap.has(line.item_id)) {
        throw new Error(`Order ${order.order_id} references unknown item_id: ${line.item_id}`);
      }
      if (typeof line.quantity !== "number" || line.quantity <= 0 || !Number.isInteger(line.quantity)) {
        throw new Error(`Order ${order.order_id} has invalid quantity for ${line.item_id}`);
      }
      if (typeof line.unit_price_pkr !== "number" || line.unit_price_pkr <= 0) {
        throw new Error(`Order ${order.order_id} has invalid unit_price_pkr for ${line.item_id}`);
      }
      computedTotal += line.quantity * line.unit_price_pkr;
    }

    if (order.total_amount_pkr !== computedTotal) {
      throw new Error(
        `Order ${order.order_id} total_amount_pkr (${order.total_amount_pkr}) does not match computed total (${computedTotal})`
      );
    }
  }
}

export function validateCampaignRules(rules: CampaignRules): void {
  if (!rules || typeof rules !== "object") {
    throw new Error("campaign_rules must be an object");
  }
  if (typeof rules.monthly_budget_pkr !== "number" || rules.monthly_budget_pkr <= 0) {
    throw new Error("monthly_budget_pkr must be a positive number");
  }
  if (typeof rules.max_discount_pct !== "number" || rules.max_discount_pct < 0 || rules.max_discount_pct > 100) {
    throw new Error("max_discount_pct must be between 0 and 100");
  }
  if (
    typeof rules.min_profit_margin_pct !== "number" ||
    rules.min_profit_margin_pct < 0 ||
    rules.min_profit_margin_pct > 100
  ) {
    throw new Error("min_profit_margin_pct must be between 0 and 100");
  }
  if (!Array.isArray(rules.allowed_campaign_channels) || rules.allowed_campaign_channels.length === 0) {
    throw new Error("allowed_campaign_channels must be a non-empty array");
  }
  if (!Array.isArray(rules.excluded_days)) {
    throw new Error("excluded_days must be an array");
  }
}

export function validateAllDatasets(bundle: DatasetBundle): void {
  const customerIds = validateCustomers(bundle.customers);
  const menuMap = validateMenu(bundle.menu);
  validateSales(bundle.sales, customerIds, menuMap);
  validateCampaignRules(bundle.campaignRules);
}
