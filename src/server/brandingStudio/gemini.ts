/**
 * Shared Gemini client for the Branding Studio.
 *
 * The API key is read only here, on the server, via env(). It is never returned
 * to a route, logged, or embedded in a prompt. All generation is real: the
 * injected `generate` dependency exists only so tests can use SDK-shaped
 * responses without network access or a key.
 */

import { GoogleGenAI } from "@google/genai";
import { env } from "@/server/env";
import { BrandingError, type BrandingErrorKind } from "./errors";
import {
  listGeminiKeys,
  markGeminiAuthFailure,
  markGeminiRateLimit,
  markGeminiSuccess,
  selectGeminiKey,
} from "./geminiRotation";

const DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_IMAGE_MODEL = "gemini-2.5-flash-image";
/** Large Brand Bible schemas need a generous single-call budget. */
const DEFAULT_TEXT_TIMEOUT_MS = 90_000;
/** Quota and transient 503/timeout failover both walk all 15 keys. */
const TEXT_TRANSIENT_KEY_ATTEMPTS = 15;
const TRANSIENT_BACKOFF_MIN_MS = 250;
const TRANSIENT_BACKOFF_MAX_MS = 500;
const INVALID_KEY_PATTERN =
  /invalid api key|api key not valid|api key is invalid|api key expired|api_key_invalid|invalid_api_key|permission_denied|permission denied|unauthenticated/i;

export type GeminiErrorKind = BrandingErrorKind;

export class GeminiBrandingError extends BrandingError {
  constructor(kind: GeminiErrorKind, message: string, status?: number) {
    super(kind, message, status);
    this.name = "GeminiBrandingError";
  }
}

export function textModel(): string {
  return env("GEMINI_TEXT_MODEL") ?? env("GEMINI_MODEL") ?? DEFAULT_TEXT_MODEL;
}

/**
 * Optional second text model, used only after the primary exhausts a full round
 * of transient retries. Unset, blank, or equal to the primary disables it.
 */
export function fallbackTextModel(): string | undefined {
  const fallback = env("GEMINI_FALLBACK_TEXT_MODEL") ?? DEFAULT_TEXT_MODEL;
  if (!fallback || fallback === textModel()) return undefined;
  return fallback;
}

export function imageModel(): string {
  return env("GEMINI_IMAGE_MODEL") ?? DEFAULT_IMAGE_MODEL;
}

export function configured(): boolean {
  return listGeminiKeys().length > 0;
}

/** Map an SDK/fetch failure to an honest, key-free error. */
const IMAGE_SAFETY_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "IMAGE_SAFETY",
  "BLOCKLIST",
  "SPII",
  "RECITATION",
]);

const IMAGE_SAFETY_PATTERN =
  /safety|blocked|prohibited_content|prohibited content|image_safety|content policy|policy violation|likeness|real person|public figure|celebrity|recitation|spii/i;

/**
 * Image editing has one extra failure mode that text does not: the provider
 * may accept the prompt but refuse the reference under its likeness or content
 * policy. Surface that explicitly so callers can choose a vision-guided
 * reconstruction instead of treating it as a quota/outage failure.
 */
