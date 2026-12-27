# Data Model: Dastarkhwan AI

All datasets are stored as synthetic JSON files in `data/`, loaded by `backend/src/services/dataService.ts`, and validated by `backend/src/validation/validateData.ts`. TypeScript interfaces are defined in `backend/src/types/data.ts`. All monetary values are in **PKR**.

## 1. JSON Filenames vs. TypeScript `DatasetBundle`
| JSON File (`data/`) | `DatasetBundle` Property | TypeScript Type |
| :--- | :--- | :--- |
| `customers.json` | `customers` | `Customer[]` |
| `menu.json` | `menu` | `MenuItem[]` |
| `sales.json` | `sales` | `SaleOrder[]` |
| `campaign_rules.json` | `campaignRules` | `CampaignRules` |

## 2. `customers.json` (`Customer`)
| Field | Type | Description |
| :--- | :--- | :--- |
| `customer_id` | `string` | Unique stable ID (e.g., `CUST-001`) |
| `name` | `string` | Synthetic Pakistani customer name |
| `registration_date` | `string` | ISO-8601 date (`YYYY-MM-DD`) |
| `city` | `string` | City (e.g., `Lahore`, `Karachi`, `Islamabad`, `Rawalpindi`, `Faisalabad`) |
| `total_orders` | `number` | Non-negative integer count of orders |
| `favourite_category` | `string` | Most-ordered menu category |
| `last_order_date` | `string` | ISO-8601 date (`YYYY-MM-DD`) |
| `customer_status` | `string` | Activity/cohort label (e.g., `recently_inactive`, `frequent`, `occasional`, `high_value`, `new`) |

## 3. `menu.json` (`MenuItem`)
| Field | Type | Description |
| :--- | :--- | :--- |
| `item_id` | `string` | Unique stable ID (e.g., `ITEM-001`) |
| `name` | `string` | Dish name (e.g., `Chicken Karahi (Full)`) |
| `category` | `string` | `Karahi`, `Biryani`, `BBQ`, `Handi`, `Pulao`, `Naan`, `Drinks` |
| `selling_price_pkr` | `number` | Positive selling price in PKR |
| `food_cost_pkr` | `number` | Positive food/preparation cost in PKR (`food_cost_pkr < selling_price_pkr`) |
| `is_available` | `boolean` | Whether the item is currently available |

## 4. `sales.json` (`SaleOrder` & `OrderItem`)
### `SaleOrder`
| Field | Type | Description |
| :--- | :--- | :--- |
| `order_id` | `string` | Unique stable ID (e.g., `ORD-1001`) |
| `customer_id` | `string` | Foreign key -> `customers.json` (`customer_id`) |
| `order_date` | `string` | ISO-8601 date (`YYYY-MM-DD`) |
| `items` | `OrderItem[]` | Non-empty array of ordered line items |
| `channel` | `string` | `dine_in`, `takeaway`, or `delivery` |
| `order_status` | `string` | `completed` or `cancelled` |
| `total_amount_pkr` | `number` | Exact sum of `quantity * unit_price_pkr` across `items` |

### `OrderItem`
| Field | Type | Description |
| :--- | :--- | :--- |
| `item_id` | `string` | Foreign key -> `menu.json` (`item_id`) |
| `quantity` | `number` | Positive integer |
| `unit_price_pkr` | `number` | Positive unit price in PKR |

## 5. `campaign_rules.json` (`CampaignRules`)
| Field | Type | Description |
| :--- | :--- | :--- |
| `monthly_budget_pkr` | `number` | Positive maximum monthly campaign discount budget in PKR |
| `max_discount_pct` | `number` | Maximum allowed discount percentage (`0`–`100`) |
| `min_profit_margin_pct` | `number` | Minimum required contribution margin percentage (`0`–`100`) |
| `allowed_campaign_channels` | `string[]` | Non-empty list of eligible channels (e.g., `["dine_in", "takeaway", "delivery"]`) |
| `excluded_days` | `string[]` | Days excluded from campaigns (e.g., `["Friday"]`) |

## 6. Referential Integrity & Validation Rules
- `sales.json` `customer_id` must exist in `customers.json` (`customer_id`).
- `sales.json` `items[].item_id` must exist in `menu.json` (`item_id`).
- `total_amount_pkr` must equal `sum(item.quantity * item.unit_price_pkr)`.
- `food_cost_pkr` must be strictly less than `selling_price_pkr`.
- Validation fails explicitly on any violation and never silently repairs inconsistent data.
