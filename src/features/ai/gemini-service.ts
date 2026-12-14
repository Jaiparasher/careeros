import "server-only";

import { GoogleGenAI } from "@google/genai";
import { getAiConfig } from "@/lib/env";
import {
  aiGenerateOptionsSchema,
  MAX_PROMPT_LENGTH,
  MAX_EXTENDED_PROMPT_LENGTH,
  type AiGenerateOptions,
  type AiErrorCode,
} from "./schema";

export interface AudioTranscriptionOptions {
  audioBase64: string;
  mimeType: string;
  hintKeywords?: string;
  timeoutMs?: number;
}

export function normalizeAudioMimeType(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "audio/webm";
  const allowed = new Set([
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/mpeg",
    "audio/wav",
    "audio/aac",
    "audio/flac",
  ]);
  return allowed.has(base) ? base : "audio/webm";
}

export interface AiGenerateResult {
  text: string;
  model: string;
  finishReason?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export class AiServiceError extends Error {
  code: AiErrorCode;
  status: number;
  details?: unknown;

  constructor(message: string, code: AiErrorCode, status: number, details?: unknown) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function sanitizeErrorMessage(message: string, apiKey?: string): string {
  let sanitized = message;
  if (apiKey && apiKey.length > 4) {
    sanitized = sanitized.replaceAll(apiKey, "[REDACTED_API_KEY]");
  }
  // Redact URL query param keys like ?key=AIza... or &key=AIza...
  sanitized = sanitized.replace(/key=[A-Za-z0-9_\-]+/gi, "key=[REDACTED]");
  // Redact Bearer tokens
  sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9_\-\.]+/gi, "Bearer [REDACTED]");
  return sanitized;
}

const GEMINI_FALLBACK_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-3.5-flash-lite",
] as const;

export function getGeminiFallbackModels(primaryModel: string): string[] {
  const candidates = [primaryModel, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== primaryModel)];
  return candidates.slice(0, 3);
}

function extractRawErrorText(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    if (cause instanceof Error) {
      const code = (cause as Error & { code?: string }).code;
      return `${err.message} | cause: ${code ? `${code} ` : ""}${cause.message}`;
    }
    if (cause && typeof cause === "object" && "code" in cause) {
      return `${err.message} | cause: ${String((cause as { code?: unknown }).code)}`;
    }
    return err.message;
  }
  return String(err);
}

