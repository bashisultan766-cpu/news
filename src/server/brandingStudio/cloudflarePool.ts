/**
 * CloudflareAccountPool — the single hardened Workers AI account service.
 *
 * Responsibilities:
 *  - discover and validate all 15 accounts (CLOUDFLARE_* / CLOUDFLARE_2_* … 15)
 *  - route every image request through the next healthy account
 *  - fail over transparently on 429 / 402 / 401 / 403 / neuron exhaustion /
 *    timeouts / provider failures within the SAME generation request
 *  - persist label-only exhaustion + cooldown state (never ids or tokens)
 *  - report a single explicit error only when all accounts are depleted
 *
 * Batching is owned by imageProvider.generateBrandImageBatch; each item there
 * calls generate() and therefore gets the same per-request failover.
 */

import { listAccounts, type CloudflareAccount } from "./cloudflareAccounts";
import {
  markCooldown,
  markExhausted,
  markSuccess,
  peekNextAccount,
  rotationStatus,
  selectAccount,
  type PoolAccountStatus,
} from "./cloudflareRotation";
import { CloudflareImageError, mapCloudflareError } from "./cloudflareErrors";
import type { BrandingError } from "./errors";
import { dimensionsFor, frameToRatio, supportsDimensions } from "./ratioFrame";
import type { AspectRatio } from "@/lib/brandingStudio/types";

const MAX_PROMPT_CHARS = 8000;
const TIMEOUT_MS = 90_000;
const API_BASE = "https://api.cloudflare.com/client/v4/accounts";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type PoolRequest = {
  fetch?: FetchLike;
  signal?: AbortSignal;
  aspectRatio?: AspectRatio;
};