function mapGeminiImageError(error: unknown): GeminiBrandingError {
  if (error instanceof GeminiBrandingError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (IMAGE_SAFETY_PATTERN.test(message)) {
    return new GeminiBrandingError(
      "unsupported-reference",
      "Gemini declined the image under its safety policy. No image was generated.",
      422,
    );
  }
  return mapGeminiError(error);
}

export function mapGeminiError(error: unknown): GeminiBrandingError {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  const status =
    error && typeof error === "object" && "status" in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  const transientStatus =
    status === 429 || status === 500 || status === 502 || status === 503 || status === 504 ||
    lower.includes("503") || lower.includes("504") || lower.includes("unavailable") ||
    lower.includes("overloaded") || lower.includes("high demand");

  if (lower.includes("429") || lower.includes("quota") || lower.includes("resource_exhausted") || lower.includes("rate limit") || status === 429) {
    return new GeminiBrandingError("quota", "Gemini quota or rate limit reached. Check your API plan and retry later.", 429);
  }
  // A temporary provider outage must be retried with backoff as a transient
  // failure — never mis-reported downstream as an "invalid payload" a critic
  // could repair, and never fabricated.
  if (transientStatus) {
    return new GeminiBrandingError("timeout", "Gemini is temporarily unavailable. No result was generated.", status || 503);
  }
  if (
    status === 401 || status === 403 || INVALID_KEY_PATTERN.test(lower) ||
    lower.includes("api key rejected")
  ) {
    return new GeminiBrandingError("auth", "Gemini rejected GEMINI_API_KEY. Confirm it is set correctly in .env.", status);
  }
  if (
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) ||
    lower.includes("timeout") || lower.includes("timed out")
  ) {
    return new GeminiBrandingError("timeout", "Gemini request timed out. No result was generated.", 504);
  }
  if (!configured()) {
    return new GeminiBrandingError("unconfigured", "GEMINI_API_KEY is not configured. Add it to .env to enable generation.", 503);
  }
  return new GeminiBrandingError("error", "Gemini generation failed. No placeholder result was created.", 502);
}

export type GenerateArgs = {
  model: string;
  contents: unknown;
  config: Record<string, unknown>;
  /** Agent/stage label (e.g. identity-system) for timeout diagnostics. */
  label?: string;
};

export type GeminiDeps = {
  generate?: (args: GenerateArgs) => Promise<unknown>;
  signal?: AbortSignal;
  /**
   * Text/vision calls reuse the oldest cooling key when all 15 are cooling so
   * conversation never dies. Image calls pass false: exhausted keys trigger the
   * Cloudflare fallback instead of a degraded generation.
   */
  forceKey?: boolean;
  /** Overrides the generous per-call text timeout (mostly for tests). */
  timeoutMs?: number;
  /** Internal marker: the fallback model has already been tried once. */
  retryModel?: string;
};

/** Redacted upstream snippet so RPM / RPD / limit:0 are distinguishable. */
function rawReason(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .slice(0, 160);
}

function signalWithTimeout(external?: AbortSignal, timeoutMs = DEFAULT_TEXT_TIMEOUT_MS): AbortSignal {
  const timeout = AbortSignal.timeout(Math.max(1, timeoutMs));
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

/** 503 / unavailable / overloaded / timeout — all mean "try the next key". */
function isTimeoutLike(error: unknown): boolean {
  const lower = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    mapGeminiError(error).kind === "timeout" ||
    errorStatus(error) === 503 ||
    errorStatus(error) === 504 ||
    /503|unavailable|overloaded|high demand|timeout|timed out/i.test(lower)
  );
}

function errorCode(error: unknown): string | number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const row = error as { code?: unknown };
  if (typeof row.code === "number" || typeof row.code === "string") return row.code;
  return undefined;
}

function textTimeoutError(error: unknown): GeminiBrandingError {
  const mapped = mapGeminiError(error);
  return mapped.kind === "timeout"
    ? mapped
    : new GeminiBrandingError("timeout", "Gemini request timed out. No result was generated.", 504);
}