export function normalizeAiError(err: unknown, apiKey?: string): AiServiceError {
  if (err instanceof AiServiceError) {
    return err;
  }

  const rawMessage = extractRawErrorText(err);
  const sanitizedMessage = sanitizeErrorMessage(rawMessage, apiKey);
  const lowerMsg = sanitizedMessage.toLowerCase();

  if (process.env.NODE_ENV !== "test") {
    console.error("[GeminiService] Provider error:", sanitizedMessage);
  }

  // Timeout check
  if (
    lowerMsg.includes("timeout") ||
    lowerMsg.includes("aborted") ||
    lowerMsg.includes("ai_request_timeout")
  ) {
    return new AiServiceError(
      "AI request timed out. Please try again.",
      "TIMEOUT",
      504
    );
  }

  // Quota / Rate limit check
  if (
    lowerMsg.includes("429") ||
    lowerMsg.includes("quota") ||
    lowerMsg.includes("resource has been exhausted") ||
    lowerMsg.includes("rate limit")
  ) {
    return new AiServiceError(
      "Gemini API rate limit or quota exceeded. Please check your Google AI Studio quota or try again later.",
      "QUOTA_EXCEEDED",
      429
    );
  }

  // Authentication check
  if (
    lowerMsg.includes("api_key_invalid") ||
    lowerMsg.includes("api key not valid") ||
    lowerMsg.includes("unauthenticated") ||
    lowerMsg.includes("permission denied") ||
    lowerMsg.includes("401") ||
    lowerMsg.includes("403")
  ) {
    return new AiServiceError(
      "Gemini API authentication failed. Please verify your GEMINI_API_KEY configuration.",
      "MISSING_API_KEY",
      503
    );
  }

  // Content safety / blocked check
  if (
    lowerMsg.includes("safety") ||
    lowerMsg.includes("blocked") ||
    lowerMsg.includes("harm_category") ||
    lowerMsg.includes("candidate was blocked")
  ) {
    return new AiServiceError(
      "The request was blocked by content safety filters.",
      "CONTENT_FILTERED",
      400
    );
  }

  // Model unavailable / high demand (503)
  if (
    lowerMsg.includes("503") ||
    lowerMsg.includes("high demand") ||
    lowerMsg.includes("service unavailable") ||
    lowerMsg.includes("\"status\":\"unavailable\"")
  ) {
    return new AiServiceError(
      "Gemini AI is temporarily experiencing high demand (503). Please wait a moment and retry.",
      "PROVIDER_ERROR",
      503
    );
  }

  // Deprecated / missing model (404)
  if (
    lowerMsg.includes("not_found") ||
    lowerMsg.includes("is not found for api version") ||
    lowerMsg.includes("not supported for generatecontent") ||
    lowerMsg.includes("no longer available to new users")
  ) {
    return new AiServiceError(
      "Configured Gemini model is unavailable for your key. Set GEMINI_MODEL=gemini-3.1-flash-lite or gemini-3.5-flash.",
      "PROVIDER_ERROR",
      502
    );
  }

  // Malformed audio / invalid argument (400)
  if (
    lowerMsg.includes("invalid_argument") ||
    lowerMsg.includes("unable to process input")
  ) {
    return new AiServiceError(
      "Gemini could not process the request input (400 Invalid Argument). If recording audio, capture 1-2+ seconds of clear speech and retry.",
      "INVALID_REQUEST",
      400
    );
  }

  // Network / transport failure
  if (
    lowerMsg.includes("fetch failed") ||
    lowerMsg.includes("econnreset") ||
    lowerMsg.includes("etimedout") ||
    lowerMsg.includes("enotfound") ||
    lowerMsg.includes("eai_again") ||
    lowerMsg.includes("socket hang up") ||
    lowerMsg.includes("undici")
  ) {
    return new AiServiceError(
      "Network connection to Gemini AI failed. Check your internet/VPN/firewall and try again.",
      "PROVIDER_ERROR",
      502
    );
  }

  // Generic provider error
  return new AiServiceError(
    "Failed to communicate with AI provider.",
    "PROVIDER_ERROR",
    502
  );
}

function isModelUnavailableError(lowerMsg: string): boolean {
  return (
    lowerMsg.includes("not_found") ||
    lowerMsg.includes("is not found for api version") ||
    lowerMsg.includes("not supported for generatecontent") ||
    lowerMsg.includes("no longer available to new users")
  );
}

function isTransientRetryableError(lowerMsg: string): boolean {
  return (
    lowerMsg.includes("503") ||
    lowerMsg.includes("high demand") ||
    lowerMsg.includes("unavailable") ||
    lowerMsg.includes("429") ||
    lowerMsg.includes("quota") ||
    lowerMsg.includes("500") ||
    lowerMsg.includes("502") ||
    lowerMsg.includes("504") ||
    lowerMsg.includes("fetch failed") ||
    lowerMsg.includes("econnreset") ||
    lowerMsg.includes("etimedout") ||
    lowerMsg.includes("eai_again") ||
    lowerMsg.includes("socket hang up")
  );
}

export class GeminiService {
  private client: GoogleGenAI | null = null;
  private clientApiKey?: string;
  private hasInjectedClient = false;
  private apiKey?: string;
  private defaultModel: string;

  constructor(options?: {
    apiKey?: string;
    model?: string;
    client?: GoogleGenAI;
  }) {
    this.apiKey = options?.apiKey;
    this.defaultModel = options?.model ?? "";
    if (options?.client) {
      this.client = options.client;
      this.hasInjectedClient = true;
    } else if (options?.apiKey) {
      this.client = new GoogleGenAI({ apiKey: options.apiKey });
      this.clientApiKey = options.apiKey;
    }
  }

  isConfigured(): boolean {
    const config = getAiConfig();
    return Boolean(this.apiKey || config.apiKey);
  }

  getModel(): string {
    const config = getAiConfig();
    return this.defaultModel || config.model || "gemini-2.5-flash";
  }

