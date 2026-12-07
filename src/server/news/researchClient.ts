/**
 * Typed client for the persistent FastAPI research engine.
 */

import { BrandingError } from "@/server/brandingStudio/errors";
import type {
  NewsEngineStatus,
  NewsSearchStats,
  NewsStory,
  NewspaperId,
} from "@/lib/news/types";
import {
  isRecord,
  normalizeStories,
  safeUrl,
} from "./normalize";
import {
  newsScrapeTimeoutMs,
  newsSearchTimeoutMs,
  researchEngineUrl,
} from "./config";

export type EngineSearchResult = {
  newspaper?: NewspaperId;
  category: string;
  categoryLabel: string;
  region: string;
  regionLabel?: string;
  language?: string;
  query: string;
  stories: NewsStory[];
  note?: string;
  elapsedMs?: number;
  stats?: NewsSearchStats;
  stale?: boolean;
};

export type ScrapedImage = {
  url: string;
  alt: string;
  caption: string;
  context: string;
  paragraphIndex: number | null;
  role: "cover" | "inline";
};

export type ScrapedArticle = {
  url: string;
  title: string;
  siteName: string;
  byline: string;
  publishedAt?: string;
  excerpt: string;
  coverImage: ScrapedImage | null;
  imageCredit: string;
  images: ScrapedImage[];
  sections: { heading: string; paragraphs: string[] }[];
  paragraphs: { index: number; text: string }[];
  text: string;
  wordCount: number;
  extraction: string;
};

function timeoutSignal(external: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) ||
    (error instanceof DOMException && error.name === "TimeoutError")
  );
}

