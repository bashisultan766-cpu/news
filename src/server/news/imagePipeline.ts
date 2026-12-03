/**
 * Scene-faithful editorial image pipeline for the News Revamp Media Studio.
 *
 * Primary mode (`reference_edit`) sends the original article photograph to the
 * configured multimodal image editor and locks composition, subjects, action,
 * setting and palette. The editor runs with Cloudflare's text-to-image fallback
 * disabled so a dropped reference can never be mistaken for a faithful edit.
 *
 * Fallback mode (`vision_fallback`) is used only when no usable reference
 * exists or the editor rejects the reference under its likeness policy. A
 * vision-capable model first extracts objective scene evidence, then a fresh
 * image is rendered from that evidence with no assumed props or staging.
 */

import type { AspectRatio } from "@/lib/brandingStudio/types";
import type {
  EditorialScene,
  RevampImageMode,
  RevampImageRole,
} from "@/lib/news/types";
import { BrandingError, toBrandingError } from "@/server/brandingStudio/errors";
import { generateVisionJson } from "@/server/brandingStudio/gemini";
import { generateBrandImage } from "@/server/brandingStudio/imageProvider";
import { mapBoundedSettled } from "@/server/brandingStudio/parallel";
import { env } from "@/server/env";
import { describeEditorialScene, describeSceneFromContext } from "./sceneVision";
import { toReferencePayload, type EditorialImage } from "./referenceImage";

const ASPECT_RATIO: AspectRatio = "16:9";
const REFERENCE_EDIT_TIMEOUT_MS = 25_000;
const VISION_FALLBACK_TIMEOUT_MS = 45_000;
const DEFAULT_CONCURRENCY = 3;
const FACE_DETECT_TIMEOUT_MS = 15_000;
const FACE_REFINE_TIMEOUT_MS = 60_000;
const MAX_FACE_REFINED_BYTES = 12_000_000;

const REFERENCE_POLICY_PATTERN =
  /safety|policy|blocked|prohibited|likeness|real person|public figure|celebrity|content filter|rejected.*(?:image|reference)|(?:image|reference).*rejected/i;

export type EditorialVisualRequest = {
  role: RevampImageRole;
  index: number;
  reference: EditorialImage | null;
  storyId: string;
  storyHeadline: string;
  storySummary: string;
  alt?: string;
  caption?: string;
  context?: string;
};

export type EditorialVisualOutput = {
  mode: RevampImageMode;
  /** Exact prompt sent to the image provider. */
  prompt: string;
  scene?: EditorialScene;
  bytes: Uint8Array;
  mime: string;
  model: string;
  referenceApplied?: "native" | "composited" | "none";
  /** Why vision_fallback was entered, e.g. "gemini_quota_exhausted". */
  fallbackReason?: string;
  /** 1-based Cloudflare account that rendered the image, when served by Cloudflare. */
  cloudflareAccountIndex?: number;
  notes: string[];
};

export type EditorialVisualDeps = {
  signal?: AbortSignal;
  concurrency?: number;
  /**
   * Optional override for the high-precision facial-identity post-processing
   * hook. Defaults to `refineFacialIdentity`, which no-ops unless a
   * face-refinement provider is configured via `.env`.
   */
  refineFacialIdentity?: typeof refineFacialIdentity;
};

export type EditorialVisualBatch = {
  outputs: (EditorialVisualOutput | null)[];
  failures: { index: number; message: string }[];
  notes: string[];
};

function isReferencePolicyRejection(error: unknown): boolean {
  if (!(error instanceof BrandingError)) return false;
  if (error.kind === "unsupported-reference") return true;
  if (error.kind !== "error" && error.kind !== "invalid-request") return false;
  return REFERENCE_POLICY_PATTERN.test(error.message);
}

/**
 * A `reference_edit` quota exhaustion: every configured Gemini key has been
 * tried (all 15 slots) and the image model returned 429 / `kind: "quota"`.
 * This is the ONLY signal that automatically demotes `reference_edit` to the
 * `vision_fallback` path (distinct from a likeness/safety rejection).
 */
function isGeminiQuotaExhausted(error: unknown): boolean {
  if (!(error instanceof BrandingError)) return false;
  return error.kind === "quota" || error.status === 429;
}

function errorMeta(error: unknown): { kind: string; status?: number } {
  if (error instanceof BrandingError) {
    return {
      kind: error.kind,
      ...(error.status !== undefined ? { status: error.status } : {}),
    };
  }
  return { kind: "error" };
}

