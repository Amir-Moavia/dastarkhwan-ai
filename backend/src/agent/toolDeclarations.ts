import { Type, type FunctionDeclaration, type Schema } from "@google/genai";

const dateRangeSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    startDate: { type: Type.STRING, description: "Inclusive start date in YYYY-MM-DD format." },
    endDate: { type: Type.STRING, description: "Inclusive end date in YYYY-MM-DD format." },
  },
  required: ["startDate", "endDate"],
};

const segmentEnum = [
  "new",
  "never_purchased",
  "recently_inactive_high_ticket",
  "recently_inactive_low_ticket",
  "frequent",
  "high_ticket_active",
  "occasional",
];

const channelEnum = ["dine_in", "takeaway", "delivery"];

const weekdayEnum = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const campaignAssumptionsSchema: Schema = {
  type: Type.OBJECT,
  description:
    "Explicit campaign assumptions. Do not provide expectedRedemptionCount (derived on the backend).",
  properties: {
    eligibleCustomerCount: {
      type: Type.INTEGER,
      description: "Non-negative safe integer count of eligible customers.",
    },
    expectedRedemptionRate: {
      type: Type.NUMBER,
      description: "Expected redemption rate between 0 and 1 (inclusive).",
    },
    discountPct: {
      type: Type.NUMBER,
      description: "Discount percentage between 0 and 100 (inclusive).",
    },
    discountScope: {
      type: Type.OBJECT,
      description:
        "Discriminated scope: full_basket must NOT include itemIds or categories; selected_items requires itemIds (and must not include categories); category requires categories (and must not include itemIds).",
      properties: {
        type: {
          type: Type.STRING,
          enum: ["full_basket", "selected_items", "category"],
        },
        itemIds: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Required only when type is selected_items.",
        },
        categories: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Required only when type is category.",
        },
        basketItems: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              item_id: { type: Type.STRING },
              quantity: { type: Type.INTEGER },
            },
            required: ["item_id", "quantity"],
          },
          description: "Non-empty list of menu items and positive integer quantities in the basket.",
        },
      },
      required: ["type", "basketItems"],
    },
    channel: {
      type: Type.STRING,
      enum: channelEnum,
    },
    scheduledDays: {
      type: Type.ARRAY,
      items: { type: Type.STRING, enum: weekdayEnum },
      description: "Non-empty list of scheduled weekdays.",
    },
    referenceDate: {
      type: Type.STRING,
      description: "ISO date (YYYY-MM-DD) used for reproducible segment verification and pricing reference.",
    },
    simulationPeriod: {
      ...dateRangeSchema,
      description: "Optional intended campaign period for weekday scheduling validation.",
    },
  },
  required: [
    "eligibleCustomerCount",
    "expectedRedemptionRate",
    "discountPct",
    "discountScope",
    "channel",
    "scheduledDays",
    "referenceDate",
  ],
};

/**
 * Gemini function declarations for all six deterministic backend tools.
 *
 * SECURITY / AUTHORITY BOUNDARY:
 * `campaignRules` and `previouslyApprovedDiscountSpendPkr` are intentionally
 * OMITTED from `validateCampaign` — they are injected exclusively by the backend.
 */
export const GEMINI_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "analyzeSales",
    description:
      "Compare completed revenue, cancelled orders, AOV, and channel breakdowns across two inclusive date ranges.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        baselinePeriod: dateRangeSchema,
        currentPeriod: dateRangeSchema,
        dayType: {
          type: Type.STRING,
          enum: ["all", "weekend", "weekday"],
          description: "Optional filter for all days, weekends (Sat/Sun), or weekdays.",
        },
        channel: {
          type: Type.STRING,
          enum: channelEnum,
          description: "Optional channel filter.",
        },
      },
      required: ["baselinePeriod", "currentPeriod"],
    },
  },
  {
    name: "segmentCustomers",
    description:
      "Deterministically segment all customers from sales.json using an explicit referenceDate and documented precedence.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        referenceDate: {
          type: Type.STRING,
          description: "Reference ISO date (YYYY-MM-DD) for reproducible segmentation.",
        },
        windowDays: {
          type: Type.INTEGER,
          description: "Optional window length in days (default 28).",
        },
        highTicketThresholdPkr: {
          type: Type.NUMBER,
          description: "Optional high-ticket threshold in PKR (default 2500).",
        },
        frequentMinOrders: {
          type: Type.INTEGER,
          description: "Optional minimum completed orders for frequent segment (default 3, minimum 3).",
        },
      },
      required: ["referenceDate"],
    },
  },
  {
    name: "analyzeCustomer",
    description:
      "Inspect a single customer's transaction-derived order counts, completed spend, AOV, channels, and purchased items.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: {
          type: Type.STRING,
          description: "Exact customer_id (e.g., CUST-001).",
        },
      },
      required: ["customerId"],
    },
  },
  {
    name: "analyzeMenuPerformance",
    description:
      "Analyze item-level and category-level units sold, gross revenue, food cost, contribution profit, and margin.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        dateRange: {
          ...dateRangeSchema,
          description: "Optional inclusive date range filter.",
        },
        category: {
          type: Type.STRING,
          description: "Optional menu category filter.",
        },
      },
    },
  },
  {
    name: "compareCampaigns",
    description:
      "Deterministically simulate at least 2 candidate marketing campaigns using actual menu prices, food costs, and explicit assumptions.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        candidates: {
          type: Type.ARRAY,
          minItems: "2",
          description: "Must contain at least 2 campaign candidates for comparison.",
          items: {
            type: Type.OBJECT,
            properties: {
              campaignId: { type: Type.STRING },
              name: { type: Type.STRING },
              targetSegment: { type: Type.STRING, enum: segmentEnum },
              assumptions: campaignAssumptionsSchema,
            },
            required: ["campaignId", "name", "assumptions"],
          },
        },
      },
      required: ["candidates"],
    },
  },
  {
    name: "validateCampaign",
    description:
      "Independently recalculate campaign financials and enforce active backend CampaignRules and session budget. Backend injects authoritative rules and previously approved session spend automatically.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        campaignId: { type: Type.STRING },
        targetSegment: { type: Type.STRING, enum: segmentEnum },
        assumptions: campaignAssumptionsSchema,
      },
      required: ["campaignId", "assumptions"],
    },
  },
];
