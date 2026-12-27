export interface Customer {
  customer_id: string;
  name: string;
  registration_date: string;
  city: string;
  total_orders: number;
  favourite_category: string;
  last_order_date: string;
  customer_status: string;
}

export interface MenuItem {
  item_id: string;
  name: string;
  category: string;
  selling_price_pkr: number;
  food_cost_pkr: number;
  is_available: boolean;
}

export interface OrderItem {
  item_id: string;
  quantity: number;
  unit_price_pkr: number;
}

export interface SaleOrder {
  order_id: string;
  customer_id: string;
  order_date: string;
  items: OrderItem[];
  channel: string;
  order_status: string;
  total_amount_pkr: number;
}

export interface CampaignRules {
  monthly_budget_pkr: number;
  max_discount_pct: number;
  min_profit_margin_pct: number;
  allowed_campaign_channels: string[];
  excluded_days: string[];
}

export interface DatasetBundle {
  customers: Customer[];
  menu: MenuItem[];
  sales: SaleOrder[];
  campaignRules: CampaignRules;
}
