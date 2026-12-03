/**
 * Defensive normalisation for anything the research engine returns or that we
 * read back from disk. Client-controlled ids and provider-controlled URLs never
 * reach a page unvalidated.
 */

import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import type {
  EditorialScene,
  NewsResearchRun,
  NewsStory,
  NewsVerification,
  RevampArticle,
  RevampBlock,
  RevampImage,
  RevampImageMode,
} from "@/lib/news/types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function safeUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length < 8 || trimmed.length > 2048) return undefined;
  return isSafeExternalUrl(trimmed) ? trimmed : undefined;
}

/** Generated news assets are same-origin paths served by /api/news/assets. */
export function safeImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (/^\/api\/news\/assets\/asset_[A-Za-z0-9_-]{6,64}$/.test(trimmed)) return trimmed;
  return safeUrl(value);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isoDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

function normalizeSources(value: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const sources = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const url = safeUrl(entry.url);
    const name = text(entry.name, 120);
    const domain = text(entry.domain, 120);
    if (!url || !name || !domain || seen.has(domain)) continue;
    seen.add(domain);
    sources.push({ name, domain, url, ...(entry.direct === true ? { direct: true } : {}) });
    if (sources.length >= 6) break;
  }
  return sources;
}

export function normalizeStory(value: unknown): NewsStory | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const headline = text(value.headline, 400);
  const sourceUrl = safeUrl(value.sourceUrl);
  const rank = Number(value.rank);
  if (!/^story_[A-Za-z0-9_-]{6,64}$/.test(id) || headline.length < 12 || !sourceUrl) return null;
  if (!Number.isInteger(rank) || rank < 1 || rank > 25) return null;

  const rawVerification = isRecord(value.verification) ? value.verification : {};
  const sources = normalizeSources(rawVerification.sources);
  const sourceCount = Math.max(Number(rawVerification.sourceCount) || 0, sources.length);
  const fallback = value.fallback === true;

  // No verification bar: every genuine, real-world story is kept, including
  // single-source articles. `verified` is honest metadata, never a filter.
  const verification: NewsVerification = {
    verified: rawVerification.verified === true || sourceCount >= 2,
    sourceCount: Math.min(25, Math.max(1, sourceCount || sources.length || 1)),
    badge: text(rawVerification.badge, 160) || `${sources.slice(0, 2).map((source) => source.name).join(" + ") || text(value.sourceName, 120) || "Source"}`,
    confidence: Math.max(0, Math.min(1, Number(rawVerification.confidence) || 0.7)),
    sources,
  };

  return {
    id,
    rank,
    headline,
    summary: text(value.summary, 1200),
    category: text(value.category, 60) || "global",
    region: text(value.region, 20) || "wt-wt",
    sourceName: text(value.sourceName, 120) || sources[0]?.name || "Verified source",
    sourceUrl,
    imageUrl: safeUrl(value.imageUrl) ?? null,
    publishedAt: isoDate(value.publishedAt) ?? null,
    publishedLabel: text(value.publishedLabel, 40),
    verification,
    ...(fallback ? { fallback: true } : {}),
    ...(Number.isFinite(Number(value.score)) ? { score: Number(value.score) } : {}),
  };
}

export function normalizeStories(value: unknown, max = 25): NewsStory[] {
  if (!Array.isArray(value)) return [];
  const stories: NewsStory[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const story = normalizeStory(item);
    if (!story || seen.has(story.id)) continue;
    seen.add(story.id);
    stories.push(story);
    if (stories.length >= max) break;
  }
  return stories;
}

export function normalizeRun(value: unknown): NewsResearchRun | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  if (!/^run_[A-Za-z0-9_-]{6,64}$/.test(id)) return null;
  const createdAt = isoDate(value.createdAt);
  if (!createdAt) return null;
  return {
    id,
    category: text(value.category, 60) || "global",
    categoryLabel: text(value.categoryLabel, 120) || "Global",
    region: text(value.region, 20) || "wt-wt",
    regionLabel: text(value.regionLabel, 80),
    language: text(value.language, 8),
    query: text(value.query, 300),
    stories: normalizeStories(value.stories),
    note: text(value.note, 400) || null,
    createdAt,
    ...(Number.isFinite(Number(value.elapsedMs)) ? { elapsedMs: Number(value.elapsedMs) } : {}),
  };
}

const REQUIRED_SCENE_TEXTS = [
  "scene",
  "cameraFraming",
  "setting",
  "lighting",
  "subjects",
  "action",
] as const;

const OPTIONAL_SCENE_TEXTS = ["wardrobe", "weather", "crowd"] as const;

