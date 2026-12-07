/**
 * Text-only Columnist Revamp orchestration (zero image generation).
 *
 * scrape → Gemini editorial rewrite (with Cloudflare text fallback) →
 * exact format:
 *   - By Columnist (strictly from the 15 approved columnists)
 *   - Heading
 *   - Sub Heading
 *   - Description (multi-paragraph clean editorial prose)
 *   - Image Source (original article photo URL + credit + source page link)
 *
 * When `newspaper === "spanish"` (or Spanish region/language), output is
 * written strictly in natural Spanish for U.S. Spanish-speaking inmates.
 */

import { randomUUID } from "node:crypto";
import {
  COLUMNISTS,
  columnistForCategory,
  findColumnistByName,
  type NewspaperId,
} from "@/lib/news/catalog";
import type {
  NewsChatMessage,
  NewsChatSession,
  NewsStory,
  RevampArticle,
  RevampArticlePreview,
  RevampStage,
} from "@/lib/news/types";
import { BrandingError } from "@/server/brandingStudio/errors";
import type { GeminiClient } from "@/server/brandingStudio/geminiClient";
import { isRecord, normalizeNewspaperId } from "./normalize";
import { scrapeNews, type ScrapedArticle } from "./researchClient";
import { mutateNewsChat, newNewsMessageId } from "./store";
import { generateNewsJson } from "./textAi";

type RewritePayload = {
  columnistName?: string;
  heading: string;
  subHeading: string;
  paragraphs: string[];
};

export type RevampInput = {
  chat: NewsChatSession;
  story: NewsStory;
  newspaper?: NewspaperId;
  signal?: AbortSignal;
  onStage?: (stage: RevampStage) => void;
  onPreview?: (preview: RevampArticlePreview) => void;
  deps?: { client?: Pick<GeminiClient, "json">; allowCloudflareFallback?: boolean };
};

const REWRITE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    columnistName: { type: "STRING" },
    heading: { type: "STRING" },
    subHeading: { type: "STRING" },
    paragraphs: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["heading", "subHeading", "paragraphs"],
};