function logRendered(
  request: EditorialVisualRequest,
  mode: RevampImageMode,
  prompt: string,
  output: { model: string; referenceApplied?: string; account?: { accountIndex?: number } },
  extra?: { fallbackReason?: string; cloudflareAccountIndex?: number },
): void {
  console.info("news.visual.rendered", {
    storyId: request.storyId,
    role: request.role,
    index: request.index,
    mode,
    prompt,
    model: output.model,
    referenceApplied: output.referenceApplied ?? "none",
    ...(extra?.fallbackReason ? { fallbackReason: extra.fallbackReason } : {}),
    ...(extra?.cloudflareAccountIndex !== undefined
      ? { cloudflareAccountIndex: extra.cloudflareAccountIndex }
      : output.account?.accountIndex !== undefined
        ? { cloudflareAccountIndex: output.account.accountIndex }
        : {}),
  });
}

function logFailed(
  request: EditorialVisualRequest,
  mode: RevampImageMode,
  prompt: string,
  error: unknown,
): void {
  console.warn("news.visual.failed", {
    storyId: request.storyId,
    role: request.role,
    index: request.index,
    mode,
    prompt,
    ...errorMeta(error),
  });
}

/** A composition lock, not a scene template: no staging or props are added. */
export function buildReferenceEditPrompt(request: EditorialVisualRequest): string {
  const hint = [request.alt, request.caption, request.context]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .join(" | ")
    .slice(0, 700);

  return [
    "Edit the attached reference photograph into a new, clean, original editorial image.",
    "",
    "COMPOSITION LOCK — preserve all of the following exactly:",
    "- framing, crop, camera position, angle and lens perspective;",
    "- subject count, body poses, gestures and actions;",
    "- spatial relationships, foreground/background layers and depth;",
    "- setting, architecture, landscape, time of day, weather and crowd density;",
    "- wardrobe colours, textures and the dominant colour palette.",
    "",
    "FACIAL & IDENTITY LOCK — every human face and identity must remain 100% faithful to the reference photograph. For EVERY person in the reference image:",
    "- preserve the exact facial geometry, bone structure, proportions, skull shape and facial symmetry exactly as photographed;",
    "- preserve eyes exactly: colour, shape, size, spacing, eyelids, lashes, eyebrows, gaze direction and any eye detail;",
    "- preserve nose exactly: bridge, tip, width, nostril shape and size;",
    "- preserve mouth exactly: lip shape, fullness, colour, teeth, dental detail and expression;",
    "- preserve skin tone, complexion, skin texture, pores, freckles, moles, scars, blemishes, beauty marks and any distinguishing facial marks;",
    "- preserve apparent age exactly — never make anyone younger, older, slimmer, heavier, smoother, fresher or more symmetric; preserve ethnicity and heritage features;",
    "- preserve facial hair exactly: beard, moustache, stubble, sideburns, shaven areas, length and style;",
    "- preserve hairstyle exactly: hair colour, length, texture, cut, parting, hairline, recession, braids, tie-backs or baldness; never restyle, add or remove hair;",
    "- preserve glasses exactly when present: frame shape, colour, lens tint, size and position; never add or remove glasses, contacts or vision aids;",
    "- preserve expression exactly: smile, frown, surprise, tension, squint, mouth openness and micro-expression;",
    "- every subject must remain unmistakably the exact same individual as in the reference photograph. NEVER substitute a generic, averaged, lookalike or swapped face — no generic or swapped faces for anyone, including leaders, athletes or public figures; no change of identity for any person.",
    "",
    "ADD NOTHING. Do not add, remove, merge, relocate or duplicate a person, object, prop, animal, vehicle, sign or background element. Do not invent staging, furniture, equipment or set dressing. If a detail is unclear, preserve what is visible instead of guessing.",
    "",
    "RIGHTS-SAFE RE-RENDER: replace every third-party watermark, broadcaster bug, agency stamp, agency logo, readable logo, wordmark, sponsor mark and copyrighted graphic with neutral, non-readable colour or texture that keeps the same position, size and visual weight. Do not reproduce any trademark or third-party branding. This rights-safe stripping NEVER touches human faces: facial identity, likeness and every attribute in the FACIAL & IDENTITY LOCK above remain pixel-faithful.",
    "",
    "FINISH: photographic editorial image with natural texture and accurate anatomy. No illustration, cartoon, CGI, plastic skin, overlaid text, lettering, borders or graphic frames. 16:9 horizontal.",
    ...(hint ? ["", `FACT HINT (never use this to add anything absent from the image): ${hint}`] : []),
  ].join("\n");
}

