import { sanitizeErrorMessage } from "./executionTrace.js";

const MAX_PREVIEW_IDS = 25;
const MAX_PREVIEW_ORDERS = 20;
const MAX_FORMAT_STRING_LENGTH = 500;
const MAX_FORMAT_ARRAY_LENGTH = 50;
const MAX_FORMAT_OBJECT_KEYS = 50;
const MAX_FORMAT_DEPTH = 8;

/**
 * Narrowly scoped credential-key detector for structured tool results.
 * Redacts actual credential-bearing keys (API keys, secrets, passwords,
 * tokens, authorization headers, credentials, private keys) without
 * matching domain fields like `environment` or `inventory`.
 */
const CREDENTIAL_KEY_PATTERN =
  /(api[-_]?key|secret|password|passwd|token|authorization|credential|private[-_]?key)/i;

interface FormatContext {
  truncated: boolean;
}

function previewList<T>(items: readonly T[] | undefined, max: number): {
  preview: T[];
  totalCount: number;
  omittedCount: number;
  truncated: boolean;
} {
  const arr = Array.isArray(items) ? items : [];
  const truncated = arr.length > max;
  return {
    preview: arr.slice(0, max),
    totalCount: arr.length,
    omittedCount: truncated ? arr.length - max : 0,
    truncated,
  };
}

function boundValue(value: unknown, depth: number, ctx: FormatContext): unknown {
  if (depth > MAX_FORMAT_DEPTH) {
    ctx.truncated = true;
    return "[TRUNCATED_DEPTH]";
  }
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const cleaned = sanitizeErrorMessage(value);
    if (cleaned.length > MAX_FORMAT_STRING_LENGTH) {
      ctx.truncated = true;
      return `${cleaned.slice(0, MAX_FORMAT_STRING_LENGTH)}...[TRUNCATED]`;
    }
    return cleaned;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return typeof value === "boolean" || Number.isFinite(value) ? value : String(value);
  }
  if (Array.isArray(value)) {
    const sliced = value
      .slice(0, MAX_FORMAT_ARRAY_LENGTH)
      .map((item) => boundValue(item, depth + 1, ctx));
    if (value.length > MAX_FORMAT_ARRAY_LENGTH) {
      ctx.truncated = true;
      sliced.push(`[...${value.length - MAX_FORMAT_ARRAY_LENGTH} more items]`);
    }
    return sliced;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    const limit = Math.min(entries.length, MAX_FORMAT_OBJECT_KEYS);
    for (let i = 0; i < limit; i++) {
      const [k, v] = entries[i];
      if (CREDENTIAL_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = boundValue(v, depth + 1, ctx);
      }
    }
    if (entries.length > MAX_FORMAT_OBJECT_KEYS) {
      ctx.truncated = true;
      out["[truncatedKeys]"] = entries.length - MAX_FORMAT_OBJECT_KEYS;
    }
    return out;
  }
  return String(value);
}

/**
 * Formats a deterministic tool result strictly for Gemini conversation context.
 * Never mutates the original object; API responses and ExecutionTracer retain
 * the full unmodified data and evidence references.
 */
