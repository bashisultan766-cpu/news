/**
 * Editorial vision analysis for the News Revamp Agent.
 *
 * Each original image is fetched server-side (SSRF-guarded, size-capped) and
 * read by Gemini multimodal vision together with its surrounding article
 * context. The result is a rights-safe, ultra-detailed recreation prompt that
 * preserves journalistic caliber without copying the original frame.
 */

import type {
  NewsVisionAnalysis,
  RevampImageRole,
} from "@/lib/news/types";
import { generateVisionJson } from "@/server/brandingStudio/gemini";
import { isRecord, normalizeVision, safeUrl } from "./normalize";

const MAX_IMAGE_BYTES = 8_000_000;
const IMAGE_TIMEOUT_MS = 6_000;
const MIN_IMAGE_DIMENSION = 150;

const RIGHTS_SAFE_SUFFIX =
  " Raw editorial press photograph, shot on Canon EOS R5 with a 70-200mm f/2.8 telephoto lens, " +
  "natural skin texture with visible pores, realistic stadium or press-room lighting, subtle natural film grain. " +
  "Preserve the real-world human subjects, their exact physical likeness, clothing and team jerseys, and the " +
  "journalistic scene; only shift camera angle and framing for copyright safety. Strictly no cartoons, no " +
  "illustrations, no CGI, no plastic skin, no logos, no watermarks, no overlaid text and no copied source frame.";

const VISION_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    visualLevel: { type: "STRING" },
    cameraAngle: { type: "STRING" },
    lighting: { type: "STRING" },
    composition: { type: "STRING" },
    lensAndDepth: { type: "STRING" },
    mood: { type: "STRING" },
    style: { type: "STRING" },
    palette: { type: "ARRAY", items: { type: "STRING" } },
    subjects: { type: "STRING" },
    prompt: { type: "STRING" },
  },
  required: [
    "visualLevel",
    "cameraAngle",
    "lighting",
    "composition",
    "mood",
    "style",
    "subjects",
    "prompt",
  ],
};

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function detectMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const ascii = (start: number, end: number) => Buffer.from(bytes.slice(start, end)).toString("ascii");
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export type EditorialImage = {
  bytes: Uint8Array;
  mime: string;
  width: number;
  height: number;
};

/** Unknown dimensions are treated as usable; known tiny pixels/icons are not. */
export function isUsableEditorialImage(image: EditorialImage): boolean {
  return (
    (image.width === 0 || image.width >= MIN_IMAGE_DIMENSION) &&
    (image.height === 0 || image.height >= MIN_IMAGE_DIMENSION)
  );
}

function imageDimensions(bytes: Uint8Array, mime: string): { width: number; height: number } | null {
  if (mime === "image/png" && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
      if (length < 2) break;
      const isStartOfFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isStartOfFrame) {
        const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
        const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
        return width > 0 && height > 0 ? { width, height } : null;
      }
      offset += 2 + length;
    }
    return null;
  }

  if (mime === "image/webp" && bytes.length >= 30) {
    const chunk = Buffer.from(bytes.slice(12, 16)).toString("ascii");
    if (chunk === "VP8X") {
      const width = 1 + ((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16));
      const height = 1 + ((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16));
      return { width, height };
    }
    if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff;
      const height = ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits =
        (bytes[21] ?? 0) | ((bytes[22] ?? 0) << 8) | ((bytes[23] ?? 0) << 16) | ((bytes[24] ?? 0) << 24);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }

  return null;
}

