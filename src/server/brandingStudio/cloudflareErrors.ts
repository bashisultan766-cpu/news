/**
 * Shared Cloudflare image error mapping.
 *
 * Kept separate from the account pool and the thin public adapter so both can
 * use the same honest, key-free messages without an import cycle.
 */

import { env } from "@/server/env";
import { BrandingError, type BrandingErrorKind } from "./errors";
import { listAccounts } from "./cloudflareAccounts";

export type CloudflareImageErrorKind = BrandingErrorKind;

export class CloudflareImageError extends BrandingError {
  constructor(kind: CloudflareImageErrorKind, message: string, status?: number) {
    super(kind, message, status);
    this.name = "CloudflareImageError";
  }
}

function statusOf(error: unknown): number | undefined {
  if (error && typeof error === "object" && "status" in error) {
    const value = Number((error as { status?: unknown }).status);
    return Number.isFinite(value) ? value : undefined;
  }
  return undefined;
}

/** Map a Cloudflare failure to an honest, key-free error. */
export function mapCloudflareError(error: unknown, status?: number, code?: number): CloudflareImageError {
  if (error instanceof BrandingError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  const resolved = status ?? statusOf(error);

  if (resolved === 401 || resolved === 403 || lower.includes("401") || lower.includes("403") ||
      lower.includes("unauthorized") || lower.includes("forbidden")) {
    return new CloudflareImageError(
      "auth",
      "Cloudflare rejected CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID. Check both values in .env.",
      resolved ?? 401,
    );
  }
  // 402 Payment Required means the account's allocation is exhausted, not a
  // short-lived rate limit. Treating it as a generic failure would park the
  // account on a 5s cooldown and retry a permanently depleted key.
  if (resolved === 429 || resolved === 402 || lower.includes("429") || lower.includes("402") ||
      lower.includes("payment required") || lower.includes("neuron") ||
      lower.includes("quota") || lower.includes("rate limit") || code === 4006) {
    return new CloudflareImageError(
      "quota",
      code === 4006
        ? "Cloudflare Workers AI daily free Neuron allocation (10,000) is used up. Upgrade to the paid plan or retry after your quota resets."
        : "Cloudflare Workers AI quota reached (the free daily Neuron limit may be exhausted). Retry later or check your plan.",
      resolved === 402 ? 402 : 429,
    );
  }
  if (
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) ||
    lower.includes("timeout") || lower.includes("timed out")
  ) {
    return new CloudflareImageError("timeout", "Cloudflare Workers AI timed out. No image was generated.", 504);
  }
  if (listAccounts().length === 0) {
    return new CloudflareImageError(
      "unconfigured",
      "Cloudflare Workers AI is not configured. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in .env.",
      503,
    );
  }
  return new CloudflareImageError(
    "error",
    "Cloudflare Workers AI could not generate this image. No placeholder was created.",
    502,
  );
}

/** Strict, log-safe primary helpers used by status and legacy callers. */
export function cloudflareAccountId(): string | undefined {
  // Match cloudflareAccounts.ts: accept the numbered CLOUDFLARE_1_* primary alias.
  const value = env("CLOUDFLARE_ACCOUNT_ID") || env("CLOUDFLARE_1_ACCOUNT_ID");
  return value && /^[a-f0-9]{32}$/i.test(value) ? value : undefined;
}

export function cloudflareApiToken(): string | undefined {
  return env("CLOUDFLARE_API_TOKEN");
}