async function invoke(args: GenerateArgs, deps: GeminiDeps): Promise<unknown> {
  if (deps.generate) return deps.generate(args);
  const keys = listGeminiKeys();
  const selection = await selectGeminiKey(deps.forceKey !== false);
  if (!selection) {
    throw keys.length === 0
      ? new GeminiBrandingError(
          "unconfigured",
          "GEMINI_API_KEY is not configured. Add it to .env to enable generation.",
          503,
        )
      : new GeminiBrandingError(
          "quota",
          "Every configured Gemini key is cooling down or exhausted. No request was sent.",
          429,
        );
  }
  const ai = new GoogleGenAI({ apiKey: selection.key });
  try {
    const result = await ai.models.generateContent(args as Parameters<typeof ai.models.generateContent>[0]);
    await markGeminiSuccess(selection.label);
    return result;
  } catch (error) {
    const status = errorStatus(error);
    const lower = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    // Only an explicit daily limit is permanent. Generic 429s (including the
    // ambiguous "quota exceeded for metric" text) get a short cooldown so a
    // busy minute can never masquerade as an exhausted key.
    const daily = /daily quota|per day/i.test(lower);
    const invalidKey = status === 401 || status === 403 || (status === 400 && INVALID_KEY_PATTERN.test(lower));
    if (status === 429 || status === 503 || /quota|rate limit|unavailable|overloaded|high demand/i.test(lower)) {
      await markGeminiRateLimit(selection.label, daily);
    } else if (isTimeoutLike(error)) {
      // A hung key must not be chosen again by the next text attempt.
      await markGeminiRateLimit(selection.label, false);
    } else if (invalidKey) {
      await markGeminiAuthFailure(selection.label);
    }
    throw error;
  }
}

function errorStatus(error: unknown): number {
  if (error && typeof error === "object" && "status" in error) {
    const value = Number((error as { status?: unknown }).status);
    return Number.isFinite(value) ? value : 0;
  }
  return 0;
}

