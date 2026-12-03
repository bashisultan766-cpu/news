/**
 * Unified image engine for the entire application.
 *
 * Every logo, mockup, social kit and news visual calls generateBrandImage or
 * generateBrandImageBatch here. Gemini native image generation is the ONLY
 * primary engine: each request exhausts all 15 healthy keys in the rotation
 * pool before anything else is tried. IMAGE_PROVIDER is fixed to `gemini`; the
 * 15-account Cloudflare Workers AI pool is an automatic SECONDARY fallback used
 * only when every Gemini key has failed, is exhausted or is cooling down.
 *
 * There are no other image adapters. Asset stores remain caller-owned so
 * Branding and News Revamp keep separate namespaces.
 */

import { createRequire } from "node:module";
import type { AspectRatio } from "@/lib/brandingStudio/types";
import { ALL_IMAGE_QUOTA_EXHAUSTED_MESSAGE, BrandingError } from "./errors";
import { validateBase64Image } from "@/server/imageValidation";
import {
  configured as geminiConfigured,
  generateImageBytes,
  imageModel as geminiImageModel,
  type GeminiDeps,
  type ImageOutput,
} from "./gemini";
import {
  cloudflareModel,
  cloudflareSteps,
  listAccounts as listCloudflareAccounts,
} from "./cloudflareAccounts";
import { cloudflarePool, type FetchLike } from "./cloudflarePool";
import { mapBoundedSettled } from "./parallel";

export type ImageProviderId = "gemini" | "cloudflare";

const DEFAULT_CONCURRENCY = 3;

/**
 * Enforced contract: Gemini is always the primary provider. `IMAGE_PROVIDER`
 * is documented as `gemini` and cannot promote Cloudflare to a peer/primary
 * path — Cloudflare is reached only through the automatic fallback below.
 */
export function imageProvider(): ImageProviderId {
  return "gemini";
}

export function activeImageModel(): string {
  return geminiImageModel();
}

/** True when Gemini can render, or when the secondary Cloudflare pool can. */
export function imageProviderConfigured(): boolean {
  return geminiConfigured() || cloudflareAvailable();
}

export type BrandImageDeps = {
  signal?: AbortSignal;
  fetch?: FetchLike;
  /** SDK-shaped injection for tests; bypasses both live pools. */
  generate?: GeminiDeps["generate"];
  /** Test/diagnostic override only. Never set from `IMAGE_PROVIDER`. */
  provider?: ImageProviderId;
  /** Wall-clock cap for the Gemini attempt (the primary provider). */
  timeoutMs?: number;
  /**
   * Wall-clock cap for the Cloudflare fallback attempt. A fresh timer starts
   * only after Gemini has failed, so a slow Gemini quota walk can never leave
   * the fallback holding an already-aborted signal. Defaults to `timeoutMs`.
   */
  fallbackTimeoutMs?: number;
  /**
   * When false, a Gemini failure is surfaced immediately. Reference-editing
   * callers use this because the Cloudflare pool is text-to-image only and a
   * dropped reference would not be a faithful edit.
   */
  allowFallback?: boolean;
};

export type BrandImageInput = {
  prompt: string;
  /**
   * Real image bytes for multimodal reference. `role: "logo"` means the exact
   * locked mark and wordmark must be reproduced on the rendered surface.
   * Gemini receives the bytes; the Cloudflare text-to-image fallback does not.
   */
  referenceImage?: { base64: string; mimeType: string; role?: "logo" | "style" };
  aspectRatio?: AspectRatio;
};