/** Render a fresh image from evidence, never from a fixed scene template. */
function buildVisionFallbackPrompt(scene: EditorialScene, request: EditorialVisualRequest): string {
  return [
    "Create one fresh, scene-accurate editorial photograph from the objective visual evidence below. The evidence is the only permitted source of scene facts.",
    "",
    `SCENE: ${scene.scene}`,
    `FRAMING: ${scene.cameraFraming}`,
    `SETTING: ${scene.setting}`,
    `LIGHTING: ${scene.lighting}`,
    `SUBJECTS: ${scene.subjects}`,
    `ACTION: ${scene.action}`,
    `WARDROBE: ${scene.wardrobe}`,
    `WEATHER: ${scene.weather}`,
    `CROWD: ${scene.crowd}`,
    ...(scene.palette.length ? [`PALETTE: ${scene.palette.join(", ")}`] : []),
    "",
    "Match the subject count, poses, actions, setting, framing, lighting, weather, crowd and palette exactly. Add nothing that the evidence does not state: no extra people, props, equipment, furniture, signage or set dressing.",
    "",
    "FACIAL & IDENTITY LOCK: render every prominent person as the exact same individual described in the evidence — identical facial geometry, bone structure, eyes, nose, mouth, skin tone, age, ethnicity, hair, facial hair, glasses, expression and build. For verified public figures (leaders, athletes, officials, artists or other named individuals in editorial context), render the accurate real-world likeness of that exact person. NEVER substitute a generic, averaged, lookalike or swapped face.",
    "",
    "STRIP THIRD-PARTY MARKS ONLY: replace watermarks, broadcaster bugs, agency stamps, readable logos, wordmarks, sponsor marks and copyrighted graphics with neutral, non-readable detail. Do not reproduce any trademark. Personal identity facts in the evidence are for likeness accuracy only and are never rendered as lettering; no overlaid text or lettering in the output.",
    "",
    "FINISH: photographic editorial image with natural texture and accurate anatomy. No illustration, cartoon, CGI, overlaid text, lettering, borders or graphic frames. 16:9 horizontal.",
    "",
    `PLACEMENT: ${request.role === "cover" ? "article cover" : `inline article visual ${request.index}`}`,
  ].join("\n");
}

/** Last-resort prompt built only from the supplied facts, with no style wrapper. */
function buildContextOnlyPrompt(request: EditorialVisualRequest): string {
  const facts = [
    request.context,
    request.caption,
    request.alt,
    request.storySummary,
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .join(" | ")
    .slice(0, 1800);

  return [
    "Create one scene-accurate editorial photograph using only these verified facts. Do not invent anything else.",
    "",
    `HEADLINE: ${request.storyHeadline}`,
    `FACTS: ${facts || request.storyHeadline}`,
    "",
    "Use only the concrete setting, action, people, clothing colours and light stated by the facts. If the facts do not describe a scene, use a neutral real environment directly implied by them and keep people out of frame. Add no props, equipment, furniture, signage, staging or set dressing that the facts do not state.",
    "",
    "FACIAL & IDENTITY LOCK: render every prominent person as the exact individual the facts describe — identical facial geometry, bone structure, eyes, nose, mouth, skin tone, age, ethnicity, hair, facial hair, glasses, expression and build; for verified public figures (leaders, athletes, officials, artists or other named individuals in editorial context) render the accurate real-world likeness. NEVER substitute a generic, averaged, lookalike or swapped face.",
    "",
    "STRIP THIRD-PARTY MARKS ONLY: replace watermarks, broadcaster bugs, agency stamps, readable logos, wordmarks, sponsor marks and copyrighted graphics with neutral, non-readable detail. Never reproduce any trademark; no overlaid text or lettering. Photographic editorial image with natural texture and accurate anatomy. No illustration, cartoon, CGI, overlaid text, lettering, borders or graphic frames. 16:9 horizontal.",
  ].join("\n");
}

/* ── Optional high-precision facial identity refinement ─────────────────── */

/** Minimal image shape accepted by the identity-refinement hook. */
export type FacialIdentityImage = { bytes: Uint8Array; mime: string };

/** Built-in face-identity refinement provider ids. */
export type FaceRefinementProviderId = "fal" | "replicate";

/** What a refinement provider receives. */
export type FaceRefinementInput = {
  /** Newly rendered copyright-safe image to refine. */
  generatedImage: FacialIdentityImage;
  /** Original reference photograph carrying the verified facial identity. */
  referenceImage: FacialIdentityImage;
  /** The identity-preserving model id to use. */
  model: string;
  /** API key resolved from the environment; never logged or returned. */
  apiKey: string;
  /** Fetch implementation (test injection). */
  fetch: typeof fetch;
  /** Abort signal covering provider call + result download. */
  signal?: AbortSignal;
};

/**
 * A modular face-identity refinement provider. `refine` returns the refined
 * image, or `null` when refinement cannot be applied — a `null` keeps the
 * original generated image untouched; it never breaks the pipeline.
 */
export type FaceRefinementProvider = {
  id: string;
  refine: (input: FaceRefinementInput) => Promise<FacialIdentityImage | null>;
};

/** Honest result of a `refineFacialIdentity` call. */
export type FacialIdentityRefinement = {
  /** Refined bytes, or the original generated bytes when nothing was applied. */
  bytes: Uint8Array;
  mime: string;
  /** Whether a face-identity provider actually refined the image. */
  applied: boolean;
  /** Whether the reference image contains prominent human faces. */
  facesDetected: boolean;
  /** Provider id when applied. */
  provider?: string;
  /** Identity-preserving model id when applied. */
  model?: string;
  /** Why refinement was skipped, when skipped. */
  skippedReason?: string;
  notes: string[];
};

/** Optional dependency injection; a plain two-argument call needs none. */
export type FacialIdentityRefinementDeps = {
  signal?: AbortSignal;
  fetch?: typeof fetch;
  /** Override the built-in provider entirely (modular plug-in). */
  provider?: FaceRefinementProvider;
  /** Override prominent-face detection. */
  detectProminentFaces?: (image: FacialIdentityImage) => Promise<boolean>;
};

const ALLOWED_REFINED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

const FACE_DETECT_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    hasProminentFaces: { type: "BOOLEAN" },
    faceCount: { type: "INTEGER" },
  },
  required: ["hasProminentFaces"],
};