function cleanProse(value: string): string {
  return value
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`{1,3}/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeRewrite(raw: unknown): RewritePayload | null {
  if (!isRecord(raw)) return null;
  const heading = cleanProse(
    typeof raw.heading === "string"
      ? raw.heading
      : typeof raw.headline === "string"
        ? raw.headline
        : "",
  ).slice(0, 220);
  const subHeading = cleanProse(
    typeof raw.subHeading === "string"
      ? raw.subHeading
      : typeof raw.dek === "string"
        ? raw.dek
        : "",
  ).slice(0, 420);
  if (heading.length < 10 || subHeading.length < 10) return null;

  let paragraphs: string[] = [];
  if (Array.isArray(raw.paragraphs)) {
    paragraphs = raw.paragraphs
      .filter((value): value is string => typeof value === "string")
      .map((value) => cleanProse(value).slice(0, 6000))
      .filter((value) => value.length >= 25)
      .slice(0, 14);
  } else if (typeof raw.description === "string") {
    paragraphs = raw.description
      .split(/\n{2,}/)
      .map((value) => cleanProse(value).slice(0, 6000))
      .filter((value) => value.length >= 25)
      .slice(0, 14);
  }

  if (paragraphs.length === 0) return null;
  const totalWords = paragraphs.reduce((sum, p) => sum + p.split(/\s+/).filter(Boolean).length, 0);
  if (totalWords < 110) return null;

  return {
    ...(typeof raw.columnistName === "string" ? { columnistName: cleanProse(raw.columnistName) } : {}),
    heading,
    subHeading,
    paragraphs,
  };
}

function ensureNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new BrandingError("timeout", "The revamp was cancelled before it completed.", 499);
  }
}

function safeStage(onStage: RevampInput["onStage"], stage: RevampStage): void {
  try {
    onStage?.(stage);
  } catch {
    // Ignore closed SSE streams.
  }
}

function syntheticScrape(story: NewsStory): ScrapedArticle {
  const summary = story.summary.trim() || `${story.headline}. Reported by ${story.sourceName}.`;
  return {
    url: story.sourceUrl,
    title: story.headline,
    siteName: story.sourceName,
    byline: "",
    excerpt: summary,
    coverImage: story.imageUrl
      ? {
          url: story.imageUrl,
          alt: story.headline,
          caption: "",
          context: summary,
          paragraphIndex: 0,
          role: "cover",
        }
      : null,
    imageCredit: story.imageSourceCredit || story.sourceName,
    images: [],
    sections: [{ heading: "", paragraphs: [summary] }],
    paragraphs: summary
      .split(/(?<=\.)\s+/)
      .filter((sentence) => sentence.length > 20)
      .map((sentence, index) => ({ index, text: sentence })),
    text: `${story.headline}\n\n${summary}`,
    wordCount: summary.split(/\s+/).length,
    extraction: "verified-summary",
  };
}

async function scrapeWithFallback(
  story: NewsStory,
  signal?: AbortSignal,
): Promise<{ article: ScrapedArticle; basis: "full-article" | "summary" }> {
  const summaryWords = story.summary.trim().split(/\s+/).filter(Boolean).length;
  const headlineWords = story.headline.trim().split(/\s+/).filter(Boolean).length;
  const hasUsableSummary =
    summaryWords >= 10 || (headlineWords >= 5 && story.summary.trim().length >= 30);

  try {
    const article = await scrapeNews(story.sourceUrl, signal, story.headline);
    if (article.wordCount >= 60) return { article, basis: "full-article" };
    if (hasUsableSummary) return { article: syntheticScrape(story), basis: "summary" };
    throw new BrandingError(
      "error",
      "That publisher returned too little article text to rewrite safely. Pick another verified story.",
      422,
    );
  } catch (error) {
    if (signal?.aborted) {
      throw new BrandingError("timeout", "The revamp was cancelled before it completed.", 499);
    }
    if (hasUsableSummary) return { article: syntheticScrape(story), basis: "summary" };
    throw error;
  }
}

function buildRewritePrompt(input: {
  story: NewsStory;
  scrape: ScrapedArticle;
  basis: "full-article" | "summary";
  newspaper: NewspaperId;
  language: "en" | "es";
  suggestedColumnist: { name: string; beat: string };
}): string {
  const { story, scrape, basis, newspaper, language, suggestedColumnist } = input;
  const body =
    scrape.sections
      .map((section) => [section.heading, ...section.paragraphs].filter(Boolean).join("\n\n"))
      .join("\n\n")
      .trim() || scrape.text;
  const wordTarget = basis === "full-article" ? "450-750" : "250-380";
  const roster = COLUMNISTS.map((c) => `- ${c.name} (${c.beat})`).join("\n");

  const languageRule =
    language === "es"
      ? [
          "MANDATORY LANGUAGE RULE (SPANISH NEWSPAPER):",
          "- Write the ENTIRE output (heading, subHeading, and every paragraph in paragraphs) 100% in natural, clear, fluent SPANISH tailored for Spanish-speaking inmates in U.S. prisons.",
          "- Even if the source article is in English, translate and adapt all reporting accurately into Spanish. Never mix English paragraphs into the output.",
        ].join("\n")
      : "LANGUAGE: Write in clear, accessible American English suitable for U.S. prison newspaper readers.";

  return [
    `You are the senior editorial columnist desk for a U.S. inmate print newspaper (${newspaper.toUpperCase()} Edition).`,
    "Rewrite the verified source article below as an original, uplifting, informative, copyright-safe print column.",
    "",
    languageRule,
    "",
    "NON-NEGOTIABLE EDITORIAL RULES:",
    "- Preserve 100% of verified facts. Never invent names, numbers, dates, quotes, or legal outcomes.",
    "- Attribute facts cleanly to the original outlet where appropriate (e.g., 'according to NBC News' / 'según NBC News').",
    "- Respect inmate content sensitivity: constructive, informative, grounded, respectful, and evergreen.",
    "- Keep prose clean: NO markdown headings, NO bullets, NO hashtags, NO emojis, NO URLs inside paragraphs, NO bylines inside paragraphs.",
    "",
    "STRICT COLUMNIST RULE:",
    `- Recommended columnist for this story: "${suggestedColumnist.name}" (${suggestedColumnist.beat}).`,
    "- You MUST pick `columnistName` strictly from the approved roster below (or return the recommended columnist). NEVER invent any other columnist name:",
    roster,
    "",
    `SOURCE OUTLET: ${story.sourceName}`,
    `CATEGORY: ${story.category}`,
    `ORIGINAL HEADLINE: ${scrape.title || story.headline}`,
    ...(scrape.publishedAt ? [`PUBLISHED: ${scrape.publishedAt}`] : []),
    `EVIDENCE BASIS: ${basis === "full-article" ? "full publisher article" : "verified summary only"}`,
    "",
    "SOURCE MATERIAL:",
    body.slice(0, 22_000),
    "",
    "Return JSON only matching:",
    "{",
    '  "columnistName": "exact name from approved roster",',
    '  "heading": "fresh, engaging heading <= 120 chars",',
    '  "subHeading": "one-sentence sub heading <= 220 chars",',
    '  "paragraphs": ["paragraph 1", "paragraph 2", "..."]',
    "}",
    "",
    `Write ${wordTarget} words across 4-8 crisp, readable paragraphs.`,
  ].join("\n");
}

const SPANISH_STOPWORDS_RE =
  /\b(el|la|los|las|un|una|unos|unas|de|del|en|que|y|con|por|para|se|su|sus|al|es|son|como|más|sobre|según|entre|pero|también|estados|unidos|esta|este|desde|hacia|durante|fueron|puede|pueden|además|familias|personas|programa|programas|noticias)\b/gi;
const ENGLISH_STOPWORDS_RE =
  /\b(the|and|for|with|from|that|this|which|their|would|could|should|into|after|before|according|have|been|were|was|are|is|about|while|more|over|between|through)\b/gi;
const SPANISH_ACCENTS_RE = /[áéíóúüñ¿¡]/gi;

export function isSpanishRevamp(payload: Pick<RewritePayload, "heading" | "subHeading" | "paragraphs">): boolean {
  const headText = `${payload.heading} ${payload.subHeading}`;
  const bodyText = payload.paragraphs.join(" ");
  const headEs = (headText.match(SPANISH_STOPWORDS_RE)?.length ?? 0) + (headText.match(SPANISH_ACCENTS_RE)?.length ?? 0);
  const headEn = headText.match(ENGLISH_STOPWORDS_RE)?.length ?? 0;
  const bodyEs = (bodyText.match(SPANISH_STOPWORDS_RE)?.length ?? 0) + (bodyText.match(SPANISH_ACCENTS_RE)?.length ?? 0);
  const bodyEn = bodyText.match(ENGLISH_STOPWORDS_RE)?.length ?? 0;

  return bodyEs >= 10 && bodyEs > bodyEn * 1.4 && headEs >= headEn;
}

function buildSpanishTranslationPrompt(
  draft: RewritePayload,
  columnistName: string,
  story: NewsStory,
): string {
  return [
    "CRITICAL SPANISH-LANGUAGE ENFORCEMENT:",
    "The previous draft leaked English text. This revamp belongs strictly in SPANISH NEWSPAPER.",
    "Translate and naturally adapt EVERY field (`heading`, `subHeading`, and ALL items in `paragraphs`) into 100% fluent, neutral U.S. Spanish for Spanish-speaking inmates.",
    "Preserve every fact, number, date, and attribution accurately. Keep `columnistName` strictly equal to `" +
      columnistName +
      "`.",
    `Original outlet: ${story.sourceName}`,
    "",
    "DRAFT TO CONVERT TO 100% SPANISH:",
    JSON.stringify(draft),
    "",
    "Return JSON only matching: { columnistName, heading, subHeading, paragraphs }.",
  ].join("\n");
}