function signalWithTimeout(signal: AbortSignal | undefined, timeoutMs: number | undefined): AbortSignal | undefined {
  if (!timeoutMs || timeoutMs <= 0) return signal;
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function decodeReference(
  referenceImage: BrandImageInput["referenceImage"],
): { mime: string; bytes: Uint8Array } | undefined {
  if (!referenceImage) return undefined;
  try {
    const image = validateBase64Image(referenceImage.base64, referenceImage.mimeType, {
      maxBytes: 8_000_000,
      maxWidth: 8192,
      maxHeight: 8192,
      allowAnimated: false,
    });
    return { mime: image.mime, bytes: image.bytes };
  } catch {
    // Never send unvalidated bytes to a provider; the caller gets an honest
    // text-only request instead.
    return undefined;
  }
}

function cloudflareAvailable(): boolean {
  return listCloudflareAccounts().length > 0;
}

/* ── Deterministic reference compositing ────────────────────────────────── */

type SharpInstance = {
  metadata(): Promise<{ width?: number; height?: number }>;
  rotate(): SharpInstance;
  resize(options: { width: number; withoutEnlargement: boolean }): SharpInstance;
  png(options?: { compressionLevel?: number }): SharpInstance;
  jpeg(options?: { quality?: number }): SharpInstance;
  webp(options?: { quality?: number }): SharpInstance;
  composite(images: { input: Uint8Array; top: number; left: number }[]): SharpInstance;
  toBuffer(): Promise<Uint8Array>;
};
type SharpFn = (input: Uint8Array) => SharpInstance;
const localRequire = createRequire(import.meta.url);

/** Optional local sharp loader — never throws to the caller. */
export function sharpAvailable(): boolean {
  try {
    const loaded = localRequire("sharp") as { default?: unknown };
    return typeof (loaded?.default ?? loaded) === "function";
  } catch {
    return false;
  }
}

function sharpFn(): SharpFn | null {
  try {
    const loaded = localRequire("sharp") as SharpFn & { default?: SharpFn };
    const fn = loaded?.default ?? loaded;
    return typeof fn === "function" ? fn : null;
  } catch {
    return null;
  }
}

/**
 * Composite the real approved master logo onto a text-only Cloudflare render.
 * Placement is deterministic (a 16% short-edge mark in the top-left safe area)
 * and the provenance is returned so a failed composite is reported as `none`,
 * never as a native reference.
 */
export async function compositeReference(
  output: ImageOutput,
  reference: { mime: string; bytes: Uint8Array },
): Promise<Uint8Array | null> {
  const sharp = sharpFn();
  if (!sharp) return null;
  try {
    const base = sharp(output.bytes).rotate();
    const metadata = await base.metadata();
    if (!metadata.width || !metadata.height) return null;
    const shortEdge = Math.min(metadata.width, metadata.height);
    const targetWidth = Math.max(24, Math.round(shortEdge * 0.16));
    const mark = await sharp(reference.bytes).rotate()
      .resize({ width: targetWidth, withoutEnlargement: true })
      .png().toBuffer();
    const markMeta = await sharp(mark).metadata();
    const markWidth = markMeta.width ?? targetWidth;
    const markHeight = markMeta.height ?? targetWidth;
    const margin = Math.max(8, Math.round(shortEdge * 0.05));
    if (markWidth + margin * 2 > metadata.width || markHeight + margin * 2 > metadata.height) return null;

    let result = base.composite([{ input: mark, top: margin, left: margin }]);
    if (output.mime === "image/jpeg") result = result.jpeg({ quality: 92 });
    else if (output.mime === "image/webp") result = result.webp({ quality: 92 });
    else result = result.png();
    const bytes = await result.toBuffer();
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  } catch {
    return null;
  }
}

/**
 * Fall back only on a provider-level failure, never on an honest content or
 * validation error. `generateImageBytes` surfaces a failed Gemini key as
 * quota/auth/timeout/unconfigured after all 15 keys have been tried; a raw
 * 503/unavailable also counts so an outage cannot be misread as a bad prompt.
 */
function shouldFallBack(error: unknown): boolean {
  if (!(error instanceof BrandingError)) return false;
  return (
    error.kind === "quota" ||
    error.kind === "auth" ||
    error.kind === "unconfigured" ||
    error.kind === "timeout" ||
    error.status === 503 ||
    error.message.toLowerCase().includes("unavailable") ||
    error.message.includes("503")
  );
}

/** Log-safe failure shape: kind/status only, never a credential or raw body. */
function errorMeta(error: unknown): { kind: string; status?: number } {
  if (error instanceof BrandingError) {
    return {
      kind: error.kind,
      ...(error.status !== undefined ? { status: error.status } : {}),
    };
  }
  return { kind: "error" };
}

/**
 * FLUX.2 requires multipart form data, so the pool's JSON body is adapted for
 * that model. The target model is read from the account-specific pool URL, so
 * a per-account `CLOUDFLARE_N_IMAGE_MODEL` override is honoured before any
 * FLUX.2-only formatting is applied.
 *
 * This is a TEXT-to-image fallback: no binary reference part is ever sent.
 * A locked logo is carried by the engineered prompt's explicit description,
 * and an absent/unsupported reference never throws or degrades the request.
 */
function cloudflareFetch(input: BrandImageInput, deps: BrandImageDeps): FetchLike {
  const base = deps.fetch ?? fetch;
  return async (url, init) => {
    // Model ids contain slashes (e.g. @cf/black-forest-labs/flux-2-dev), so
    // take everything after /ai/run/ up to a query/hash, not one path segment.
    const accountModel = decodeURIComponent(
      url.split("/ai/run/")[1]?.split(/[?#]/)[0] ?? cloudflareModel(),
    );
    if (!/flux-2/i.test(accountModel)) return base(url, init);

    const raw = init?.body;
    if (typeof raw !== "string") return base(url, init);

    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base(url, init);
      payload = parsed as Record<string, unknown>;
    } catch {
      return base(url, init);
    }

    const form = new FormData();
    form.append("prompt", typeof payload.prompt === "string" ? payload.prompt : input.prompt);
    form.append("steps", String(payload.steps ?? cloudflareSteps()));
    if (typeof payload.width === "number") form.append("width", String(payload.width));
    if (typeof payload.height === "number") form.append("height", String(payload.height));

    const headers = new Headers(init?.headers);
    headers.delete("content-type");
    return base(url, { ...init, body: form, headers });
  };
}

async function cloudflareGenerate(input: BrandImageInput, deps: BrandImageDeps): Promise<ImageOutput> {
  const output = await cloudflarePool.generate(
    { prompt: input.prompt },
    {
      fetch: cloudflareFetch(input, deps),
      ...(deps.signal ? { signal: deps.signal } : {}),
      ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
    },
  );
  // The Cloudflare fallback is text-to-image. Only a locked logo is ever
  // composited deterministically; a scene/style reference must never be pasted
  // onto the render as if it had been applied natively.
  if (input.referenceImage?.role !== "logo") {
    return { ...output, referenceApplied: "none" };
  }
  const reference = decodeReference(input.referenceImage);
  if (!reference) return { ...output, referenceApplied: "none" };
  const composited = await compositeReference(output, reference);
  return composited
    ? { ...output, bytes: composited, referenceApplied: "composited" }
    : { ...output, referenceApplied: "none" };
}

/**
 * The one image-generation entry point used by Branding and News Revamp.
 * `generateImageBytes` walks all 15 Gemini keys with zero-delay failover; the
 * Cloudflare pool is entered only after that chain fails with a provider-level
 * error. Each provider gets its own wall-clock budget: exhausting the Gemini
 * budget must never hand an aborted signal to the fallback pool. A test-only
 * `provider` override is the sole way to bypass Gemini.
 */
export async function generateBrandImage(
  input: BrandImageInput,
  deps: BrandImageDeps = {},
): Promise<ImageOutput> {
  const provider = deps.provider ?? imageProvider();
  const primaryTimeout = provider === "cloudflare" ? deps.fallbackTimeoutMs ?? deps.timeoutMs : deps.timeoutMs;
  const signal = signalWithTimeout(deps.signal, primaryTimeout);
  const effectiveDeps = signal ? { ...deps, signal } : deps;

  if (provider === "cloudflare") {
    if (!cloudflareAvailable()) {
      throw new BrandingError("unconfigured", "No Cloudflare image accounts are configured.", 503);
    }
    try {
      return await cloudflareGenerate(input, effectiveDeps);
    } catch (error) {
      // Every configured Cloudflare account has been tried and exhausted.
      if (errorMeta(error).kind === "quota") {
        throw new BrandingError("quota", ALL_IMAGE_QUOTA_EXHAUSTED_MESSAGE, 429);
      }
      throw error;
    }
  }

  const reference = decodeReference(input.referenceImage);
  try {
    const output = await generateImageBytes(
      {
        contents: input.prompt,
        ...(reference ? { reference } : {}),
        ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
      },
      {
        ...(deps.generate ? { generate: deps.generate } : {}),
        ...(signal ? { signal } : {}),
      },
    );
    return { ...output, referenceApplied: reference ? "native" : "none" };
  } catch (error) {
    if (deps.allowFallback === false || !shouldFallBack(error) || !cloudflareAvailable()) throw error;
    // A caller cancellation is not a provider failure: retrying Cloudflare
    // would burn accounts on a request nobody is waiting for.
    if (deps.signal?.aborted) throw error;

    const primary = errorMeta(error);
    console.warn("image.provider.fallback", {
      from: "gemini",
      to: "cloudflare",
      model: geminiImageModel(),
      fallbackModel: cloudflareModel(),
      kind: primary.kind,
      ...(primary.status !== undefined ? { status: primary.status } : {}),
    });

    // Fresh deadline for the secondary provider.
    const fallbackSignal = signalWithTimeout(deps.signal, deps.fallbackTimeoutMs ?? deps.timeoutMs);
    const fallbackDeps = fallbackSignal ? { ...deps, signal: fallbackSignal } : deps;
    try {
      return await cloudflareGenerate(input, fallbackDeps);
    } catch (fallbackError) {
      const fallback = errorMeta(fallbackError);
      console.warn("image.provider.fallback.failed", {
        provider: "cloudflare",
        model: cloudflareModel(),
        kind: fallback.kind,
        ...(fallback.status !== undefined ? { status: fallback.status } : {}),
      });
      // Terminal `quota`: all 15 Gemini keys AND all configured Cloudflare
      // accounts have been tried and exhausted. No image is fabricated.
      if (fallback.kind === "quota") {
        throw new BrandingError("quota", ALL_IMAGE_QUOTA_EXHAUSTED_MESSAGE, 429);
      }
      throw fallbackError;
    }
  }
}

/**
 * Bounded batch; every item independently runs the full 15-key Gemini chain
 * and, only on total Gemini failure, the 15-account Cloudflare fallback.
 */
export async function generateBrandImageBatch(
  inputs: readonly BrandImageInput[],
  deps: BrandImageDeps & { concurrency?: number } = {},
): Promise<{
  outputs: (ImageOutput | null)[];
  errors: string[];
  /** Real failure reasons, aligned to the originating input index. */
  failures: { index: number; error: string }[];
}> {
  const settled = await mapBoundedSettled(inputs, deps.concurrency ?? DEFAULT_CONCURRENCY, (input) =>
    generateBrandImage(input, deps),
  );
  const failures = settled.flatMap((item, index) =>
    item.status === "rejected"
      ? [{ index, error: item.reason instanceof Error ? item.reason.message : "Image generation failed." }]
      : [],
  );
  return {
    outputs: settled.map((item) => (item.status === "fulfilled" ? item.value : null)),
    errors: failures.map((item) => item.error),
    failures,
  };
}