const FACE_DETECT_SYSTEM =
  "You are a precise facial detector. You answer only whether clearly visible prominent human faces appear in the image.";

const FACE_DETECT_PROMPT = [
  "Inspect the attached image.",
  "Does it contain at least one PROMINENT human face — a clearly visible human face occupying meaningful space, recognisable enough that facial identity matters (a subject's portrait, a close-up, a head-and-shoulders shot, or a clearly visible face among other people)?",
  "Do not count tiny distant background figures, back-of-head silhouettes, obscured or fully occluded faces, drawn or synthetic non-human faces, or faces on photographs-within-photos shown small inside the scene.",
  "Answer with hasProminentFaces (true/false) and faceCount (number of prominent human faces, 0 when none).",
].join("\n");

/** Instruction handed to identity-preserving providers (PuLID / InsightFace style). */
const FACE_SWAP_PROMPT = [
  "Transfer ONLY the exact facial identity from the reference photograph onto the target image: identical facial geometry, bone structure, eyes, nose, mouth, skin tone, age, ethnicity, hair, facial hair, glasses and expression; the subject must remain unmistakably the same individual.",
  "Keep the target image's composition, pose, framing, lighting, wardrobe, background and scene pixel-faithful. Add nothing. Do not reproduce any watermark, logo, brand, team mark or trademark. No overlaid text.",
].join(" ");

function toDataUrl(image: FacialIdentityImage): string {
  return `data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`;
}

function combinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** Best-effort prominent-face detection on the reference; any failure → false. */
export async function detectProminentFaces(
  image: FacialIdentityImage,
  deps: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<boolean> {
  try {
    const result = await generateVisionJson<unknown>(
      {
        label: "news-face-detect",
        contents: FACE_DETECT_PROMPT,
        image: { mime: image.mime, bytes: image.bytes },
        responseSchema: FACE_DETECT_SCHEMA,
        temperature: 0,
        maxOutputTokens: 200,
        systemInstruction: FACE_DETECT_SYSTEM,
      },
      {
        ...(deps.signal ? { signal: deps.signal } : {}),
        timeoutMs: deps.timeoutMs ?? FACE_DETECT_TIMEOUT_MS,
      },
    );
    const value = result.value;
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    if (record.hasProminentFaces === true) return true;
    return typeof record.faceCount === "number" && record.faceCount > 0;
  } catch {
    // Detection must never break the pipeline; unknown → no refinement.
    return false;
  }
}

/**
 * Face-refinement provider selection. `FACE_SWAP_PROVIDER` picks `fal` or
 * `replicate` (`none`/`off` disables); when unset, the provider is inferred
 * from a configured key (`FAL_KEY` → fal, `REPLICATE_API_TOKEN` → replicate).
 * No key, no provider, or an unknown provider → `null` (graceful skip).
 */
export function faceSwapProviderId(): FaceRefinementProviderId | null {
  const raw = env("FACE_SWAP_PROVIDER")?.trim().toLowerCase();
  if (raw !== undefined) {
    if (raw === "" || raw === "none" || raw === "off" || raw === "false" || raw === "disabled" || raw === "0") {
      return null;
    }
    if (raw === "fal" || raw === "fal.ai" || raw === "falai") return "fal";
    if (raw === "replicate") return "replicate";
    return null;
  }
  if (env("FAL_KEY")) return "fal";
  if (env("REPLICATE_API_TOKEN")) return "replicate";
  return null;
}

/** True when the selected provider's credential is configured. */
export function faceRefinementConfigured(): boolean {
  const id = faceSwapProviderId();
  if (!id) return false;
  return Boolean(providerApiKey(id));
}

function providerApiKey(id: FaceRefinementProviderId): string | undefined {
  return id === "fal" ? env("FAL_KEY") : env("REPLICATE_API_TOKEN");
}

function defaultProviderModel(id: FaceRefinementProviderId): string {
  // Identity-preserving defaults; override with FACE_SWAP_MODEL for PuLID /
  // InsightFace variants on either platform.
  return id === "fal" ? "fal-ai/face-swap" : "lucataco/faceswap";
}

/** Extract a hosted image URL (or data URL) from a provider response payload. */
function imageUrlFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const candidates: unknown[] = [
    root.image,
    root.output,
    root.images,
    root.result,
    (root.data && typeof root.data === "object" ? (root.data as Record<string, unknown>).image : undefined),
  ];
  for (const candidate of candidates) {
    const url = firstImageUrl(candidate);
    if (url) return url;
  }
  return null;
}

