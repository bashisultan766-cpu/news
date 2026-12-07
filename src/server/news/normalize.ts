/**
 * Defensive normalisation for research engine payloads and persisted disk data.
 */

import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import {
  INMATE_CRITERIA,
  columnistForCategory,
  findColumnistByName,
  type InmateCriterionId,
  type NewspaperId,
} from "@/lib/news/catalog";
import type {
  InmateCriteriaEvaluation,
  NewsResearchRun,
  NewsStory,
  NewsVerification,
  RevampArticle,
  RevampImageSource,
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

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isoDate(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

export function normalizeNewspaperId(value: unknown): NewspaperId {
  return value === "global" || value === "urban" || value === "spanish" || value === "sports"
    ? value
    : "global";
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

function normalizeCriteria(value: unknown): InmateCriteriaEvaluation | undefined {
  if (!isRecord(value) || !isRecord(value.checks)) return undefined;
  const checks = {} as Record<InmateCriterionId, boolean>;
  let passedCount = 0;
  for (const criterion of INMATE_CRITERIA) {
    const passed = value.checks[criterion.id] === true;
    checks[criterion.id] = passed;
    if (passed) passedCount += 1;
  }
  const allPassed = passedCount === INMATE_CRITERIA.length;
  return {
    allPassed,
    passedCount,
    tier: allPassed ? "green" : "editorial",
    checks,
    ...(typeof value.rationale === "string" && value.rationale.trim()
      ? { rationale: value.rationale.trim().slice(0, 320) }
      : {}),
  };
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

  const verification: NewsVerification = {
    verified: rawVerification.verified === true || sourceCount >= 2,
    sourceCount: Math.min(25, Math.max(1, sourceCount || sources.length || 1)),
    badge:
      text(rawVerification.badge, 160) ||
      `${sources.slice(0, 2).map((source) => source.name).join(" + ") || text(value.sourceName, 120) || "Source"}`,
    confidence: Math.max(0, Math.min(1, Number(rawVerification.confidence) || 0.7)),
    sources,
  };

  const criteria = normalizeCriteria(value.criteria);

  return {
    id,
    rank,
    headline,
    summary: text(value.summary, 1200),
    ...(value.newspaper ? { newspaper: normalizeNewspaperId(value.newspaper) } : {}),
    category: text(value.category, 60) || "inmate-news",
    region: text(value.region, 20) || "us-en",
    sourceName: text(value.sourceName, 120) || sources[0]?.name || "Verified source",
    sourceUrl,
    imageUrl: safeUrl(value.imageUrl) ?? null,
    imageSourceCredit: text(value.imageSourceCredit, 160) || null,
    publishedAt: isoDate(value.publishedAt) ?? null,
    publishedLabel: text(value.publishedLabel, 40),
    verification,
    ...(value.priorityChannel === true ? { priorityChannel: true } : {}),
    ...(criteria ? { criteria } : {}),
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
    ...(value.newspaper ? { newspaper: normalizeNewspaperId(value.newspaper) } : {}),
    category: text(value.category, 60) || "inmate-news",
    categoryLabel: text(value.categoryLabel, 120) || "Inmate News",
    region: text(value.region, 20) || "us-en",
    regionLabel: text(value.regionLabel, 80),
    language: text(value.language, 8),
    query: text(value.query, 300),
    stories: normalizeStories(value.stories),
    note: text(value.note, 400) || null,
    createdAt,
    ...(Number.isFinite(Number(value.elapsedMs)) ? { elapsedMs: Number(value.elapsedMs) } : {}),
  };
}

function normalizeImageSource(value: unknown, fallbackUrl: string, fallbackCredit: string): RevampImageSource {
  if (!isRecord(value)) {
    return { url: null, credit: fallbackCredit, pageUrl: fallbackUrl };
  }
  return {
    url: safeUrl(value.url) ?? null,
    credit: text(value.credit, 160) || fallbackCredit,
    ...(text(value.caption, 400) ? { caption: text(value.caption, 400) } : {}),
    pageUrl: safeUrl(value.pageUrl) ?? fallbackUrl,
  };
}

export function normalizeRevampArticle(value: unknown): RevampArticle | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const storyId = text(value.storyId, 80);
  const sourceUrl = safeUrl(value.sourceUrl);
  const heading = text(value.heading ?? value.headline, 400);
  const createdAt = isoDate(value.createdAt);
  if (!/^revamp_[A-Za-z0-9_-]{6,64}$/.test(id) || !storyId || !sourceUrl || !createdAt) return null;
  if (heading.length < 8) return null;

  const category = text(value.category, 60) || "inmate-news";
  const newspaper = normalizeNewspaperId(value.newspaper);
  const sourceName = text(value.sourceName, 120) || "Verified source";
  const subHeading = text(value.subHeading ?? value.dek, 500);

  const paragraphs = Array.isArray(value.paragraphs)
    ? value.paragraphs.filter((item): item is string => typeof item === "string").map((p) => p.trim().slice(0, 8000)).filter((p) => p.length >= 10)
    : typeof value.description === "string"
      ? value.description.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length >= 10)
      : [];

  if (paragraphs.length === 0) return null;

  const description = text(value.description, 40_000) || paragraphs.join("\n\n");
  const wordCount = description.split(/\s+/).filter(Boolean).length;

  const matchedColumnist =
    typeof value.columnistName === "string" ? findColumnistByName(value.columnistName) : undefined;
  const fallbackColumnist = columnistForCategory(category, `${heading} ${subHeading}`);
  const columnist = matchedColumnist ?? fallbackColumnist;

  return {
    id,
    storyId,
    newspaper,
    category,
    region: text(value.region, 20) || (newspaper === "spanish" ? "es-us" : "us-en"),
    language: value.language === "es" || newspaper === "spanish" ? "es" : "en",
    columnistName: columnist.name,
    columnistBeat: text(value.columnistBeat, 160) || columnist.beat,
    heading,
    subHeading,
    description,
    paragraphs,
    imageSource: normalizeImageSource(value.imageSource, sourceUrl, sourceName),
    originalHeadline: text(value.originalHeadline, 400) || heading,
    sourceUrl,
    sourceName,
    wordCount,
    createdAt,
    model: text(value.model, 80) || "gemini",
    basis: value.basis === "summary" ? "summary" : "full-article",
  };
}