async function postJson(
  path: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`${researchEngineUrl()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: timeoutSignal(signal, timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    if (isAbort(error)) {
      throw new BrandingError(
        "timeout",
        "The local research engine took too long to respond. Please retry.",
        504,
      );
    }
    throw new BrandingError(
      "unconfigured",
      "The local research engine is offline. Start it with `npm run research:serve` (or `npm run dev:all`) and retry.",
      503,
    );
  }

  if (!response.ok) {
    if (response.status === 400 || response.status === 422) {
      throw new BrandingError(
        "error",
        "The research engine rejected that request. Check the query or source URL and try again.",
        400,
      );
    }
    if (response.status === 504) {
      throw new BrandingError(
        "timeout",
        "The research engine timed out before verification completed. Please retry.",
        504,
      );
    }
    if (response.status === 404) {
      throw new BrandingError(
        "error",
        "The research engine route was not found. Restart it with `npm run research:serve`.",
        502,
      );
    }
    throw new BrandingError(
      "error",
      "The research engine could not complete that request. Nothing was fabricated — please retry.",
      502,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BrandingError("error", "The research engine returned an unreadable response.", 502);
  }
  if (!isRecord(payload)) {
    throw new BrandingError("error", "The research engine returned an unexpected response.", 502);
  }
  return payload;
}

function finite(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeStats(value: unknown): NewsSearchStats | undefined {
  if (!isRecord(value)) return undefined;
  const keys: (keyof NewsSearchStats)[] = [
    "candidates",
    "clusters",
    "offTopicDropped",
    "mergedDuplicates",
    "feeds",
  ];
  const stats = {} as NewsSearchStats;
  for (const key of keys) {
    stats[key] = Math.max(0, Math.floor(finite(value[key]) ?? 0));
  }
  if (value.priorityHits !== undefined) {
    stats.priorityHits = Math.max(0, Math.floor(finite(value.priorityHits) ?? 0));
  }
  return stats;
}

function asNewspaper(value: unknown): NewspaperId | undefined {
  return value === "global" || value === "urban" || value === "spanish" || value === "sports"
    ? value
    : undefined;
}

export async function searchNews(
  input: {
    query?: string;
    newspaper?: NewspaperId;
    category?: string;
    region?: string;
    language?: string;
    limit?: number;
    mode?: "category_desk" | "custom";
    subQueries?: string[];
    excludeUrls?: string[];
    timeframe?: string;
  },
  signal?: AbortSignal,
): Promise<EngineSearchResult> {
  const payload = await postJson(
    "/api/news/search",
    {
      ...(input.query ? { query: input.query.slice(0, 300) } : {}),
      newspaper: input.newspaper ?? "global",
      category: input.category ?? "inmate-news",
      ...(input.region ? { region: input.region } : {}),
      ...(input.language ? { language: input.language } : {}),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.subQueries?.length ? { subQueries: input.subQueries.slice(0, 4) } : {}),
      ...(input.excludeUrls?.length ? { excludeUrls: input.excludeUrls.slice(0, 500) } : {}),
      ...(input.timeframe ? { timeframe: input.timeframe } : {}),
      limit: Math.max(1, Math.min(25, input.limit ?? 10)),
    },
    newsSearchTimeoutMs(),
    signal,
  );

  const stories = normalizeStories(payload.stories);
  return {
    newspaper: asNewspaper(payload.newspaper) ?? input.newspaper ?? "global",
    category: typeof payload.category === "string" ? payload.category : input.category ?? "inmate-news",
    categoryLabel: typeof payload.categoryLabel === "string" ? payload.categoryLabel : "Inmate News",
    region: typeof payload.region === "string" ? payload.region : input.region ?? "us-en",
    regionLabel: typeof payload.regionLabel === "string" ? payload.regionLabel : undefined,
    language: typeof payload.language === "string" ? payload.language : undefined,
    query: typeof payload.query === "string" ? payload.query : input.query ?? "",
    stories,
    note: typeof payload.note === "string" ? payload.note.slice(0, 500) : undefined,
    elapsedMs: finite(payload.elapsedMs),
    stats: normalizeStats(payload.stats),
    stale: payload.stale === true,
  };
}

function normalizeScrapedImage(value: unknown): ScrapedImage | null {
  if (!isRecord(value)) return null;
  const url = safeUrl(value.url);
  if (!url) return null;
  const rawIndex = Number(value.paragraphIndex);
  return {
    url,
    alt: typeof value.alt === "string" ? value.alt.slice(0, 500) : "",
    caption: typeof value.caption === "string" ? value.caption.slice(0, 500) : "",
    context: typeof value.context === "string" ? value.context.slice(0, 900) : "",
    paragraphIndex: Number.isInteger(rawIndex) && rawIndex >= 0 ? Math.min(rawIndex, 400) : null,
    role: value.role === "cover" ? "cover" : "inline",
  };
}

export async function scrapeNews(
  url: string,
  signal?: AbortSignal,
  titleHint?: string,
): Promise<ScrapedArticle> {
  const payload = await postJson(
    "/api/news/scrape",
    {
      url,
      include_images: true,
      max_images: 12,
      ...(titleHint ? { title_hint: titleHint.slice(0, 300) } : {}),
    },
    newsScrapeTimeoutMs(),
    signal,
  );

  const parsedUrl = safeUrl(payload.url) ?? url;
  const images = Array.isArray(payload.images)
    ? payload.images.map(normalizeScrapedImage).filter((image): image is ScrapedImage => Boolean(image))
    : [];
  const cover = normalizeScrapedImage(payload.coverImage) ?? images.find((image) => image.role === "cover") ?? null;

  const sections = Array.isArray(payload.sections)
    ? payload.sections.flatMap((section) => {
        if (!isRecord(section)) return [];
        const paragraphs = Array.isArray(section.paragraphs)
          ? section.paragraphs.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 8000)).slice(0, 40)
          : [];
        const heading = typeof section.heading === "string" ? section.heading.slice(0, 300) : "";
        return paragraphs.length ? [{ heading, paragraphs }] : [];
      }).slice(0, 30)
    : [];
  const paragraphs = Array.isArray(payload.paragraphs)
    ? payload.paragraphs.flatMap((entry, index) => {
        if (!isRecord(entry) || typeof entry.text !== "string") return [];
        const text = entry.text.trim();
        if (text.length < 20) return [];
        return [{ index, text: text.slice(0, 8000) }];
      }).slice(0, 180)
    : [];

  const text = typeof payload.text === "string" ? payload.text.slice(0, 60_000) : "";
  if (text.replace(/\s+/g, "").length < 200) {
    throw new BrandingError(
      "error",
      "That publisher did not expose enough article text to rewrite safely. Pick another verified story.",
      422,
    );
  }

  const siteName = typeof payload.siteName === "string" ? payload.siteName.slice(0, 160) : "";
  const imageCredit =
    typeof payload.imageCredit === "string" && payload.imageCredit.trim()
      ? payload.imageCredit.trim().slice(0, 160)
      : siteName || "Original Publisher";

  return {
    url: parsedUrl,
    title: typeof payload.title === "string" ? payload.title.slice(0, 400) : "",
    siteName,
    byline: typeof payload.byline === "string" ? payload.byline.slice(0, 200) : "",
    publishedAt: typeof payload.publishedAt === "string" ? payload.publishedAt.slice(0, 60) : undefined,
    excerpt: typeof payload.excerpt === "string" ? payload.excerpt.slice(0, 600) : "",
    coverImage: cover,
    imageCredit,
    images,
    sections,
    paragraphs,
    text,
    wordCount: Math.max(0, Math.floor(finite(payload.wordCount) ?? 0)),
    extraction: typeof payload.extraction === "string" ? payload.extraction.slice(0, 40) : "unknown",
  };
}

export async function researchEngineStatus(signal?: AbortSignal): Promise<NewsEngineStatus> {
  try {
    const response = await fetch(`${researchEngineUrl()}/health`, {
      signal: timeoutSignal(signal, 1_800),
      cache: "no-store",
    });
    if (!response.ok) {
      return { online: false, message: `Research engine answered HTTP ${response.status}.` };
    }
    const payload: unknown = await response.json();
    if (!isRecord(payload) || payload.ok !== true) {
      return { online: false, message: "Research engine health check was not understood." };
    }
    return {
      online: true,
      version: typeof payload.version === "string" ? payload.version : undefined,
      crawl4ai: payload.crawl4ai === true,
      scrapling: payload.scrapling === true,
      trafilatura: payload.trafilatura === true,
      googlenewsdecoder: payload.googlenewsdecoder === true,
      agentReach: payload.agentReach === true,
    };
  } catch {
    return {
      online: false,
      message: "Research engine is offline. Run `npm run research:serve` or `npm run dev:all`.",
    };
  }
}
