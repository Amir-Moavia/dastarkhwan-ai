import crypto from "node:crypto";
import type { EvidenceReferences } from "../types/agent.js";

export type TraceStatus = "success" | "error";

export interface ToolExecutionTrace {
  traceId: string;
  toolName: string;
  status: TraceStatus;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  sanitizedArgs: unknown;
  resultSummary?: string;
  evidence?: EvidenceReferences;
  error?: string;
}

const MAX_STRING_LENGTH = 500;
const MAX_ARRAY_LENGTH = 50;
const MAX_OBJECT_KEYS = 50;

const SENSITIVE_KEY_PATTERN = /(api[-_]?key|secret|token|password|authorization|credential|env)/i;
const GOOGLE_API_KEY_PATTERN = /AIza[0-9A-Za-z_-]{10,}/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._\-+/=]+/gi;
const KV_SECRET_PATTERN =
  /\b([A-Za-z0-9_-]*(?:api[-_]?key|secret|token|password|credential|authorization)[A-Za-z0-9_-]*)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const UNIX_PATH_PATTERN = /(?:\/(?:home|Users|var|etc|tmp|app|opt|srv|root)\/[^\s"',;)]+)/g;
const WIN_PATH_PATTERN = /[A-Za-z]:\\(?:[^\s"',;)]+)/g;

export function sanitizeArgs(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED]`
      : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    const sliced = value
      .slice(0, MAX_ARRAY_LENGTH)
      .map((item) => sanitizeArgs(item, depth + 1));
    if (value.length > MAX_ARRAY_LENGTH) {
      sliced.push(`[...${value.length - MAX_ARRAY_LENGTH} more items]`);
    }
    return sliced;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    const limit = Math.min(entries.length, MAX_OBJECT_KEYS);
    for (let i = 0; i < limit; i++) {
      const [k, v] = entries[i];
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeArgs(v, depth + 1);
      }
    }
    if (entries.length > MAX_OBJECT_KEYS) {
      out["[truncatedKeys]"] = entries.length - MAX_OBJECT_KEYS;
    }
    return out;
  }
  return String(value);
}

export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(GOOGLE_API_KEY_PATTERN, "[REDACTED]")
    .replace(BEARER_PATTERN, "Bearer [REDACTED]")
    .replace(KV_SECRET_PATTERN, "$1=[REDACTED]")
    .replace(UNIX_PATH_PATTERN, "[PATH_REDACTED]")
    .replace(WIN_PATH_PATTERN, "[PATH_REDACTED]");
}

export function normalizeError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
      ? err
      : "Unknown tool execution error";
  return sanitizeErrorMessage(raw);
}

export class ExecutionTracer {
  private readonly traces: ToolExecutionTrace[] = [];

  record(entry: Omit<ToolExecutionTrace, "traceId">): ToolExecutionTrace {
    const trace: ToolExecutionTrace = {
      traceId: `tr_${crypto.randomUUID()}`,
      ...entry,
      ...(entry.error !== undefined ? { error: sanitizeErrorMessage(entry.error) } : {}),
    };
    this.traces.push(structuredClone(trace));
    return structuredClone(trace);
  }

  getTraces(): ToolExecutionTrace[] {
    return structuredClone(this.traces);
  }

  clear(): void {
    this.traces.length = 0;
  }
}




