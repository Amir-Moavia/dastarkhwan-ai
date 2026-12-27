import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type GenerateContentResponse,
} from "@google/genai";
import { DASTARKHWAN_SYSTEM_PROMPT } from "./prompts.js";
import { GEMINI_TOOL_DECLARATIONS } from "./toolDeclarations.js";
import { sanitizeErrorMessage } from "./executionTrace.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
export const DEFAULT_GEMINI_TIMEOUT_MS = 30000;

export type GeminiErrorCode =
  | "GEMINI_NOT_CONFIGURED"
  | "GEMINI_QUOTA_EXCEEDED"
  | "GEMINI_TIMEOUT"
  | "GEMINI_API_ERROR"
  | "GEMINI_MALFORMED_RESPONSE"
  | "GEMINI_SAFETY_BLOCKED"
  | "GEMINI_MALFORMED_FUNCTION_CALL";

export class GeminiClientError extends Error {
  readonly code: GeminiErrorCode;
  readonly httpStatus: number;

  constructor(code: GeminiErrorCode, message: string, httpStatus: number) {
    super(sanitizeErrorMessage(message));
    this.name = "GeminiClientError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface GeminiGenerateRequest {
  contents: Content[];
  systemInstruction?: string;
  functionDeclarations?: FunctionDeclaration[];
  model?: string;
  timeoutMs?: number;
}

export interface GeminiGenerateResult {
  candidateContent: Content;
  text: string | undefined;
  functionCalls: FunctionCall[];
  modelVersion?: string;
  finishReason?: string;
}

export interface GeminiClient {
  generateContent(request: GeminiGenerateRequest): Promise<GeminiGenerateResult>;
}

export interface GoogleGeminiClientOptions {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}

function parseTimeoutMs(value: number | string | undefined): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_GEMINI_TIMEOUT_MS;
}

export function normalizeGeminiError(err: unknown, timedOut = false): GeminiClientError {
  if (err instanceof GeminiClientError) {
    return err;
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
      ? err
      : "Unknown Gemini API error";
  const safeMsg = sanitizeErrorMessage(rawMsg);

  if (timedOut || (err instanceof Error && (err.name === "AbortError" || /abort|timeout/i.test(err.message)))) {
    return new GeminiClientError(
      "GEMINI_TIMEOUT",
      "Gemini API request timed out",
      502
    );
  }

  const status =
    typeof err === "object" && err !== null && "status" in err
      ? (err as { status?: unknown }).status
      : undefined;

  if (status === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMsg)) {
    return new GeminiClientError(
      "GEMINI_QUOTA_EXCEEDED",
      "Gemini API quota or rate limit exceeded",
      429
    );
  }

  return new GeminiClientError(
    "GEMINI_API_ERROR",
    safeMsg || "Gemini API request failed",
    502
  );
}

export function parseGenerateContentResponse(
  response: GenerateContentResponse | null | undefined
): GeminiGenerateResult {
  if (!response || typeof response !== "object") {
    throw new GeminiClientError(
      "GEMINI_MALFORMED_RESPONSE",
      "Gemini returned an empty or malformed response",
      502
    );
  }

  if (response.promptFeedback?.blockReason) {
    throw new GeminiClientError(
      "GEMINI_SAFETY_BLOCKED",
      `Gemini blocked the prompt (${String(response.promptFeedback.blockReason)})`,
      502
    );
  }

  const candidates = response.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    throw new GeminiClientError(
      "GEMINI_MALFORMED_RESPONSE",
      "Gemini response contained no candidates",
      502
    );
  }

  const first = candidates[0];
  const finishReason = first?.finishReason ? String(first.finishReason) : undefined;
  if (finishReason === "SAFETY" || finishReason === "BLOCKLIST" || finishReason === "PROHIBITED_CONTENT") {
    throw new GeminiClientError(
      "GEMINI_SAFETY_BLOCKED",
      `Gemini blocked the response (${finishReason})`,
      502
    );
  }

  const candidateContent = first?.content;
  if (!candidateContent || !Array.isArray(candidateContent.parts) || candidateContent.parts.length === 0) {
    throw new GeminiClientError(
      "GEMINI_MALFORMED_RESPONSE",
      "Gemini candidate contained no content parts",
      502
    );
  }

  const functionCalls: FunctionCall[] = [];
  for (const part of candidateContent.parts) {
    if (part.functionCall) {
      const fc = part.functionCall;
      if (typeof fc.name !== "string" || fc.name.trim().length === 0) {
        throw new GeminiClientError(
          "GEMINI_MALFORMED_FUNCTION_CALL",
          "Gemini function call is missing a valid function name",
          502
        );
      }
      if (fc.id !== undefined && (typeof fc.id !== "string" || fc.id.trim().length === 0)) {
        throw new GeminiClientError(
          "GEMINI_MALFORMED_FUNCTION_CALL",
          "Gemini function call has an invalid id",
          502
        );
      }
      functionCalls.push({
        ...(fc.id !== undefined ? { id: fc.id } : {}),
        name: fc.name,
        args: fc.args,
      });
    }
  }

  const text = typeof response.text === "string" && response.text.trim().length > 0
    ? response.text
    : undefined;

  if (functionCalls.length === 0 && text === undefined) {
    throw new GeminiClientError(
      "GEMINI_MALFORMED_RESPONSE",
      "Gemini returned neither text nor function calls",
      502
    );
  }

  return {
    candidateContent,
    text,
    functionCalls,
    modelVersion: response.modelVersion,
    finishReason,
  };
}

export class GoogleGeminiClient implements GeminiClient {
  private readonly apiKey: string | undefined;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly sdk: GoogleGenAI | null;

  constructor(options: GoogleGeminiClientOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.GEMINI_API_KEY;
    this.model = options.model ?? (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL);
    this.timeoutMs = parseTimeoutMs(options.timeoutMs ?? process.env.GEMINI_REQUEST_TIMEOUT_MS);
    this.sdk =
      this.apiKey && this.apiKey.trim().length > 0
        ? new GoogleGenAI({ apiKey: this.apiKey.trim() })
        : null;
  }

  async generateContent(request: GeminiGenerateRequest): Promise<GeminiGenerateResult> {
    if (!this.sdk) {
      throw new GeminiClientError(
        "GEMINI_NOT_CONFIGURED",
        "GEMINI_API_KEY is not configured on the backend",
        503
      );
    }

    const effectiveTimeout = parseTimeoutMs(request.timeoutMs ?? this.timeoutMs);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeout);

    try {
      const response = await this.sdk.models.generateContent({
        model: request.model ?? this.model,
        contents: request.contents,
        config: {
          systemInstruction: request.systemInstruction ?? DASTARKHWAN_SYSTEM_PROMPT,
          tools: [
            {
              functionDeclarations: request.functionDeclarations ?? GEMINI_TOOL_DECLARATIONS,
            },
          ],
          abortSignal: controller.signal,
        },
      });
      return parseGenerateContentResponse(response);
    } catch (err) {
      throw normalizeGeminiError(err, timedOut);
    } finally {
      clearTimeout(timer);
    }
  }
}