export function formatToolResultForModel(
  toolName: string,
  result: unknown
): Record<string, unknown> {
  if (result === null || result === undefined) {
    return { output: null };
  }

  try {
    const ctx: FormatContext = { truncated: false };

    if (typeof result !== "object" || Array.isArray(result)) {
      const bounded = boundValue(result, 0, ctx);
      return {
        output: bounded,
        ...(ctx.truncated ? { truncatedForModelContext: true } : {}),
      };
    }

    const raw = result as Record<string, unknown>;

    if (toolName === "analyzeSales") {
      const evidence = (raw.evidence ?? {}) as Record<string, unknown>;
      const orderPreview = previewList(evidence.orderIds as string[] | undefined, MAX_PREVIEW_IDS);
      const output = {
        dayType: boundValue(raw.dayType, 0, ctx),
        channelFilter: boundValue(raw.channelFilter, 0, ctx),
        baseline: boundValue(raw.baseline, 0, ctx),
        current: boundValue(raw.current, 0, ctx),
        deltaRevenuePkr: boundValue(raw.deltaRevenuePkr, 0, ctx),
        deltaRevenuePct: boundValue(raw.deltaRevenuePct, 0, ctx),
        percentageDenominatorZeroFlagged: boundValue(raw.percentageDenominatorZeroFlagged, 0, ctx),
        byChannel: boundValue(raw.byChannel, 0, ctx),
        evidenceSummary: {
          dateRanges: boundValue(evidence.dateRanges, 0, ctx),
          orderIdsPreview: boundValue(orderPreview.preview, 0, ctx),
          totalOrderIdsCount: orderPreview.totalCount,
          omittedOrderIdsCount: orderPreview.omittedCount,
        },
      };
      const isTruncated = orderPreview.truncated || ctx.truncated;
      return {
        output: isTruncated ? { ...output, truncatedForModelContext: true } : output,
      };
    }

    if (toolName === "segmentCustomers") {
      const segments = Array.isArray(raw.segments)
        ? (raw.segments as Array<Record<string, unknown>>).map((seg) => {
            const ids = previewList(seg.customerIds as string[] | undefined, MAX_PREVIEW_IDS);
            return {
              segment: boundValue(seg.segment, 0, ctx),
              customerCount: boundValue(seg.customerCount, 0, ctx),
              totalCompletedSpendPkr: boundValue(seg.totalCompletedSpendPkr, 0, ctx),
              averageTicketPkr: boundValue(seg.averageTicketPkr, 0, ctx),
              customerIdsPreview: boundValue(ids.preview, 0, ctx),
              omittedCustomerIdsCount: ids.omittedCount,
            };
          })
        : [];
      const customersCount = Array.isArray(raw.customers) ? raw.customers.length : 0;
      const evidence = (raw.evidence ?? {}) as Record<string, unknown>;
      const isTruncated =
        customersCount > 0 ||
        segments.some((s) => s.omittedCustomerIdsCount > 0) ||
        ctx.truncated;
      return {
        output: {
          referenceDate: boundValue(raw.referenceDate, 0, ctx),
          currentWindow: boundValue(raw.currentWindow, 0, ctx),
          historyWindow: boundValue(raw.historyWindow, 0, ctx),
          totalCustomers: boundValue(raw.totalCustomers, 0, ctx),
          totalCompletedRevenuePkr: boundValue(raw.totalCompletedRevenuePkr, 0, ctx),
          segments,
          omittedDetailRecordCount: customersCount,
          evidenceSummary: {
            dateRanges: boundValue(evidence.dateRanges, 0, ctx),
            lifetimeOrderCount: Array.isArray(evidence.lifetimeOrderIds)
              ? evidence.lifetimeOrderIds.length
              : 0,
            historyWindowOrderCount: Array.isArray(evidence.historyWindowOrderIds)
              ? evidence.historyWindowOrderIds.length
              : 0,
          },
          ...(isTruncated ? { truncatedForModelContext: true } : {}),
        },
      };
    }

    if (toolName === "analyzeCustomer") {
      const orders = previewList(raw.orders as unknown[] | undefined, MAX_PREVIEW_ORDERS);
      const output = {
        customer: boundValue(raw.customer, 0, ctx),
        completedOrderCount: boundValue(raw.completedOrderCount, 0, ctx),
        cancelledOrderCount: boundValue(raw.cancelledOrderCount, 0, ctx),
        completedSpendPkr: boundValue(raw.completedSpendPkr, 0, ctx),
        averageCompletedOrderValuePkr: boundValue(raw.averageCompletedOrderValuePkr, 0, ctx),
        zeroDenominatorFlagged: boundValue(raw.zeroDenominatorFlagged, 0, ctx),
        lastCompletedOrderDate: boundValue(raw.lastCompletedOrderDate, 0, ctx),
        channelDistribution: boundValue(raw.channelDistribution, 0, ctx),
        purchasedItems: boundValue(raw.purchasedItems, 0, ctx),
        ordersPreview: boundValue(orders.preview, 0, ctx),
        totalOrderCount: orders.totalCount,
        omittedOrderCount: orders.omittedCount,
        evidence: boundValue(raw.evidence, 0, ctx),
      };
      const isTruncated = orders.truncated || ctx.truncated;
      return {
        output: isTruncated ? { ...output, truncatedForModelContext: true } : output,
      };
    }

    if (toolName === "analyzeMenuPerformance") {
      const evidence = (raw.evidence ?? {}) as Record<string, unknown>;
      const orderPreview = previewList(evidence.orderIds as string[] | undefined, MAX_PREVIEW_IDS);
      const itemIdsPreview = previewList(evidence.itemIds as string[] | undefined, MAX_PREVIEW_IDS);
      const output = {
        ...(raw.dateRange !== undefined ? { dateRange: boundValue(raw.dateRange, 0, ctx) } : {}),
        ...(raw.categoryFilter !== undefined
          ? { categoryFilter: boundValue(raw.categoryFilter, 0, ctx) }
          : {}),
        items: boundValue(raw.items, 0, ctx),
        categories: boundValue(raw.categories, 0, ctx),
        totalGrossRevenuePkr: boundValue(raw.totalGrossRevenuePkr, 0, ctx),
        totalFoodCostPkr: boundValue(raw.totalFoodCostPkr, 0, ctx),
        totalContributionProfitPkr: boundValue(raw.totalContributionProfitPkr, 0, ctx),
        totalContributionMarginPct: boundValue(raw.totalContributionMarginPct, 0, ctx),
        evidenceSummary: {
          ...(evidence.dateRanges !== undefined
            ? { dateRanges: boundValue(evidence.dateRanges, 0, ctx) }
            : {}),
          itemIdsPreview: boundValue(itemIdsPreview.preview, 0, ctx),
          totalItemIdsCount: itemIdsPreview.totalCount,
          omittedItemIdsCount: itemIdsPreview.omittedCount,
          orderIdsPreview: boundValue(orderPreview.preview, 0, ctx),
          totalOrderIdsCount: orderPreview.totalCount,
          omittedOrderIdsCount: orderPreview.omittedCount,
        },
      };
      const isTruncated = orderPreview.truncated || itemIdsPreview.truncated || ctx.truncated;
      return {
        output: isTruncated ? { ...output, truncatedForModelContext: true } : output,
      };
    }

    // compareCampaigns, validateCampaign, and general objects
    const bounded = boundValue(raw, 0, ctx) as Record<string, unknown>;
    return {
      output: ctx.truncated ? { ...bounded, truncatedForModelContext: true } : bounded,
    };
  } catch (err) {
    return {
      error: {
        code: "FORMAT_ERROR",
        message: sanitizeErrorMessage(
          err instanceof Error ? err.message : "Failed to format tool result for model context"
        ),
      },
    };
  }
}