export type PoolImageOutput = {
  bytes: Uint8Array;
  mime: string;
  model: string;
  aspectRatio?: AspectRatio;
  framed?: boolean;
  /** Log-safe account trace for the UI execution rail. */
  account: { index: number; label: string; accountIndex: number };
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Map a Workers AI JSON error payload, including HTTP-200 `success:false`. */
function payloadFailure(payload: unknown): BrandingError | null {
  const root = asRecord(payload);
  if (!root || root.success !== false) return null;
  const errors = Array.isArray(root.errors) ? root.errors : [];
  const first = asRecord(errors[0]);
  const code = typeof first?.code === "number" ? first.code : undefined;
  const message =
    typeof first?.message === "string" && first.message.trim()
      ? first.message
      : "Cloudflare Workers AI reported a failed generation.";
  return mapCloudflareError(new Error(message), undefined, code);
}

function decodeBase64(value: string): Uint8Array | null {
  const cleaned = value.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").replace(/\s+/g, "");
  if (!cleaned) return null;
  const bytes = new Uint8Array(Buffer.from(cleaned, "base64"));
  return bytes.length > 0 ? bytes : null;
}

function extractJsonImage(payload: unknown): string | null {
  const root = asRecord(payload);
  if (!root) return null;
  const failure = payloadFailure(payload);
  if (failure) throw failure;
  const result = asRecord(root.result);
  if (result) {
    for (const key of ["image", "base64", "image_base64"]) {
      const value = result[key];
      if (typeof value === "string" && value.trim()) return value;
    }
  }
  for (const key of ["image", "base64"]) {
    const value = root[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return null;
}

function detectMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    Buffer.from(bytes.slice(0, 4)).toString("ascii") === "RIFF" &&
    Buffer.from(bytes.slice(8, 12)).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function looksLikeJson(bytes: Uint8Array): boolean {
  for (let index = 0; index < Math.min(bytes.length, 16); index += 1) {
    const byte = bytes[index];
    if (byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09) continue;
    return byte === 0x7b || byte === 0x5b;
  }
  return false;
}

function signalWithTimeout(external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

function toBytes(payload: unknown): Uint8Array {
  const base64 = extractJsonImage(payload);
  const decoded = base64 ? decodeBase64(base64) : null;
  if (!decoded) {
    throw new CloudflareImageError(
      "error",
      "Cloudflare returned no image data. No placeholder was created.",
      502,
    );
  }
  return decoded;
}

type CallResult =
  | { ok: true; output: PoolImageOutput }
  | { ok: false; failure: BrandingError };

export class CloudflareAccountPool {
  /** Ordered, validated accounts currently configured. */
  accounts(): CloudflareAccount[] {
    return listAccounts();
  }

  /**
   * One HTTP attempt against one specific account. Never leaks the token, id
   * or raw provider body and never throws.
   */
  private async callAccount(
    account: CloudflareAccount,
    index: number,
    prompt: string,
    fetchImpl: FetchLike,
    signal?: AbortSignal,
    aspectRatio?: AspectRatio,
  ): Promise<CallResult> {
    const url = `${API_BASE}/${account.accountId}/ai/run/${account.model}`;
    const dimensions = dimensionsFor(aspectRatio);
    const body: Record<string, unknown> = { prompt, steps: account.steps };
    if (dimensions && supportsDimensions(account.model)) {
      body.width = dimensions.width;
      body.height = dimensions.height;
    }
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${account.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: signalWithTimeout(signal),
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => "");
        let code: number | undefined;
        try {
          const parsed: unknown = JSON.parse(errorBody);
          const row = asRecord(parsed);
          const first = Array.isArray(row?.errors) ? asRecord(row.errors[0]) : undefined;
          if (typeof first?.code === "number") code = first.code;
        } catch {
          /* status still classifies the failure */
        }
        return {
          ok: false,
          failure: mapCloudflareError(new Error(`cloudflare status ${response.status}`), response.status, code),
        };
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      let bytes: Uint8Array;

      if (contentType.includes("json")) {
        const payload: unknown = await response.json().catch(() => null);
        bytes = toBytes(payload);
      } else {
        const buffer = new Uint8Array(await response.arrayBuffer());
        if (buffer.length === 0) {
          return {
            ok: false,
            failure: new CloudflareImageError(
              "error",
              "Cloudflare returned an empty response. No image was generated.",
              502,
            ),
          };
        }
        if (!contentType.startsWith("image/") && looksLikeJson(buffer)) {
          let payload: unknown = null;
          try {
            payload = JSON.parse(Buffer.from(buffer).toString("utf8"));
          } catch {
            payload = null;
          }
          bytes = toBytes(payload);
        } else {
          bytes = buffer;
        }
      }

      const mime = detectMime(bytes);
      if (!mime) {
        return {
          ok: false,
          failure: new CloudflareImageError(
            "error",
            "Cloudflare returned data that is not a supported image. No placeholder was created.",
            502,
          ),
        };
      }

      const framed = aspectRatio
        ? frameToRatio(bytes, mime, aspectRatio)
        : { bytes, mime, framed: false };
      return {
        ok: true,
        output: {
          bytes: framed.bytes,
          mime: framed.mime,
          model: account.model,
          ...(aspectRatio ? { aspectRatio, framed: framed.framed } : {}),
          account: { index, label: account.label, accountIndex: index + 1 },
        },
      };
    } catch (error) {
      return {
        ok: false,
        failure: error instanceof CloudflareImageError ? error : mapCloudflareError(error),
      };
    }
  }

  /**
   * Generate one image with full per-request failover across every healthy
   * account. Exhausted accounts are persisted for the rest of the UTC day;
   * transient failures cool down briefly.
   */
  async generate(input: { prompt: string }, deps: PoolRequest = {}): Promise<PoolImageOutput> {
    const prompt = input.prompt.replace(/\s+/g, " ").trim().slice(0, MAX_PROMPT_CHARS);
    if (!prompt) throw new CloudflareImageError("error", "An image prompt is required.", 400);

    const accounts = this.accounts();
    if (accounts.length === 0) {
      throw new CloudflareImageError(
        "unconfigured",
        "Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (or CLOUDFLARE_2_*, …) in .env.",
        503,
      );
    }

    const fetchImpl = deps.fetch ?? fetch;
    let lastFailure: BrandingError | null = null;
    if (deps.signal?.aborted) {
      throw new CloudflareImageError(
        "timeout",
        "The image request was cancelled before any Cloudflare account was tried.",
        504,
      );
    }

    for (let attempt = 0; attempt < accounts.length; attempt += 1) {
      // Caller cancellation (revamp budget, closed tab) must never be charged
      // to an account: stop before selecting and poisoning the rotation.
      if (deps.signal?.aborted) break;
      const selected = await selectAccount();
      if (!selected) break;
      const result = await this.callAccount(selected.account, selected.index, prompt, fetchImpl, deps.signal, deps.aspectRatio);

      if (result.ok) {
        await markSuccess(selected.account.label);
        return result.output;
      }

      lastFailure = result.failure;
      if (deps.signal?.aborted) break;
      const accountIndex = selected.index + 1;
      if (result.failure.kind === "quota" || result.failure.kind === "auth") {
        await markExhausted(selected.account.label, result.failure.kind);
      } else if (result.failure.kind === "timeout") {
        await markCooldown(selected.account.label, 10_000);
      } else {
        await markCooldown(selected.account.label, 5_000);
      }
      const next = await peekNextAccount();
      // Structured, key-free failover trace. `kind: 'quota'` marks quota/
      // neuron exhaustion (HTTP 429 / 402 / Cloudflare 4006); never ids/tokens.
      console.warn("cloudflare.key.failover", {
        accountIndex,
        status: result.failure.status ?? null,
        kind: result.failure.kind,
        nextAccountIndex: next ? next.index + 1 : null,
      });
    }

    const detail = lastFailure?.message ?? "Every configured account is currently exhausted or cooling down.";
    if (!lastFailure && deps.signal?.aborted) {
      throw new CloudflareImageError(
        "timeout",
        "The image request was cancelled before any Cloudflare account could run.",
        504,
      );
    }
    if (lastFailure?.kind === "auth") {
      throw new CloudflareImageError(
        "auth",
        `All ${accounts.length} configured Cloudflare account(s) are unavailable or were rejected (401/403). Check the tokens/quota in .env. No placeholder image was created.`,
        401,
      );
    }
    if (lastFailure?.kind === "timeout") {
      throw new CloudflareImageError(
        "timeout",
        `All ${accounts.length} configured Cloudflare account(s) timed out. No image was generated.`,
        504,
      );
    }
    if (lastFailure?.kind === "error") {
      throw new CloudflareImageError(
        "error",
        `All ${accounts.length} configured Cloudflare account(s) failed. ${detail}`,
        502,
      );
    }
    throw new CloudflareImageError(
      "quota",
      `All ${accounts.length} configured Cloudflare account(s) hit a quota or are unavailable. ${detail} No placeholder image was created.`,
      429,
    );
  }

  /** UI/status summary — counts and labels only. */
  async status(): Promise<PoolAccountStatus> {
    const accounts = this.accounts();
    const rotation = await rotationStatus();
    const active = accounts[rotation.activeIndex];
    return {
      ...rotation,
      total: accounts.length,
      activeLabel: active?.label ?? null,
    };
  }
}

/** Shared process-wide pool. Stateless besides the persisted rotation store. */
export const cloudflarePool = new CloudflareAccountPool();