async function readCapped(response: Response): Promise<Uint8Array> {
  if (!response.body) throw new Error("The source image returned no bytes.");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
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
      if (total > MAX_IMAGE_BYTES) {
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

/** Fetch one article image once, with a strict 6s cap, for vision + reference editing. */
export async function fetchEditorialImage(url: string, signal?: AbortSignal): Promise<EditorialImage> {
  const safe = safeUrl(url);
  if (!safe) throw new Error("The source image URL is not public.");
  const timeout = AbortSignal.timeout(IMAGE_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(safe, {
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; BrandForgeNewsBot/1.0)",
      accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
    },
    signal: combined,
    redirect: "follow",
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`The source image answered HTTP ${response.status}.`);
  const bytes = await readCapped(response);
  const mime = detectMime(bytes) ?? (response.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (!mime || !["image/png", "image/jpeg", "image/webp"].includes(mime)) {
    throw new Error("The source image is not a supported still format.");
  }
  const dimensions = imageDimensions(bytes, mime) ?? { width: 0, height: 0 };
  return { bytes, mime, ...dimensions };
}

export type EditorialImageInput = {
  url?: string;
  /** Pre-fetched bytes; when present the URL is never downloaded again. */
  image?: EditorialImage;
  alt?: string;
  caption?: string;
  context?: string;
  role: RevampImageRole;
  storyHeadline: string;
  storySummary: string;
  categoryLabel: string;
  index: number;
};

export type EditorialAnalysis = {
  prompt: string;
  vision?: NewsVisionAnalysis;
  error?: string;
};

function buildFallbackPrompt(input: EditorialImageInput): string {
  const scene =
    text(input.context, 700) ||
    text(input.caption, 400) ||
    text(input.alt, 400) ||
    text(input.storySummary, 700) ||
    text(input.storyHeadline, 300);
  const framing =
    input.role === "cover"
      ? "A commanding 16:9 lead editorial photograph for the cover of a modern international news feature."
      : "A 16:9 inline editorial photograph that advances the middle of a news feature.";
  return (
    `${framing} Story: "${text(input.storyHeadline, 260)}". ` +
    `Scene to interpret (facts only, not a composition to copy): ${scene} ` +
    `Visual caliber: unedited DSLR press photography on a Canon EOS R5 with a 70-200mm f/2.8 telephoto lens, ` +
    `natural skin texture with visible pores, real clothing and jersey detail, layered depth, restrained colour grade, ` +
    `crisp focus on the real subject with a softly resolved background, subtle natural film grain. No cartoon, illustration, CGI or plastic skin.` +
    RIGHTS_SAFE_SUFFIX
  );
}

function normalizePrompt(raw: string, fallback: string): string {
  const base = raw.trim() || fallback;
  const clipped = base.slice(0, 3600);
  if (/rights-safe original/i.test(clipped)) return clipped;
  return `${clipped}${RIGHTS_SAFE_SUFFIX}`;
}

function normalizeAnalysis(raw: unknown, fallbackPrompt: string): EditorialAnalysis {
  if (!isRecord(raw)) return { prompt: fallbackPrompt };
  const prompt = text(raw.prompt, 3600);
  const vision = normalizeVision(raw);
  if (vision && prompt) return { prompt: normalizePrompt(prompt, fallbackPrompt), vision };
  if (prompt) return { prompt: normalizePrompt(prompt, fallbackPrompt) };
  return { prompt: fallbackPrompt };
}

/**
 * Analyse one original editorial image and return an engineered recreation
 * prompt. Failures degrade to a context-derived prompt — the revamp continues
 * with an honest, rights-safe visual rather than aborting the article.
 */
export async function analyzeEditorialImage(
  input: EditorialImageInput,
  signal?: AbortSignal,
): Promise<EditorialAnalysis> {
  const fallback = buildFallbackPrompt(input);

  let downloaded: EditorialImage;
  if (input.image) {
    downloaded = input.image;
  } else if (input.url) {
    try {
      downloaded = await fetchEditorialImage(input.url, signal);
    } catch {
      return {
        prompt: fallback,
        error: `Original visual ${input.index + 1} could not be downloaded; its prompt was derived from article context.`,
      };
    }
  } else {
    return { prompt: fallback };
  }

  if (!isUsableEditorialImage(downloaded)) {
    return {
      prompt: fallback,
      error: `Original visual ${input.index + 1} was a ${downloaded.width}×${downloaded.height} pixel icon and was skipped.`,
    };
  }

  const prompt = [
    "You are the Visual Director of a world-class international newsroom.",
    "Study the supplied original editorial image and its article context.",
    "Describe the exact visual grammar at a professional level: camera angle, lens character, lighting, composition, color, mood and editorial style.",
    "Preserve the real-world human subjects, their exact physical likeness, clothing and team jerseys, and the journalistic scene. Change only camera angle and framing so the result is a NEW, rights-safe 16:9 image, never a copied frame.",
    "Then write ONE ultra-detailed prompt for an unedited DSLR press photograph: Canon EOS R5, 70-200mm f/2.8 telephoto lens, natural skin texture with visible pores, realistic stadium or press-room lighting, subtle natural film grain.",
    "Strictly forbid cartoons, illustrations, CGI, plastic skin and artificial gloss. Never name or imitate a copyrighted photograph, brand, logo, publication or recognizable artwork.",
    "",
    `STORY: ${text(input.storyHeadline, 300)}`,
    `SECTION: ${text(input.categoryLabel, 80)}`,
    `PLACEMENT: ${input.role === "cover" ? "article cover" : `inline image ${input.index}`}`,
    `SOURCE ALT TEXT: ${text(input.alt, 500) || "(none)"}`,
    `SOURCE CAPTION: ${text(input.caption, 500) || "(none)"}`,
    `SURROUNDING ARTICLE CONTEXT: ${text(input.context, 1400) || "(none)"}`,
    `STORY SUMMARY: ${text(input.storySummary, 900)}`,
    "",
    "Return JSON with exactly these keys:",
    "{",
    '  "visualLevel": "e.g. world-class editorial photography / current-affairs magazine cover",',
    '  "cameraAngle": "eye level / low angle / aerial, with subject distance",',
    '  "lighting": "direction, quality, time of day, practical sources",',
    '  "composition": "rule of thirds, leading lines, foreground/background layers, negative space",',
    '  "lensAndDepth": "focal length feel, depth of field, motion treatment",',
    '  "mood": "emotional temperature and narrative tension",',
    '  "style": "photographic or graphic treatment, color grade, texture",',
    '  "palette": ["three to five concrete colors"],',
    '  "subjects": "who/what is in frame, wardrobe, environment, gesture (no real private individuals)",',
    '  "prompt": "350-700 characters, unedited DSLR press photograph, Canon EOS R5, 70-200mm f/2.8, real subjects with exact likeness and jerseys, natural skin texture, subtle film grain, 16:9, no text, no logos, no watermark, no cartoon or CGI, not a copy of the source frame"',
    "}",
  ].join("\n");

  try {
    const result = await generateVisionJson<unknown>(
      {
        contents: prompt,
        image: downloaded,
        responseSchema: VISION_SCHEMA,
        temperature: 0.35,
        maxOutputTokens: 3072,
        systemInstruction:
          "You are a meticulous visual analyst and prompt engineer. Facts and journalistic ethics outrank spectacle. " +
          "Never reproduce a copyrighted frame; engineer a new, production-ready editorial visual.",
      },
      { signal },
    );
    return normalizeAnalysis(result.value, fallback);
  } catch {
    return {
      prompt: fallback,
      error: `Vision analysis was unavailable for visual ${input.index + 1}; its prompt was derived from article context.`,
    };
  }
}
