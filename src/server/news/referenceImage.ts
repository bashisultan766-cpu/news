/**
 * Reference-image acquisition for the News Revamp visual pipeline.
 *
 * The original article photograph is the primary visual evidence. It is
 * fetched with an explicit redirect loop (every hop is SSRF-checked), browser
 * compatibility headers for CDN hotlink rules, hard byte/time caps, and a
 * deterministic re-encode to a clean JPEG before it is handed to the image
 * editor. No caller ever receives unvalidated provider bytes.
 */

import { createRequire } from "node:module";
import { sniffImage, validateImageBytes } from "@/server/imageValidation";
import { safeUrl } from "./normalize";

const MAX_SOURCE_BYTES = 12_000_000;
const MAX_REFERENCE_BYTES = 8_000_000;
const MAX_REFERENCE_EDGE = 2048;
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12_000;
const MIN_IMAGE_DIMENSION = 150;

const BROWSER_COMPAT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type EditorialImage = {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
};

type SharpPipeline = {
  metadata(): Promise<{ width?: number; height?: number; pages?: number; format?: string }>;
  rotate(): SharpPipeline;
  resize(options: {
    width: number;
    height: number;
    fit: "inside";
    withoutEnlargement: boolean;
  }): SharpPipeline;
  flatten(options: { background: string }): SharpPipeline;
  jpeg(options: { quality: number; mozjpeg?: boolean }): SharpPipeline;
  toBuffer(): Promise<Uint8Array>;
};

type SharpFactory = (input: Uint8Array, options?: { failOn?: "error" | "none" }) => SharpPipeline;
type SharpModule = SharpFactory & { default?: SharpFactory };

const localRequire = createRequire(import.meta.url);

function sharpFactory(): SharpFactory | null {
  try {
    const loaded = localRequire("sharp") as SharpModule;
    const factory = loaded?.default ?? loaded;
    return typeof factory === "function" ? factory : null;
  } catch {
    return null;
  }
}

async function readCapped(response: Response): Promise<Uint8Array> {
  if (!response.body) throw new Error("The source image returned no bytes.");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) {
    throw new Error("The source image is too large.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_SOURCE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("The source image is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function supportedMime(mime: string): mime is EditorialImage["mime"] {
  return mime === "image/jpeg" || mime === "image/png" || mime === "image/webp";
}

/**
 * Re-encode any source still to a clean, metadata-free JPEG. Animated sources,
 * icons and unreadable containers are rejected instead of silently repaired.
 */
export async function normalizeReferenceImage(input: Uint8Array): Promise<EditorialImage> {
  if (input.byteLength === 0) throw new Error("The source image is empty.");
  if (input.byteLength > MAX_SOURCE_BYTES) throw new Error("The source image is too large.");

  const sharp = sharpFactory();
  if (sharp) {
    try {
      const pipeline = sharp(input, { failOn: "error" });
      const metadata = await pipeline.metadata();
      const width = metadata.width ?? 0;
      const height = metadata.height ?? 0;
      if (!width || !height) throw new Error("The source image has unreadable dimensions.");
      if ((metadata.pages ?? 1) > 1) throw new Error("Animated source images are not supported.");
      if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
        throw new Error(`The source image is only ${width}×${height} pixels.`);
      }

      const encoded = await pipeline
        .rotate()
        .resize({ width: MAX_REFERENCE_EDGE, height: MAX_REFERENCE_EDGE, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 90, mozjpeg: true })
        .toBuffer();
      const validated = validateImageBytes(new Uint8Array(encoded), "image/jpeg", {
        maxBytes: MAX_REFERENCE_BYTES,
        maxWidth: MAX_REFERENCE_EDGE,
        maxHeight: MAX_REFERENCE_EDGE,
        allowAnimated: false,
      });
      return {
        bytes: validated.bytes,
        mime: "image/jpeg",
        width: validated.width ?? width,
        height: validated.height ?? height,
      };
    } catch (error) {
      // A valid PNG/JPEG/WebP can still pass through when sharp is unable to
      // decode a container variant. Everything else is an honest rejection.
      const sniffed = sniffImage(input);
      if (!sniffed || !supportedMime(sniffed.mime)) {
        throw error instanceof Error ? error : new Error("The source image could not be decoded.");
      }
    }
  }

  const sniffed = sniffImage(input);
  if (!sniffed) throw new Error("The source image is not a supported PNG, JPEG or WebP still.");
  const validated = validateImageBytes(input, sniffed.mime, {
    maxBytes: MAX_REFERENCE_BYTES,
    maxWidth: 8192,
    maxHeight: 8192,
    allowAnimated: false,
  });
  const width = validated.width ?? 0;
  const height = validated.height ?? 0;
  if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
    throw new Error(`The source image is only ${width}×${height} pixels.`);
  }
  return { bytes: validated.bytes, mime: validated.mime, width, height };
}

export type FetchReferenceOptions = {
  signal?: AbortSignal;
  /** Article page URL used as a hotlink-friendly Referer. */
  referer?: string;
};

/**
 * Fetch the article's primary image once. Redirects are followed manually so
 * every hop passes the same public-URL guard as the original link.
 */
export async function fetchEditorialImage(
  url: string,
  options: FetchReferenceOptions = {},
): Promise<EditorialImage> {
  const safe = safeUrl(url);
  if (!safe) throw new Error("The source image URL is not public.");
  const initial = new URL(safe);
  const referer =
    (options.referer ? safeUrl(options.referer) : undefined) ?? `${initial.origin}/`;
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let current = safe;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await fetch(current, {
      headers: {
        "user-agent": BROWSER_COMPAT_UA,
        accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
        "accept-language": "en-US,en;q=0.9",
        referer,
        "sec-fetch-dest": "image",
        "sec-fetch-mode": "no-cors",
        "sec-fetch-site": "cross-site",
      },
      signal,
      redirect: "manual",
      cache: "no-store",
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new Error("The source image redirected without a destination.");
      const next = safeUrl(new URL(location, current).toString());
      if (!next) throw new Error("The source image redirected to a non-public address.");
      current = next;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`The source image answered HTTP ${response.status}.`);
    }
    const bytes = await readCapped(response);
    return normalizeReferenceImage(bytes);
  }

  throw new Error("The source image redirected too many times.");
}

/** Shape consumed by the unified image engine. */
export function toReferencePayload(image: EditorialImage): { base64: string; mimeType: string } {
  return {
    base64: Buffer.from(image.bytes).toString("base64"),
    mimeType: image.mime,
  };
}