function isTransientGeminiError(error: unknown): boolean {
  const mapped = mapGeminiError(error);
  const status = errorStatus(error);
  return (
    mapped.kind === "quota" || mapped.kind === "timeout" ||
    status === 429 || status === 503 || status === 504 ||
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

/** Auth failures also advance the key cursor; only a bad request is fatal. */
function shouldFailoverKey(error: unknown): boolean {
  return isTransientGeminiError(error) || mapGeminiError(error).kind === "auth";
}

/**
 * Walk healthy keys until one succeeds. A 429/503/timeout/invalid-key marks the
 * key inside invoke(), so the next attempt selects the next healthy key.
 *
 * Quota/429 is a plannable condition: text/JSON calls walk ALL configured keys.
 * 503/unavailable/timeout is an outage: text/JSON calls stop after six distinct
 * keys with a 250-500ms pause, then surface a key-free timeout error. Image
 * calls keep walking the full rotation before their Cloudflare fallback.
 */
async function invokeWithKeys(
  args: GenerateArgs,
  deps: GeminiDeps,
  options: { transientLimit?: number } = {},
): Promise<unknown> {
  const keyCount = Math.max(1, listGeminiKeys().length);
  const transientLimit = Math.max(1, Math.min(keyCount, options.transientLimit ?? keyCount));
  const hardLimit = Math.max(4, keyCount);
  let attempt = 0;
  let quotaAttempts = 0;
  let transientAttempts = 0;

  for (;;) {
    try {
      return await invoke(args, deps);
    } catch (error) {
      const timedOut = isTimeoutLike(error);
      const mapped = mapGeminiError(error);
      const quota = !timedOut && mapped.kind === "quota";
      if (!shouldFailoverKey(error)) throw error;

      if (timedOut) transientAttempts += 1;
      else if (quota) quotaAttempts += 1;
      else transientAttempts += 1;

      if (timedOut && transientAttempts >= transientLimit) {
        // Never leave a timeout silent: log the exact upstream failure before
        // it is collapsed into the key-free client-facing timeout message.
        console.error("[gemini.text.timeout]", {
          stage: "gemini.text",
          label: args.label ?? args.model,
          model: args.model,
          status: errorStatus(error) || undefined,
          code: errorCode(error),
          raw: rawReason(error),
          attempts: transientAttempts,
        });
        throw textTimeoutError(error);
      }
      if (quota && quotaAttempts >= keyCount) throw error;
      if (!timedOut && !quota && attempt >= hardLimit) throw error;

      attempt += 1;
      console.warn("gemini.key.failover", {
        model: args.model,
        attempt,
        status: errorStatus(error) || mapped.status || undefined,
        kind: mapped.kind,
        reason: mapped.message,
        raw: rawReason(error),
        timedOut,
      });
      const pause = timedOut
        ? Math.min(TRANSIENT_BACKOFF_MAX_MS, TRANSIENT_BACKOFF_MIN_MS + transientAttempts * 50)
        : Math.min(400, 80 + quotaAttempts * 25);
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/** Text falls back to a second model after every key has been tried. */
async function invokeWithRetry(
  args: GenerateArgs,
  deps: GeminiDeps,
): Promise<{ response: unknown; model: string }> {
  if (deps.generate) return { response: await invoke(args, deps), model: args.model };
  const textCall = args.model === textModel() || args.model === fallbackTextModel();
  // Quota always walks every key; only transient outages are capped here.
  const keyOptions = textCall ? { transientLimit: TEXT_TRANSIENT_KEY_ATTEMPTS } : {};
  try {
    return { response: await invokeWithKeys(args, deps, keyOptions), model: args.model };
  } catch (error) {
    const fallback = args.model === textModel() ? fallbackTextModel() : undefined;
    // Exactly one cross-model retry, including after all 15 keys hit 429/quota.
    if (!fallback || deps.retryModel === fallback || !isTransientGeminiError(error)) throw error;
    console.warn("gemini.text.fallback", {
      model: fallback,
      from: args.model,
      kind: mapGeminiError(error).kind,
      status: errorStatus(error) || undefined,
      raw: rawReason(error),
    });
    return {
      response: await invokeWithKeys(
        { ...args, model: fallback },
        { ...deps, retryModel: fallback },
        keyOptions,
      ),
      model: fallback,
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function responseText(response: unknown): string {
  const root = asRecord(response);
  if (typeof root?.text === "string" && root.text.trim()) return root.text;
  const candidates = asArray(root?.candidates);
  const first = asRecord(candidates[0]);
  const content = asRecord(first?.content);
  return asArray(content?.parts)
    .map((part) => {
      const row = asRecord(part);
      return typeof row?.text === "string" ? row.text : "";
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

/**
 * Pull one complete JSON value out of a model response. The previous greedy
 * regex broke when a JSON string itself contained `}` (common in copy), so we
 * scan with a depth counter that respects quoted strings and escapes.
 */
function extractJson(text: string): string | null {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  try {
    JSON.parse(cleaned);
    return cleaned;
  } catch {
    // continue with the scanner
  }

  const start = cleaned.search(/[[{]/);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < cleaned.length; index += 1) {
    const char = cleaned[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) {
        const candidate = cleaned.slice(start, index + 1);
        try {
          JSON.parse(candidate);
          return candidate;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export type GenerateJsonArgs = {
  /** Agent/stage label used in timeout diagnostics. */
  label?: string;
  contents: string;
  systemInstruction?: string;
  /** JSON schema for Gemini structured output. */
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  /** Enable Gemini Google Search grounding for live web research. */
  webSearch?: boolean;
  /** Explicit model for capability-routed calls. Defaults to textModel(). */
  model?: string;
  maxOutputTokens?: number;
};

export async function generateJson<T>(
  args: GenerateJsonArgs,
  deps: GeminiDeps = {},
): Promise<{ value: T; model: string }> {
  const model = args.model ?? textModel();
  if (!deps.generate && !configured()) throw mapGeminiError(new Error("unconfigured"));

  async function attempt(): Promise<{ value: T; model: string }> {
    try {
      const { response, model: servedModel } = await invokeWithRetry({
          model,
          label: args.label,
          contents: args.contents,
          config: {
            responseMimeType: "application/json",
            temperature: args.temperature ?? 0.4,
            maxOutputTokens: args.maxOutputTokens ?? 4096,
            abortSignal: signalWithTimeout(deps.signal, deps.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS),
            ...(args.systemInstruction ? { systemInstruction: args.systemInstruction } : {}),
            ...(args.responseSchema ? { responseSchema: args.responseSchema } : {}),
            ...(args.webSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        },
        deps,
      );
      if (deps.signal?.aborted) throw mapGeminiError(new DOMException("aborted", "AbortError"));
      const text = responseText(response);
      const json = extractJson(text);
      if (!json) throw new Error("Gemini returned no structured JSON.");
      return { value: JSON.parse(json) as T, model: servedModel };
    } catch (error) {
      if (error instanceof GeminiBrandingError) throw error;
      throw mapGeminiError(error);
    }
  }

  try {
    return await attempt();
  } catch (error) {
    const mapped = mapGeminiError(error);
    // Retry only a generic transient failure (e.g. a malformed one-off JSON
    // response). Auth, quota, timeout and unconfigured are user decisions.
    if (mapped.kind !== "error") throw mapped;
    return attempt();
  }
}

/**
 * Plain-text Gemini call. Used by the Prompt Architect, where a single dense
 * paragraph is the natural output and JSON escaping only adds failure modes.
 */
export async function generateText(
  args: { contents: string; systemInstruction?: string; temperature?: number },
  deps: GeminiDeps = {},
): Promise<{ text: string; model: string }> {
  const model = textModel();
  if (!deps.generate && !configured()) throw mapGeminiError(new Error("unconfigured"));

  try {
    const { response, model: servedModel } = await invokeWithRetry({
        model,
        label: "generateText",
        contents: args.contents,
        config: {
          temperature: args.temperature ?? 0.5,
          maxOutputTokens: 4096,
          abortSignal: signalWithTimeout(deps.signal, deps.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS),
          ...(args.systemInstruction ? { systemInstruction: args.systemInstruction } : {}),
        },
      },
      deps,
    );
    if (deps.signal?.aborted) throw mapGeminiError(new DOMException("aborted", "AbortError"));
    const text = responseText(response);
    if (!text) throw new Error("Gemini returned no text.");
    return { text, model: servedModel };
  } catch (error) {
    if (error instanceof GeminiBrandingError) throw error;
    throw mapGeminiError(error);
  }
}

export type VisionImage = { mime: string; bytes: Uint8Array };

export type GenerateVisionJsonArgs = GenerateJsonArgs & {
  /** Image bytes analysed alongside the text instruction. */
  image: VisionImage;
};

/**
 * Multimodal structured analysis (text instruction + one inline image).
 *
 * Used by the News Revamp Agent to read the visual grammar of an editorial
 * photograph — angle, light, lens, composition, mood — and return an
 * engineered recreation prompt. It shares the text model, timeout, bounded
 * retries and key-free error mapping with every other Gemini call.
 */
export async function generateVisionJson<T>(
  args: GenerateVisionJsonArgs,
  deps: GeminiDeps = {},
): Promise<{ value: T; model: string }> {
  const model = textModel();
  if (!deps.generate && !configured()) throw mapGeminiError(new Error("unconfigured"));

  const contents: unknown = [
    { text: args.contents },
    {
      inlineData: {
        mimeType: args.image.mime,
        data: Buffer.from(args.image.bytes).toString("base64"),
      },
    },
  ];

  async function attempt(): Promise<{ value: T; model: string }> {
    try {
      const { response, model: servedModel } = await invokeWithRetry({
          model,
          label: args.label ?? "generateVisionJson",
          contents,
          config: {
            responseMimeType: "application/json",
            temperature: args.temperature ?? 0.35,
            maxOutputTokens: args.maxOutputTokens ?? 4096,
            abortSignal: signalWithTimeout(deps.signal, deps.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS),
            ...(args.systemInstruction ? { systemInstruction: args.systemInstruction } : {}),
            ...(args.responseSchema ? { responseSchema: args.responseSchema } : {}),
          },
        },
        deps,
      );
      if (deps.signal?.aborted) throw mapGeminiError(new DOMException("aborted", "AbortError"));
      const text = responseText(response);
      const json = extractJson(text);
      if (!json) throw new Error("Gemini returned no structured JSON.");
      return { value: JSON.parse(json) as T, model: servedModel };
    } catch (error) {
      if (error instanceof GeminiBrandingError) throw error;
      throw mapGeminiError(error);
    }
  }

  try {
    return await attempt();
  } catch (error) {
    const mapped = mapGeminiError(error);
    if (mapped.kind !== "error") throw mapped;
    return attempt();
  }
}

export type ImageInput = {
  contents: string;
  /**
   * Multimodal reference part. When this is the locked logo, the engineered
   * prompt must instruct the model to reproduce its exact geometry and
   * wordmark — the bytes are attached alongside the text prompt here.
   */
  reference?: { mime: string; bytes: Uint8Array };
  aspectRatio?: string;
};

export type ImageOutput = {
  bytes: Uint8Array;
  mime: string;
  model: string;
  /** Present when the Cloudflare pool served the image. */
  account?: { index: number; label: string; accountIndex?: number };
  /** Honest provenance for the approved master reference. */
  referenceApplied?: "native" | "composited" | "none";
};

const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

function looksLikeImage(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 16) return false;
  if (mime === "image/png") return bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/webp") {
    return Buffer.from(bytes.slice(0, 4)).toString("ascii") === "RIFF" && Buffer.from(bytes.slice(8, 12)).toString("ascii") === "WEBP";
  }
  return false;
}

export async function generateImageBytes(args: ImageInput, deps: GeminiDeps = {}): Promise<ImageOutput> {
  const model = imageModel();
  if (!deps.generate && !configured()) throw mapGeminiError(new Error("unconfigured"));

  const contents: unknown = args.reference
    ? [
        { text: args.contents },
        { inlineData: { mimeType: args.reference.mime, data: Buffer.from(args.reference.bytes).toString("base64") } },
      ]
    : args.contents;

  const config: Record<string, unknown> = {
    responseModalities: ["IMAGE"],
    abortSignal: signalWithTimeout(deps.signal),
  };
  if (args.aspectRatio) config.imageConfig = { aspectRatio: args.aspectRatio };

  try {
    const { response, model: servedModel } = await invokeWithRetry(
      { model, contents, config },
      { ...deps, forceKey: false },
    );
    if (deps.signal?.aborted) throw mapGeminiError(new DOMException("aborted", "AbortError"));

    const root = asRecord(response);
    const candidates = asArray(root?.candidates);
    const first = asRecord(candidates[0]);
    const blockReason = asRecord(root?.promptFeedback)?.blockReason;
    const finishReason = typeof first?.finishReason === "string" ? first.finishReason.toUpperCase() : "";
    if (
      (typeof blockReason === "string" && blockReason.toUpperCase() !== "BLOCK_REASON_UNSPECIFIED") ||
      IMAGE_SAFETY_FINISH_REASONS.has(finishReason)
    ) {
      throw new GeminiBrandingError(
        "unsupported-reference",
        "Gemini declined the image under its safety policy. No image was generated.",
        422,
      );
    }
    const parts = asArray(asRecord(first?.content)?.parts);
    for (const part of parts) {
      const blob = asRecord(asRecord(part)?.inlineData);
      if (!blob) continue;
      const mime = typeof blob.mimeType === "string" ? blob.mimeType.toLowerCase() : "";
      const data = typeof blob.data === "string" ? blob.data : "";
      if (!ALLOWED_IMAGE_MIME.has(mime) || !data) continue;
      const bytes = new Uint8Array(Buffer.from(data, "base64"));
      if (!looksLikeImage(bytes, mime)) continue;
      return { bytes, mime, model: servedModel };
    }
    throw new Error("Gemini returned no inline image data.");
  } catch (error) {
    if (error instanceof GeminiBrandingError) throw error;
    throw mapGeminiImageError(error);
  }
}