export function normalizeEditorialScene(value: unknown): EditorialScene | undefined {
  if (!isRecord(value)) return undefined;
  const base: Record<(typeof REQUIRED_SCENE_TEXTS)[number], string> = {
    scene: "",
    cameraFraming: "",
    setting: "",
    lighting: "",
    subjects: "",
    action: "",
  };
  for (const key of REQUIRED_SCENE_TEXTS) {
    const entry = text(value[key], key === "scene" ? 2400 : 700);
    if (!entry) return undefined;
    base[key] = entry;
  }
  if (base.scene.length < 60) return undefined;
  const palette = Array.isArray(value.palette)
    ? value.palette
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  return {
    ...base,
    wardrobe: text(value.wardrobe, 700) || "Not visible.",
    weather: text(value.weather, 700) || "Not visible.",
    crowd: text(value.crowd, 700) || "Not visible.",
    palette,
  };
}

export function normalizeRevampImage(value: unknown): RevampImage | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const url = safeImageUrl(value.url);
  const role = value.role === "cover" ? "cover" : value.role === "inline" ? "inline" : null;
  if (!/^asset_[A-Za-z0-9_-]{6,64}$/.test(id) || !url || !role) return null;
  const original = isRecord(value.original) ? value.original : null;
  const originalUrl = original ? safeUrl(original.url) : undefined;
  // Persisted pre-refactor images had no mode. Their `original` block is the
  // honest signal that the source photo was used as a direct reference.
  const mode: RevampImageMode =
    value.mode === "reference_edit" || value.mode === "vision_fallback"
      ? value.mode
      : original
        ? "reference_edit"
        : "vision_fallback";
  return {
    id,
    url,
    role,
    index: Number.isInteger(Number(value.index)) ? Math.max(0, Math.min(20, Number(value.index))) : 0,
    alt: text(value.alt, 500),
    caption: text(value.caption, 500) || undefined,
    prompt: text(value.prompt, 4000),
    mode,
    ...(original && originalUrl
      ? {
          original: {
            url: originalUrl,
            alt: text(original.alt, 500) || undefined,
            context: text(original.context, 800) || undefined,
          },
        }
      : {}),
    scene: normalizeEditorialScene(value.scene),
  };
}

function normalizeBlock(value: unknown): RevampBlock | null {
  if (!isRecord(value)) return null;
  if (value.type === "heading" || value.type === "paragraph") {
    const content = text(value.text, 8000);
    return content.length >= 2 ? { type: value.type, text: content } : null;
  }
  if (value.type === "image") {
    const imageId = text(value.imageId, 80);
    if (!/^asset_[A-Za-z0-9_-]{6,64}$/.test(imageId)) return null;
    return {
      type: "image",
      imageId,
      afterParagraph: Math.max(0, Math.min(500, Number(value.afterParagraph) || 0)),
      caption: text(value.caption, 500) || undefined,
    };
  }
  return null;
}

export function normalizeRevampArticle(value: unknown): RevampArticle | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const storyId = text(value.storyId, 80);
  const sourceUrl = safeUrl(value.sourceUrl);
  const headline = text(value.headline, 400);
  const createdAt = isoDate(value.createdAt);
  if (!/^revamp_[A-Za-z0-9_-]{6,64}$/.test(id) || !storyId || !sourceUrl || !createdAt) return null;
  if (headline.length < 8) return null;

  const cover = normalizeRevampImage(value.cover);
  const images = Array.isArray(value.images)
    ? value.images.map(normalizeRevampImage).filter((image): image is RevampImage => Boolean(image))
    : [];
  const blocks = Array.isArray(value.blocks)
    ? value.blocks.map(normalizeBlock).filter((block): block is RevampBlock => Boolean(block))
    : [];
  const wordCount = blocks.reduce((count, block) => count + (block.type === "image" ? 0 : block.text.split(/\s+/).length), 0);
  // A cover is optional: when every image provider is exhausted the rewrite is
  // still a complete, persistable text-only article.
  if (blocks.length < 2) return null;

  const imageErrors = Array.isArray(value.imageErrors)
    ? value.imageErrors.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 200)).slice(0, 8)
    : [];

  return {
    id,
    storyId,
    headline,
    dek: text(value.dek, 500),
    byline: text(value.byline, 160) || undefined,
    originalHeadline: text(value.originalHeadline, 400),
    sourceUrl,
    sourceName: text(value.sourceName, 120) || "Verified source",
    category: text(value.category, 60) || "global",
    region: text(value.region, 20) || "wt-wt",
    blocks,
    cover,
    images,
    wordCount,
    createdAt,
    model: text(value.model, 80) || "gemini",
    basis: value.basis === "summary" ? "summary" : "full-article",
    imageErrors,
  };
}