function firstImageUrl(value: unknown): string | null {
  if (typeof value === "string" && /^(https?:|data:image\/)/i.test(value)) return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = firstImageUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const url = record.url;
    if (typeof url === "string" && /^(https?:|data:image\/)/i.test(url)) return url;
  }
  return null;
}

function decodeDataUrl(url: string): FacialIdentityImage | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(url);
  if (!match || !match[1] || !match[2]) return null;
  const mime = match[1].toLowerCase();
  if (!ALLOWED_REFINED_MIME.has(mime)) return null;
  try {
    const bytes = new Uint8Array(Buffer.from(match[2], "base64"));
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FACE_REFINED_BYTES) return null;
    return { bytes, mime };
  } catch {
    return null;
  }
}

/** Download provider-returned image bytes; any failure → null. */
async function downloadRefinedImage(
  url: string,
  fetchFn: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<FacialIdentityImage | null> {
  if (url.startsWith("data:")) return decodeDataUrl(url);
  try {
    const response = await fetchFn(url, { ...(signal ? { signal } : {}) });
    if (!response.ok) return null;
    const mime = (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!ALLOWED_REFINED_MIME.has(mime)) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FACE_REFINED_BYTES) return null;
    return { bytes, mime };
  } catch {
    return null;
  }
}

/** fal.ai adapter: synchronous `fal.run` endpoint, identity-preserving model. */
const falFaceRefinementProvider: FaceRefinementProvider = {
  id: "fal",
  async refine(input: FaceRefinementInput): Promise<FacialIdentityImage | null> {
    try {
      const baseUrl = (env("FAL_BASE_URL") ?? "https://fal.run").replace(/\/+$/, "");
      const source = toDataUrl(input.referenceImage);
      const target = toDataUrl(input.generatedImage);
      const response = await input.fetch(`${baseUrl}/${input.model}`, {
        method: "POST",
        headers: { Authorization: `Key ${input.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          // InsightFace / face-swap style models read source + target...
          source_image_url: source,
          target_image_url: target,
          // ...PuLID-style identity models read reference + target/prompt.
          reference_image_url: source,
          image_url: target,
          prompt: FACE_SWAP_PROMPT,
          num_images: 1,
        }),
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (!response.ok) return null;
      const payload: unknown = await response.json().catch(() => null);
      const url = imageUrlFromPayload(payload);
      if (!url) return null;
      return downloadRefinedImage(url, input.fetch, input.signal);
    } catch {
      return null;
    }
  },
};

/** Replicate adapter: official-model predictions endpoint with `Prefer: wait`. */
const replicateFaceRefinementProvider: FaceRefinementProvider = {
  id: "replicate",
  async refine(input: FaceRefinementInput): Promise<FacialIdentityImage | null> {
    try {
      const baseUrl = (env("REPLICATE_BASE_URL") ?? "https://api.replicate.com").replace(/\/+$/, "");
      const source = toDataUrl(input.referenceImage);
      const target = toDataUrl(input.generatedImage);
      const response = await input.fetch(`${baseUrl}/v1/models/${input.model}/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${input.apiKey}`,
          "Content-Type": "application/json",
          Prefer: "wait",
        },
        body: JSON.stringify({
          input: {
            // InsightFace / inswapper style models read source + target...
            source_image: source,
            target_image: target,
            swap_image: source,
            input_image: target,
            image: target,
            // ...PuLID-style identity models read reference + prompt.
            reference_image: source,
            prompt: FACE_SWAP_PROMPT,
          },
        }),
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (!response.ok) return null;
      const payload: unknown = await response.json().catch(() => null);
      // `Prefer: wait` returns a finished prediction; anything not succeeded is honest null.
      if (payload && typeof payload === "object") {
        const status = (payload as Record<string, unknown>).status;
        if (typeof status === "string" && status !== "succeeded") return null;
      }
      const url = imageUrlFromPayload(payload);
      if (!url) return null;
      return downloadRefinedImage(url, input.fetch, input.signal);
    } catch {
      return null;
    }
  },
};

const BUILT_IN_PROVIDERS: Record<FaceRefinementProviderId, FaceRefinementProvider> = {
  fal: falFaceRefinementProvider,
  replicate: replicateFaceRefinementProvider,
};

/**
 * OPTIONAL HIGH-PRECISION MODE — `refineFacialIdentity(generatedImage, referenceImage)`.
 *
 * Post-processing hook that locks facial identity after rendering:
 *
 * 1. Skips gracefully (returns the generated image unchanged) when no
 *    face-refinement key is configured: no `FACE_SWAP_PROVIDER`, no
 *    `FAL_KEY`, no `REPLICATE_API_TOKEN`, `FACE_SWAP_PROVIDER=none`, no
 *    usable reference image, or no reference at all.
 * 2. Detects whether the reference image contains prominent human faces
 *    (best-effort vision check); without prominent faces it returns the
 *    generated image unchanged.
 * 3. When configured, transfers the exact facial identity from the reference
 *    photograph onto the newly rendered copyright-safe image through a
 *    modular identity-preserving provider (`fal` / `replicate`, model
 *    `FACE_SWAP_MODEL`, e.g. PuLID / InsightFace variants) so likeness is
 *    100% locked even when the image was rendered via Cloudflare.
 * 4. NEVER breaks the pipeline: any provider, network or parsing failure
 *    returns the original generated image with an honest note.
 *
 * Environment:
 *   FACE_SWAP_PROVIDER  fal | replicate | none (inferred from key when unset)
 *   FAL_KEY             fal.ai API key (provider `fal`)
 *   REPLICATE_API_TOKEN Replicate API token (provider `replicate`)
 *   FACE_SWAP_MODEL     identity-preserving model id override
 */
export async function refineFacialIdentity(
  generatedImage: FacialIdentityImage,
  referenceImage: FacialIdentityImage | null,
  deps: FacialIdentityRefinementDeps = {},
): Promise<FacialIdentityRefinement> {
  const unchanged = (skippedReason: string, facesDetected = false, notes: string[] = []): FacialIdentityRefinement => ({
    bytes: generatedImage.bytes,
    mime: generatedImage.mime,
    applied: false,
    facesDetected,
    skippedReason,
    notes,
  });

  // No reference → nothing to lock identity against; graceful skip.
  if (!referenceImage || referenceImage.bytes.byteLength === 0) {
    return unchanged("no_reference_image");
  }
  // Empty generated image is returned untouched; never fabricate.
  if (!generatedImage || generatedImage.bytes.byteLength === 0) {
    return unchanged("no_generated_image");
  }

  // Provider selection + credential check BEFORE spending any vision quota:
  // no face-refinement key configured → skip gracefully.
  const customProvider = deps.provider;
  let providerId: FaceRefinementProviderId | null = null;
  let apiKey: string | undefined;
  if (!customProvider) {
    if (!faceRefinementConfigured()) return unchanged("no_face_refinement_provider_configured");
    providerId = faceSwapProviderId();
    apiKey = providerId ? providerApiKey(providerId) : undefined;
  }

  // Detect prominent human faces in the reference image.
  let facesDetected = false;
  try {
    facesDetected = deps.detectProminentFaces
      ? await deps.detectProminentFaces(referenceImage)
      : await detectProminentFaces(referenceImage, {
          ...(deps.signal ? { signal: deps.signal } : {}),
        });
  } catch {
    facesDetected = false;
  }
  if (!facesDetected) {
    return unchanged("no_prominent_faces_in_reference", false);
  }

  const provider: FaceRefinementProvider =
    customProvider ?? BUILT_IN_PROVIDERS[providerId as FaceRefinementProviderId];
  const modelOverride = env("FACE_SWAP_MODEL") ?? env("FACE_SWAP_MODEL_ID");
  const effectiveModel =
    modelOverride ?? (providerId ? defaultProviderModel(providerId) : "");

  const fetchFn = deps.fetch ?? fetch;
  const timeoutRaw = Number(env("FACE_SWAP_TIMEOUT_MS"));
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : FACE_REFINE_TIMEOUT_MS;
  const signal = combinedSignal(deps.signal, timeoutMs);

  let refined: FacialIdentityImage | null = null;
  try {
    refined = await provider.refine({
      generatedImage,
      referenceImage,
      model: effectiveModel,
      apiKey: customProvider ? "" : (apiKey ?? ""),
      fetch: fetchFn,
      ...(signal ? { signal } : {}),
    });
  } catch {
    refined = null;
  }

  if (!refined || refined.bytes.byteLength === 0 || !ALLOWED_REFINED_MIME.has(refined.mime)) {
    return unchanged(
      "provider_refinement_failed",
      true,
      ["Facial-identity refinement was requested but the provider returned no usable image; the unrefined render was kept."],
    );
  }

  return {
    bytes: refined.bytes,
    mime: refined.mime,
    applied: true,
    facesDetected: true,
    provider: provider.id,
    model: effectiveModel,
    notes: [`Facial identity re-locked against the original reference via ${provider.id} (${effectiveModel}).`],
  };
}

async function resolveScene(
  request: EditorialVisualRequest,
  signal?: AbortSignal,
): Promise<{ scene?: EditorialScene; notes: string[] }> {
  const notes: string[] = [];

  if (request.reference) {
    try {
      const result = await describeEditorialScene(
        request.reference,
        {
          storyHeadline: request.storyHeadline,
          storySummary: request.storySummary,
          ...(request.alt ? { sourceAlt: request.alt } : {}),
          ...(request.caption ? { sourceCaption: request.caption } : {}),
          ...(request.context ? { surroundingContext: request.context } : {}),
          role: request.role,
        },
        signal,
      );
      return { scene: result.scene, notes };
    } catch (error) {
      console.warn("news.visual.scene.reference_unavailable", {
        role: request.role,
        index: request.index,
        ...errorMeta(error),
      });
      notes.push(
        "Vision analysis of the original photo was unavailable; the scene brief was derived from verified article facts.",
      );
    }
  }

  try {
    const result = await describeSceneFromContext(
      {
        storyHeadline: request.storyHeadline,
        storySummary: request.storySummary,
        ...(request.alt ? { sourceAlt: request.alt } : {}),
        ...(request.caption ? { sourceCaption: request.caption } : {}),
        ...(request.context ? { surroundingContext: request.context } : {}),
        role: request.role,
        index: request.index,
      },
      signal,
    );
    return { scene: result.scene, notes };
  } catch (error) {
    console.warn("news.visual.scene.context_unavailable", {
      role: request.role,
      index: request.index,
      ...errorMeta(error),
    });
    notes.push(
      "The scene planner was unavailable; the visual used a fact-bound article description instead.",
    );
    return { notes };
  }
}

/**
 * Optional high-precision pass. Applied after rendering when the reference
 * photo carries verified facial identity AND a face-refinement provider is
 * configured; with no provider key it is a graceful no-op and any refinement
 * failure keeps the original render. Never throws.
 */
async function applyFacialIdentityLock(
  bytes: Uint8Array,
  mime: string,
  reference: EditorialImage | null,
  notes: string[],
  signal?: AbortSignal,
  hook: typeof refineFacialIdentity = refineFacialIdentity,
): Promise<{ bytes: Uint8Array; mime: string; notes: string[] }> {
  if (!reference) return { bytes, mime, notes };
  try {
    const refined = await hook(
      { bytes, mime },
      { bytes: reference.bytes, mime: reference.mime },
      { ...(signal ? { signal } : {}) },
    );
    return { bytes: refined.bytes, mime: refined.mime, notes: [...notes, ...refined.notes] };
  } catch {
    return { bytes, mime, notes };
  }
}

/**
 * Generate one editorial visual.
 *
 * `reference_edit` is always tried first on `gemini-2.5-flash-image` across
 * all 15 Gemini keys with `allowFallback: false`, so a dropped reference can
 * never silently become a text-only render. The request transitions to
 * `vision_fallback` only when:
 *   - every configured Gemini key is exhausted on `reference_edit`
 *     (`kind === "quota"` / HTTP 429) → `fallbackReason: "gemini_quota_exhausted"`, or
 *   - the editor rejects the reference under its likeness/safety policy, or
 *   - no usable reference image exists.
 *
 * In `vision_fallback`, a vision-capable model first extracts objective visual
 * scene evidence (Gemini text/vision quota, or a configured OpenRouter vision
 * fallback — never image-quota); the objective scene prompt, with zero
 * hardcoded scene tropes, is then rendered through the single Cloudflare
 * Workers AI 15-account rotation pool (`provider: "cloudflare"`), which tries
 * accounts 1 through 15 sequentially until one succeeds. Other provider
 * failures (auth, timeout, network) surface honestly.
 */
export async function generateEditorialVisual(
  request: EditorialVisualRequest,
  deps: EditorialVisualDeps = {},
): Promise<EditorialVisualOutput> {
  let fallbackReason: string | undefined;

  if (request.reference) {
    const prompt = buildReferenceEditPrompt(request);
    try {
      const output = await generateBrandImage(
        {
          prompt,
          referenceImage: {
            ...toReferencePayload(request.reference),
            role: "style",
          },
          aspectRatio: ASPECT_RATIO,
        },
        {
          ...(deps.signal ? { signal: deps.signal } : {}),
          timeoutMs: REFERENCE_EDIT_TIMEOUT_MS,
          // Reference-editing pass is Gemini-only; a dropped reference never
          // silently turns into text-only. `allowFallback` stays false here so
          // Cloudflare is only reached explicitly in `vision_fallback`.
          allowFallback: false,
        },
      );
      if (output.referenceApplied !== "native") {
        throw new BrandingError(
          "unsupported-reference",
          "The image editor did not accept the reference image.",
          422,
        );
      }
      logRendered(request, "reference_edit", prompt, output);
      const locked = await applyFacialIdentityLock(output.bytes, output.mime, request.reference, [], deps.signal, deps.refineFacialIdentity);
      return {
        mode: "reference_edit",
        prompt,
        bytes: locked.bytes,
        mime: locked.mime,
        model: output.model,
        ...(output.referenceApplied ? { referenceApplied: output.referenceApplied } : {}),
        notes: locked.notes,
      };
    } catch (error) {
      if (isGeminiQuotaExhausted(error)) {
        // All 15 Gemini keys are exhausted on reference_edit → vision_fallback.
        fallbackReason = "gemini_quota_exhausted";
        console.warn("news.visual.quota_fallback", {
          storyId: request.storyId,
          role: request.role,
          index: request.index,
          mode: "vision_fallback",
          fallbackReason,
          ...errorMeta(error),
        });
      } else if (isReferencePolicyRejection(error)) {
        fallbackReason = "reference_rejected";
        console.warn("news.visual.reference.rejected", {
          storyId: request.storyId,
          role: request.role,
          index: request.index,
          mode: "reference_edit",
          prompt,
          ...errorMeta(error),
        });
      } else {
        logFailed(request, "reference_edit", prompt, error);
        throw toBrandingError(error);
      }
    }
  } else {
    fallbackReason = "no_reference";
  }

  const { scene, notes } = await resolveScene(request, deps.signal);
  const prompt = scene
    ? buildVisionFallbackPrompt(scene, request)
    : buildContextOnlyPrompt(request);

  try {
    // Objective scene prompt (zero hardcoded scene tropes) → Cloudflare
    // 15-account sequential rotation pool. Gemini is NOT retried here: its
    // image quota is exactly what triggered this fallback.
    const output = await generateBrandImage(
      { prompt, aspectRatio: ASPECT_RATIO },
      {
        ...(deps.signal ? { signal: deps.signal } : {}),
        timeoutMs: VISION_FALLBACK_TIMEOUT_MS,
        provider: "cloudflare",
      },
    );
    const cloudflareAccountIndex = output.account?.accountIndex;
    logRendered(request, "vision_fallback", prompt, output, {
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(cloudflareAccountIndex !== undefined ? { cloudflareAccountIndex } : {}),
    });
    const locked = await applyFacialIdentityLock(output.bytes, output.mime, request.reference, notes, deps.signal, deps.refineFacialIdentity);
    return {
      mode: "vision_fallback",
      prompt,
      ...(scene ? { scene } : {}),
      bytes: locked.bytes,
      mime: locked.mime,
      model: output.model,
      ...(output.referenceApplied ? { referenceApplied: output.referenceApplied } : {}),
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(cloudflareAccountIndex !== undefined ? { cloudflareAccountIndex } : {}),
      notes: locked.notes,
    };
  } catch (error) {
    logFailed(request, "vision_fallback", prompt, error);
    throw toBrandingError(error);
  }
}

/** Bounded, rejection-isolated fan-out used by every cover and inline visual. */
export async function generateEditorialVisuals(
  requests: readonly EditorialVisualRequest[],
  deps: EditorialVisualDeps = {},
): Promise<EditorialVisualBatch> {
  const settled = await mapBoundedSettled(
    requests,
    deps.concurrency ?? DEFAULT_CONCURRENCY,
    (request) => generateEditorialVisual(request, deps),
  );
  const outputs = settled.map((item) =>
    item.status === "fulfilled" ? item.value : null,
  );
  const failures = settled.flatMap((item) =>
    item.status === "rejected"
      ? [
          {
            index: item.index,
            message:
              item.reason instanceof Error
                ? item.reason.message
                : "Image generation failed.",
          },
        ]
      : [],
  );
  const notes = settled.flatMap((item) =>
    item.status === "fulfilled" ? item.value.notes : [],
  );
  return { outputs, failures, notes };
}

/** Exposed only for prompt-regression tests. */
export function editorialPromptBuilders(): {
  referenceEdit: typeof buildReferenceEditPrompt;
  visionFallback: typeof buildVisionFallbackPrompt;
  contextOnly: typeof buildContextOnlyPrompt;
} {
  return {
    referenceEdit: buildReferenceEditPrompt,
    visionFallback: buildVisionFallbackPrompt,
    contextOnly: buildContextOnlyPrompt,
  };
}
