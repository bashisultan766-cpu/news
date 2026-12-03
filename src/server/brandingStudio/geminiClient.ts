/**
 * GeminiClient — the harness' single structured-output gateway.
 *
 * Wraps the low-level SDK adapter with:
 *  - named schemas passed to Gemini's structured output mode
 *  - a deterministic validator/parser per call
 *  - one bounded retry for malformed JSON, never for auth/quota/timeout
 *  - no key, raw provider body or SDK object ever leaving this layer
 */

import { BrandingError, toBrandingError } from "./errors";
import {
  generateJson,
  generateText,
  generateVisionJson,
  textModel,
  type GeminiDeps,
} from "./gemini";
import { breakerKey, isAvailable, recordFailure } from "@/server/textRouter/breaker";
import { classifyFailure, messageOf, statusOf } from "@/server/textRouter/failure";

export type JsonSchema = Record<string, unknown>;

export type StructuredCall<T> = {
  /** Stable name used in errors and traces. */
  name: string;
  /** Optional stage label forwarded to Gemini timeout diagnostics. */
  label?: string;
  system?: string;
  prompt: string;
  schema?: JsonSchema;
  temperature?: number;
  /** Token budget for structured output. Generous by default (no truncation). */
  maxOutputTokens?: number;
  /** Enable live Google Search grounding for this call. */
  webSearch?: boolean;
  /** Capability-routed model override; actual served model is returned in the result. */
  model?: string;
  /** Validator + normaliser. Return null to trigger the single repair retry. */
  parse: (raw: unknown) => T | null;
  /**
   * Optional exact diagnostic for a rejected payload. When present, attempt 2
   * sends this — plus the rejected output — back to the model so it repairs
   * the concrete failure instead of blindly repeating the first attempt.
   */
  diagnose?: (raw: unknown) => string;
};

export type StructuredResult<T> = { value: T; model: string; attempts: number };

export class GeminiClient {
  constructor(private readonly deps: GeminiDeps = {}) {}

  /**
   * Structured JSON with schema + validation. On a validator rejection the
   * second attempt is a *guided repair*: the exact rejected output and its
   * precise diagnostic are sent back so the model fixes the concrete mistake.
   */
  async json<T>(call: StructuredCall<T>): Promise<StructuredResult<T>> {
    const modelKey = breakerKey("gemini", call.model ?? textModel());
    if (!isAvailable(modelKey)) {
      throw new BrandingError(
        "quota",
        "The Gemini text model is cooling down after repeated quota/overload failures. No duplicate key rotation was attempted; retry later.",
        503,
      );
    }
    let lastModel = "none";
    let repairPrompt = call.prompt;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const { value, model } = await generateJson<unknown>(
          {
            label: call.label ?? call.name,
            contents: repairPrompt,
            ...(call.system ? { systemInstruction: call.system } : {}),
            ...(call.schema ? { responseSchema: call.schema } : {}),
            ...(call.webSearch ? { webSearch: true } : {}),
            ...(call.model ? { model: call.model } : {}),
            ...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
            maxOutputTokens: call.maxOutputTokens ?? 4096,
          },
          this.deps,
        );
        lastModel = model;
        const parsed = call.parse(value);
        if (parsed !== null) return { value: parsed, model, attempts: attempt };
        if (attempt === 2) {
          throw new BrandingError(
            "error",
            `Gemini returned an invalid ${call.name} payload. Nothing was fabricated.`,
            502,
          );
        }
        // Build the guided repair instruction for the next attempt.
        const diagnostic = call.diagnose?.(value) ?? "The payload did not satisfy the validator.";
        const rejected = JSON.stringify(value);
        repairPrompt = [
          call.prompt,
          "REPAIR PASS (attempt 2 of 2): your previous JSON was rejected by the validator.",
          `EXACT FAILURE: ${diagnostic}`,
          `REJECTED OUTPUT (correct it, do not restate it): ${rejected.slice(0, 4000)}`,
          "Return the SAME JSON schema again with every invalid field corrected. Keep all real brand facts unchanged.",
        ].join("\n");
      } catch (error) {
        const info = classifyFailure(statusOf(error), messageOf(error));
        if (["QUOTA_EXHAUSTED", "MODEL_OVERLOADED", "AUTHENTICATION", "BILLING_PERMISSION"].includes(info.kind)) {
          recordFailure(modelKey, info.kind, info.retryAfterMs);
        }
        const mapped = toBrandingError(error);
        // Only malformed/generic failures are retried. Auth, quota, timeout and
        // unconfigured states are user decisions and must surface immediately.
        if (mapped.kind !== "error" || attempt === 2) throw mapped;
      }
    }
    throw new BrandingError("error", `Gemini ${call.name} failed. Nothing was fabricated.`, 502);
  }

  /** Structured vision call for a real user-supplied reference image. */
  async visionJson<T>(call: {
    name: string;
    system?: string;
    prompt: string;
    image: { base64: string; mimeType: string };
    parse: (raw: unknown) => T | null;
  }): Promise<StructuredResult<T>> {
    try {
      const { value, model } = await generateVisionJson<unknown>(
        {
          contents: call.prompt,
          ...(call.system ? { systemInstruction: call.system } : {}),
          image: {
            mime: call.image.mimeType,
            bytes: new Uint8Array(Buffer.from(call.image.base64, "base64")),
          },
          responseSchema: {
            type: "OBJECT",
            properties: { styleDirection: { type: "STRING" } },
            required: ["styleDirection"],
          },
        },
        this.deps,
      );
      const parsed = call.parse(value);
      if (parsed === null) {
        throw new BrandingError("error", `Gemini returned no visual direction for ${call.name}.`, 502);
      }
      return { value: parsed, model, attempts: 1 };
    } catch (error) {
      throw toBrandingError(error);
    }
  }

  /** Plain-text call for creative prose or a single engineered prompt. */
  async text(input: {
    name: string;
    system?: string;
    prompt: string;
    temperature?: number;
  }): Promise<{ text: string; model: string }> {
    try {
      const result = await generateText(
        {
          contents: input.prompt,
          ...(input.system ? { systemInstruction: input.system } : {}),
          ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
        },
        this.deps,
      );
      if (!result.text.trim()) {
        throw new BrandingError("error", `Gemini returned no text for ${input.name}.`, 502);
      }
      return result;
    } catch (error) {
      throw toBrandingError(error);
    }
  }
}

/** Process-wide default client (deps injected only by tests). */
export const geminiClient = new GeminiClient();