  private getClient(): GoogleGenAI {
    const config = getAiConfig();
    const key = this.apiKey ?? config.apiKey;
    if (!key) {
      if (!this.hasInjectedClient) {
        this.client = null;
        this.clientApiKey = undefined;
      }
      throw new AiServiceError(
        "Gemini API key is not configured on the server. Please set the GEMINI_API_KEY environment variable.",
        "MISSING_API_KEY",
        503
      );
    }
    if (!this.client || (!this.hasInjectedClient && this.clientApiKey !== key)) {
      this.client = new GoogleGenAI({ apiKey: key });
      this.clientApiKey = key;
    }
    return this.client;
  }

  async generateContent(
    rawOptions: AiGenerateOptions & { maxPromptLength?: number }
  ): Promise<AiGenerateResult> {
    const requestedMaxLength = rawOptions.maxPromptLength;
    let parsed;

    if (requestedMaxLength && requestedMaxLength > MAX_PROMPT_LENGTH) {
      const cappedLimit = Math.min(requestedMaxLength, MAX_EXTENDED_PROMPT_LENGTH);
      const { prompt, ...rest } = rawOptions;
      const baseParsed = aiGenerateOptionsSchema.safeParse({ ...rest, prompt: "ok" });
      if (!baseParsed.success) {
        parsed = baseParsed;
      } else {
        const trimmedPrompt = typeof prompt === "string" ? prompt.trim() : "";
        if (trimmedPrompt.length === 0) {
          throw new AiServiceError("Invalid AI request payload: Prompt cannot be empty", "INVALID_REQUEST", 400);
        }
        if (trimmedPrompt.length > cappedLimit) {
          throw new AiServiceError(
            `Invalid AI request payload: Prompt must be ${cappedLimit} characters or less`,
            "INVALID_REQUEST",
            400
          );
        }
        parsed = { success: true as const, data: { ...baseParsed.data, prompt: trimmedPrompt } };
      }
    } else {
      parsed = aiGenerateOptionsSchema.safeParse(rawOptions);
    }

    if (!parsed.success) {
      throw new AiServiceError(
        `Invalid AI request payload: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
        "INVALID_REQUEST",
        400,
        parsed.error.issues
      );
    }

    const options = parsed.data;
    return this.executeGenerateWithRetry({
      contents: options.prompt,
      config: {
        systemInstruction: options.systemInstruction,
        temperature: options.temperature,
        maxOutputTokens: options.maxOutputTokens,
        ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
        ...(options.responseJsonSchema
          ? { responseJsonSchema: options.responseJsonSchema }
          : {}),
      },
      timeoutMs: options.timeoutMs ?? 30_000,
      safetyMessage: "The request was blocked by content safety filters.",
      trimText: false,
    });
  }

  /**
   * Transcribes a recorded candidate audio clip via Gemini multimodal input.
   * API keys remain strictly server-side.
   */
  async transcribeAudio(options: AudioTranscriptionOptions): Promise<AiGenerateResult> {
    const trimmedBase64 = (options.audioBase64 || "").trim();
    if (!trimmedBase64 || trimmedBase64.length < 16) {
      throw new AiServiceError(
        "Recorded audio clip is empty. Please record at least 1-2 seconds of speech.",
        "INVALID_REQUEST",
        400
      );
    }
    if (trimmedBase64.length > 6_000_000) {
      throw new AiServiceError(
        "Recorded audio clip exceeds maximum allowed size.",
        "INVALID_REQUEST",
        400
      );
    }

    const normalizedMimeType = normalizeAudioMimeType(options.mimeType);
    const hintNote = options.hintKeywords?.trim()
      ? ` Relevant technical context: ${options.hintKeywords.trim().slice(0, 160)}.`
      : "";
    const promptText = `Transcribe the spoken candidate response in this audio accurately into clean plain English text. Preserve Java, Spring Boot, SQL, and software engineering terms accurately. Return ONLY the verbatim spoken transcript without markdown, timestamps, or extra commentary.${hintNote}`;

    return this.executeGenerateWithRetry({
      contents: [
        {
          inlineData: {
            data: trimmedBase64,
            mimeType: normalizedMimeType,
          },
        },
        { text: promptText },
      ],
      config: {
        temperature: 0.1,
        maxOutputTokens: 2048,
      },
      timeoutMs: options.timeoutMs ?? 35_000,
      safetyMessage: "The audio transcription request was blocked by content safety filters.",
      trimText: true,
    });
  }

  private async executeGenerateWithRetry(params: {
    contents: Parameters<GoogleGenAI["models"]["generateContent"]>[0]["contents"];
    config: Omit<NonNullable<Parameters<GoogleGenAI["models"]["generateContent"]>[0]["config"]>, "abortSignal">;
    timeoutMs: number;
    safetyMessage: string;
    trimText: boolean;
  }): Promise<AiGenerateResult> {
    const client = this.getClient();
    const primaryModel = this.getModel();
    const candidateModels = getGeminiFallbackModels(primaryModel);
    const { timeoutMs, contents, config, safetyMessage, trimText } = params;
    const startTime = Date.now();

    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("AI_REQUEST_TIMEOUT"));
      }, timeoutMs);
    });
    // Attach noop catch handler to prevent unhandled rejection if response arrives before timeout
    timeoutPromise.catch(() => { });

    const sleepWithAbort = (ms: number): Promise<void> => {
      return new Promise<void>((resolve, reject) => {
        if (controller.signal.aborted) {
          return reject(new Error("AI_REQUEST_TIMEOUT"));
        }
        let activeTimer: NodeJS.Timeout | null = null;
        const onAbort = () => {
          controller.signal.removeEventListener("abort", onAbort);
          if (activeTimer) clearTimeout(activeTimer);
          activeTimer = null;
          reject(new Error("AI_REQUEST_TIMEOUT"));
        };
        activeTimer = setTimeout(() => {
          controller.signal.removeEventListener("abort", onAbort);
          activeTimer = null;
          resolve();
        }, ms);
        controller.signal.addEventListener("abort", onAbort, { once: true });
      });
    };

    try {
      let response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>> | undefined;
      let usedModel = primaryModel;
      let lastError: unknown;

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        usedModel = model;

        try {
          const responsePromise = client.models.generateContent({
            model,
            contents,
            config: {
              ...config,
              abortSignal: controller.signal,
            },
          });
          // Attach noop catch to prevent unhandled rejection if timeoutPromise wins the race
          responsePromise.catch(() => { });
          response = await Promise.race([responsePromise, timeoutPromise]);
          break;
        } catch (callErr: unknown) {
          lastError = callErr;
          if (
            controller.signal.aborted ||
            (callErr instanceof Error &&
              (callErr.message === "AI_REQUEST_TIMEOUT" || callErr.name === "AbortError"))
          ) {
            throw callErr;
          }

          const rawErrLower = extractRawErrorText(callErr).toLowerCase();
          const hasNextModel = i < candidateModels.length - 1;
          const remainingTimeout = timeoutMs - (Date.now() - startTime);

          if (!hasNextModel || remainingTimeout <= 0) {
            throw callErr;
          }

          if (isModelUnavailableError(rawErrLower)) {
            if (process.env.NODE_ENV !== "test") {
              console.warn(`[GeminiService] Model ${model} unavailable; failing over to ${candidateModels[i + 1]}.`);
            }
            continue;
          }

          if (isTransientRetryableError(rawErrLower)) {
            await sleepWithAbort(1000);
            if (controller.signal.aborted) {
              throw new Error("AI_REQUEST_TIMEOUT");
            }
            if (process.env.NODE_ENV !== "test") {
              console.warn(`[GeminiService] Model ${model} hit transient error; retrying with ${candidateModels[i + 1]}.`);
            }
            continue;
          }

          throw callErr;
        }
      }

      if (!response) {
        throw lastError ?? new Error("Failed to receive response from AI provider.");
      }

      const candidate = response.candidates?.[0];
      const finishReason = candidate?.finishReason;

      if (finishReason === "SAFETY") {
        throw new AiServiceError(safetyMessage, "CONTENT_FILTERED", 400);
      }

      const rawText = response.text ?? "";
      const text = trimText ? rawText.trim() : rawText;

      const usage = response.usageMetadata
        ? {
            promptTokens: response.usageMetadata.promptTokenCount ?? 0,
            completionTokens: response.usageMetadata.candidatesTokenCount ?? 0,
            totalTokens: response.usageMetadata.totalTokenCount ?? 0,
          }
        : undefined;

      return {
        text,
        model: usedModel,
        finishReason,
        usage,
      };
    } catch (err: unknown) {
      throw normalizeAiError(err, this.apiKey ?? getAiConfig().apiKey);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export const geminiService = new GeminiService();