function cleanImageCredit(raw: string | undefined, fallback: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || /news\.google\.com/i.test(trimmed)) return fallback;
  return trimmed;
}

export async function revampNewsStory(input: RevampInput): Promise<RevampArticle> {
  const { chat, story, signal } = input;
  ensureNotAborted(signal);

  const newspaper = normalizeNewspaperId(input.newspaper ?? story.newspaper ?? chat.newspaper);
  const language: "en" | "es" =
    newspaper === "spanish" || story.region.toLowerCase().startsWith("es") ? "es" : "en";

  safeStage(input.onStage, {
    stage: "scrape",
    label: "Scraping original article text and image source metadata…",
  });
  const { article: scrape, basis } = await scrapeWithFallback(story, signal);
  ensureNotAborted(signal);

  safeStage(input.onStage, {
    stage: "scrape",
    label: basis === "full-article" ? "Full article extracted" : "Verified summary extracted",
    detail: `${scrape.wordCount.toLocaleString()} words · Source: ${scrape.siteName || story.sourceName}`,
  });

  const suggestedColumnist = columnistForCategory(
    story.category,
    `${story.headline} ${scrape.title} ${story.summary}${newspaper === "sports" && story.category === "custom" ? " sports athlete" : ""}`,
  );

  safeStage(input.onStage, {
    stage: "rewrite",
    label:
      language === "es"
        ? `Writing Spanish revamp as ${suggestedColumnist.name}…`
        : `Writing editorial revamp as ${suggestedColumnist.name}…`,
  });

  const system =
    "You are a senior prison-newspaper editor. Accuracy and sensitivity outrank everything. " +
    "Only use verified facts from the supplied material and strictly pick a columnist from the provided list.";
  const prompt = buildRewritePrompt({
    story,
    scrape,
    basis,
    newspaper,
    language,
    suggestedColumnist,
  });

  const diagnosePayload = (raw: unknown) => {
    if (!isRecord(raw)) return "Expected a JSON object.";
    if (typeof raw.heading !== "string") return "heading must be a string.";
    if (typeof raw.subHeading !== "string") return "subHeading must be a string.";
    if (!Array.isArray(raw.paragraphs)) return "paragraphs must be a non-empty array of strings.";
    return "The payload needed at least 110 words across clean paragraphs.";
  };

  let rewriteResult = await generateNewsJson<RewritePayload>({
    name: "news editorial revamp",
    system,
    prompt,
    schema: REWRITE_SCHEMA,
    temperature: 0.45,
    maxOutputTokens: 5000,
    parse: normalizeRewrite,
    diagnose: diagnosePayload,
    signal,
    ...(input.deps?.client ? { client: input.deps.client } : {}),
    ...(input.deps?.allowCloudflareFallback !== undefined
      ? { allowCloudflareFallback: input.deps.allowCloudflareFallback }
      : {}),
  });

  ensureNotAborted(signal);

  if (language === "es" && !isSpanishRevamp(rewriteResult.value)) {
    const targetCol =
      (rewriteResult.value.columnistName ? findColumnistByName(rewriteResult.value.columnistName) : undefined) ??
      suggestedColumnist;
    safeStage(input.onStage, {
      stage: "rewrite",
      label: `Enforcing 100% Spanish edition as ${targetCol.name}…`,
    });
    rewriteResult = await generateNewsJson<RewritePayload>({
      name: "news spanish revamp enforcement",
      system:
        "You are a senior U.S. Spanish-language newspaper editor. Translate and adapt every field strictly into natural Spanish with zero English sentences left behind.",
      prompt: buildSpanishTranslationPrompt(rewriteResult.value, targetCol.name, story),
      schema: REWRITE_SCHEMA,
      temperature: 0.2,
      maxOutputTokens: 5000,
      parse: normalizeRewrite,
      diagnose: diagnosePayload,
      signal,
      ...(input.deps?.client ? { client: input.deps.client } : {}),
      ...(input.deps?.allowCloudflareFallback !== undefined
        ? { allowCloudflareFallback: input.deps.allowCloudflareFallback }
        : {}),
    });
    ensureNotAborted(signal);
    if (!isSpanishRevamp(rewriteResult.value)) {
      throw new BrandingError(
        "error",
        "The Spanish Newspaper revamp returned non-Spanish text. Please retry.",
        502,
      );
    }
  }

  const chosenColumnist =
    (rewriteResult.value.columnistName ? findColumnistByName(rewriteResult.value.columnistName) : undefined) ??
    suggestedColumnist;

  const paragraphs = rewriteResult.value.paragraphs;
  const description = paragraphs.join("\n\n");
  const wordCount = description.split(/\s+/).filter(Boolean).length;

  const imageUrl = scrape.coverImage?.url ?? story.imageUrl ?? null;
  const fallbackCredit =
    scrape.siteName && !/news\.google\.com/i.test(scrape.siteName) ? scrape.siteName : story.sourceName;
  const imageCredit = cleanImageCredit(scrape.imageCredit || story.imageSourceCredit || undefined, fallbackCredit);
  const caption = scrape.coverImage?.caption || scrape.coverImage?.alt || undefined;

  const article: RevampArticle = {
    id: `revamp_${randomUUID()}`,
    storyId: story.id,
    newspaper,
    category: story.category,
    region: story.region,
    language,
    columnistName: chosenColumnist.name,
    columnistBeat: chosenColumnist.beat,
    heading: rewriteResult.value.heading,
    subHeading: rewriteResult.value.subHeading,
    description,
    paragraphs,
    imageSource: {
      url: imageUrl,
      credit: imageCredit,
      ...(caption ? { caption } : {}),
      pageUrl: scrape.url || story.sourceUrl,
    },
    originalHeadline: scrape.title || story.headline,
    sourceUrl: story.sourceUrl,
    sourceName: story.sourceName,
    wordCount,
    createdAt: new Date().toISOString(),
    model: rewriteResult.model,
    basis,
  };

  safeStage(input.onStage, {
    stage: "rewrite",
    label: "Editorial revamp complete",
    detail: `${wordCount} words · By ${article.columnistName}`,
  });

  try {
    input.onPreview?.(article);
  } catch {
    // Best-effort preview.
  }

  try {
    const message: NewsChatMessage = {
      id: newNewsMessageId(),
      role: "assistant",
      content: `Revamp ready by ${article.columnistName}: “${article.heading}”.`,
      at: new Date().toISOString(),
      kind: "revamp",
      revampTarget: { storyId: story.id, rank: story.rank, headline: story.headline },
    };
    await mutateNewsChat(chat.id, (current) => ({
      ...current,
      revamps: [article, ...current.revamps.filter((item) => item.id !== article.id)].slice(0, 12),
      messages: [...current.messages, message].slice(-120),
    }));
  } catch {
    console.warn("news.revamp.persist.failed", { story: story.id });
  }

  return article;
}
