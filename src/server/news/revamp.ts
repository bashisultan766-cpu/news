/**
 * News Revamp orchestration.
 *
 * scrape → Gemini editorial rewrite → Gemini multimodal visual analysis →
 * unified image engine (Gemini key pool → Cloudflare fallback) → news-specific
 * asset storage → persisted article.
 *
 * No image client exists here: every visual walks the one provider used by the
 * Branding Studio.
 */

import { randomUUID } from "node:crypto";
import type {
  NewsChatMessage,
  NewsChatSession,
  NewsStory,
  RevampArticle,
  RevampArticlePreview,
  RevampBlock,
  RevampImage,
  RevampStage,
} from "@/lib/news/types";
import { categoryLabel } from "@/lib/news/types";
import { generateBrandImageBatch } from "@/server/brandingStudio/imageProvider";
import { BrandingError } from "@/server/brandingStudio/errors";
import { geminiClient } from "@/server/brandingStudio/geminiClient";
import type { AspectRatio } from "@/lib/brandingStudio/types";
import { newsMaxImages } from "./config";
import { isRecord } from "./normalize";
import { scrapeNews, type ScrapedArticle, type ScrapedImage } from "./researchClient";
import { newNewsMessageId, mutateNewsChat } from "./store";
import { saveNewsAsset } from "./assetStore";
import {
  analyzeEditorialImage,
  fetchEditorialImage,
  isUsableEditorialImage,
  type EditorialAnalysis,
  type EditorialImage,
} from "./vision";

type RewriteSection = { heading: string; paragraphs: string[] };
type RewritePayload = { headline: string; dek: string; sections: RewriteSection[] };

export type RevampInput = {
  chat: NewsChatSession;
  story: NewsStory;
  signal?: AbortSignal;
  onStage?: (stage: RevampStage) => void;
  onPreview?: (preview: RevampArticlePreview) => void;
};

const REWRITE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    headline: { type: "STRING" },
    dek: { type: "STRING" },
    sections: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          heading: { type: "STRING" },
          paragraphs: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["heading", "paragraphs"],
      },
    },
  },
  required: ["headline", "dek", "sections"],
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
  const headline = cleanProse(typeof raw.headline === "string" ? raw.headline : "").slice(0, 220);
  const dek = cleanProse(typeof raw.dek === "string" ? raw.dek : "").slice(0, 420);
  if (headline.length < 12 || dek.length < 12) return null;

  if (!Array.isArray(raw.sections)) return null;
  const sections: RewriteSection[] = [];
  for (const entry of raw.sections) {
    if (!isRecord(entry)) continue;
    const heading = cleanProse(typeof entry.heading === "string" ? entry.heading : "").slice(0, 180);
    if (!Array.isArray(entry.paragraphs)) continue;
    const paragraphs = entry.paragraphs
      .filter((value): value is string => typeof value === "string")
      .map((value) => cleanProse(value).slice(0, 6000))
      .filter((value) => value.length >= 30)
      .slice(0, 12);
    if (paragraphs.length === 0) continue;
    sections.push({ heading, paragraphs });
    if (sections.length >= 8) break;
  }
  if (sections.length === 0) return null;
  const totalWords = sections.reduce(
    (count, section) => count + section.paragraphs.reduce((sum, paragraph) => sum + paragraph.split(/\s+/).length, 0),
    0,
  );
  if (totalWords < 140) return null;
  return { headline, dek, sections };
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
    // A closed SSE stream must never abort a server-side generation.
  }
}

async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        results[index] = await run(items[index]!, index);
      }
    }),
  );
  return results;
}

function syntheticScrape(story: NewsStory): ScrapedArticle {
  const summary = story.summary.trim() || `${story.headline}. Reported by ${story.sourceName}.`;
  return {
    url: story.sourceUrl,
    title: story.headline,
    siteName: story.sourceName,
    byline: "",
    excerpt: summary,
    coverImage: null,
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
  try {
    const article = await scrapeNews(story.sourceUrl, signal, story.headline);
    if (article.wordCount >= 80) return { article, basis: "full-article" };
    if (story.summary.split(/\s+/).length < 30) {
      throw new BrandingError(
        "error",
        "That publisher returned too little article text to rewrite safely. Pick another verified story.",
        422,
      );
    }
    return { article: syntheticScrape(story), basis: "summary" };
  } catch (error) {
    if (signal?.aborted) {
      throw new BrandingError("timeout", "The revamp was cancelled before it completed.", 499);
    }
    if (story.summary.split(/\s+/).length < 30) throw error;
    return { article: syntheticScrape(story), basis: "summary" };
  }
}

type SelectedSource = {
  role: "cover" | "inline";
  source: ScrapedImage | null;
  index: number;
};

function selectSources(scrape: ScrapedArticle, story: NewsStory, max: number): SelectedSource[] {
  const seen = new Set<string>();
  const images: ScrapedImage[] = [];
  for (const image of [scrape.coverImage, ...scrape.images]) {
    if (!image || seen.has(image.url)) continue;
    seen.add(image.url);
    images.push(image);
  }

  if (images.length === 0) {
    // No usable originals: create one cover and one contextual inline visual
    // from the verified reporting, still fully generated and downloadable.
    return [
      { role: "cover", source: null, index: 0 },
      { role: "inline", source: null, index: 1 },
    ];
  }

  const cover = images.find((image) => image.role === "cover") ?? images[0]!;
  const rest = images
    .filter((image) => image.url !== cover.url)
    .sort((left, right) => (left.paragraphIndex ?? 99) - (right.paragraphIndex ?? 99));
  const ordered = [cover, ...rest].slice(0, Math.max(1, Math.min(max, images.length)));
  return ordered.map((source, index) => ({
    role: index === 0 ? "cover" : "inline",
    source,
    index,
  }));
}

function buildRewritePrompt(
  story: NewsStory,
  scrape: ScrapedArticle,
  basis: "full-article" | "summary",
): string {
  const body =
    scrape.sections
      .map((section) => [section.heading, ...section.paragraphs].filter(Boolean).join("\n\n"))
      .join("\n\n")
      .trim() || scrape.text;
  const wordTarget = basis === "full-article" ? "650-900" : "320-480";
  return [
    "You are a senior international news editor writing for a premium digital magazine.",
    "Rewrite the source material below as a fresh, engaging, copyright-safe editorial article.",
    "",
    "NON-NEGOTIABLE EDITORIAL RULES:",
    "- Preserve 100% of the verified facts. Never invent a name, number, quote, motive, date or causal claim.",
    "- Attribute claims to the original reporting where the source does: keep phrasing such as 'according to Reuters' or 'police said'.",
    "- Do not imply independent reporting, eyewitness access or an interview that did not happen.",
    "- Do not add opinion presented as fact. Analysis must be clearly grounded in the source.",
    "- Do not copy long passages. The result must be an original editorial rewrite, not a paraphrase chain.",
    "- No markdown, no bullets, no hashtags, no emoji, no byline inside a paragraph.",
    "",
    `SOURCE OUTLET: ${story.sourceName}`,
    `ORIGINAL HEADLINE: ${scrape.title || story.headline}`,
    ...(scrape.publishedAt ? [`PUBLISHED: ${scrape.publishedAt}`] : []),
    `VERIFIED CROSS-SOURCE BADGE: ${story.verification.badge}`,
    `EVIDENCE BASIS: ${basis === "full-article" ? "full publisher article" : "publisher did not expose full text; verified summary only"}`,
    "",
    "SOURCE MATERIAL:",
    body.slice(0, 22_000),
    "",
    "Return JSON only:",
    "{",
    `  "headline": "fresh, accurate, <= 120 characters",`,
    `  "dek": "one-sentence standfirst, <= 240 characters",`,
    `  "sections": [`,
    `    { "heading": "short section heading", "paragraphs": ["paragraph", "paragraph"] }`,
    "  ]",
    "}",
    "",
    `Write ${wordTarget} words across 3-6 sections and 7-14 concise paragraphs.`,
    "The first section must lead with the most consequential verified development.",
    "Keep every paragraph self-contained and factually traceable to the source material.",
  ].join("\n");
}

const MAX_KEY_IMAGES = 3;
const IMAGE_TIMEOUT_MS = 25_000;
const REFERENCE_EDITORIAL_PROMPT =
  "Generate a fresh, copyright-safe editorial press photograph using the attached reference image. " +
  "Strictly preserve the exact facial identity, likeness, hair, expression, and team jersey/clothing of the " +
  "person(s) in the reference image. Re-compose the scene from a slightly shifted 3/4 camera angle with updated " +
  "press-room or stadium lighting, clean unbranded microphones (no copyrighted TV logos or agency watermarks), " +
  "natural DSLR skin pores, and shallow depth of field. Microphones must be plain black foam with no visible brand " +
  "marks or station text. " +
  "If the reference contains no identifiable people, do not invent people or jerseys; preserve the exact vehicle, " +
  "architecture, crowd and journalistic scene instead.";

type RenderedImage = {
  image: RevampImage;
  prompt: string;
};

type VisualPlan = {
  selection: SelectedSource;
  analysis: EditorialAnalysis;
  reference: EditorialImage | null;
};

async function loadReferences(
  selected: SelectedSource[],
  signal?: AbortSignal,
): Promise<{ references: (EditorialImage | null)[]; errors: string[] }> {
  const settled = await Promise.allSettled(
    selected.map((selection) =>
      selection.source ? fetchEditorialImage(selection.source.url, signal) : Promise.resolve(null),
    ),
  );
  const references: (EditorialImage | null)[] = [];
  const errors: string[] = [];

  settled.forEach((outcome, index) => {
    if (outcome.status === "rejected") {
      references.push(null);
      errors.push(`Original visual ${index + 1} could not be downloaded; its prompt was derived from article context.`);
      return;
    }
    const image = outcome.value;
    if (!image) {
      references.push(null);
      return;
    }
    if (!isUsableEditorialImage(image)) {
      references.push(null);
      errors.push(`Original visual ${index + 1} was a ${image.width}×${image.height} pixel icon and was skipped.`);
      return;
    }
    references.push(image);
  });

  return { references, errors };
}

async function renderVisuals(
  plans: VisualPlan[],
  input: RevampInput,
): Promise<{ rendered: RenderedImage[]; errors: string[] }> {
  const inputs = plans.map(({ analysis, reference }) => ({
    prompt: reference ? `${REFERENCE_EDITORIAL_PROMPT}\n\nSCENE DIRECTION: ${analysis.prompt}` : analysis.prompt,
    aspectRatio: "16:9" as AspectRatio,
    ...(reference
      ? {
          referenceImage: {
            base64: Buffer.from(reference.bytes).toString("base64"),
            mimeType: reference.mime,
          },
        }
      : {}),
  }));
  safeStage(input.onStage, {
    stage: "render",
    label: `Rendering ${inputs.length} revamped visual${inputs.length === 1 ? "" : "s"} through the unified image engine…`,
    total: inputs.length,
    completed: 0,
  });

  const batch = await generateBrandImageBatch(inputs, {
    concurrency: 3,
    timeoutMs: IMAGE_TIMEOUT_MS,
    ...(input.signal ? { signal: input.signal } : {}),
  });

  const rendered: RenderedImage[] = [];
  const errors: string[] = [];

  for (let index = 0; index < inputs.length; index += 1) {
    const output = batch.outputs[index];
    const plan = plans[index];
    if (!plan) continue;
    const { selection, analysis } = plan;
    if (!output) {
      errors.push(`Visual ${index + 1} could not be rendered; the article kept the rest of its visuals.`);
      continue;
    }

    const source = selection.source;
    try {
      const asset = await saveNewsAsset(output.bytes, output.mime, {
        role: selection.role,
        storyId: input.story.id,
        prompt: analysis.prompt,
        label: `${input.story.headline.slice(0, 90)} — ${selection.role}`,
        alt:
          source?.alt ||
          analysis.vision?.subjects ||
          `${selection.role === "cover" ? "Cover" : "Editorial"} visual for ${input.story.headline}`,
      });
      rendered.push({
        prompt: analysis.prompt,
        image: {
          id: asset.id,
          url: asset.url,
          role: selection.role,
          index: selection.index,
          alt:
            source?.alt ||
            analysis.vision?.subjects ||
            `${selection.role === "cover" ? "Revamped cover" : "Generated editorial visual"} for ${input.story.headline}`,
          caption: source?.caption || source?.alt || undefined,
          prompt: analysis.prompt,
          ...(source
            ? {
                original: {
                  url: source.url,
                  ...(source.alt ? { alt: source.alt } : {}),
                  ...(source.context ? { context: source.context } : {}),
                },
              }
            : {}),
          ...(analysis.vision ? { vision: analysis.vision } : {}),
        },
      });
    } catch {
      errors.push(`Visual ${index + 1} was generated but could not be saved.`);
    }
  }

  if (rendered.length === 0) {
    const reasons = batch.errors.filter(Boolean);
    if (reasons.length > 0 && reasons.every((reason) => /quota|exhaust|rate limit|unavailable/i.test(reason))) {
      throw new BrandingError(
        "quota",
        "Every configured image key and account is out of quota. No placeholder was created — retry after the allocation resets.",
        429,
      );
    }
    if (reasons.length > 0 && reasons.every((reason) => /auth|credential|unauthenticated/i.test(reason))) {
      throw new BrandingError(
        "auth",
        "The image provider rejected its credentials. No placeholder was created.",
        401,
      );
    }
    throw new BrandingError(
      "error",
      "No revamped visual could be generated. The original story was not modified.",
      502,
    );
  }

  return { rendered, errors };
}

function contentBlocks(sections: RewriteSection[]): { blocks: RevampBlock[]; paragraphCount: number } {
  const blocks: RevampBlock[] = [];
  let paragraphCount = 0;
  for (const section of sections) {
    if (section.heading) blocks.push({ type: "heading", text: section.heading });
    for (const paragraph of section.paragraphs) {
      blocks.push({ type: "paragraph", text: paragraph });
      paragraphCount += 1;
    }
  }
  return { blocks, paragraphCount };
}

function insertInlineImages(
  content: RevampBlock[],
  paragraphCount: number,
  images: RevampImage[],
): RevampBlock[] {
  if (images.length === 0) return content;
  if (paragraphCount === 0) {
    return [
      ...content,
      ...images.map((image) => ({
        type: "image" as const,
        imageId: image.id,
        afterParagraph: 0,
        ...(image.caption ? { caption: image.caption } : {}),
      })),
    ];
  }

  const placements = new Map<number, RevampImage[]>();
  images.forEach((image, index) => {
    const after = Math.min(
      paragraphCount - 1,
      Math.max(0, Math.floor(((index + 1) * paragraphCount) / (images.length + 1)) - 1),
    );
    const bucket = placements.get(after) ?? [];
    bucket.push(image);
    placements.set(after, bucket);
  });

  const result: RevampBlock[] = [];
  let paragraphIndex = -1;
  for (const block of content) {
    result.push(block);
    if (block.type !== "paragraph") continue;
    paragraphIndex += 1;
    for (const image of placements.get(paragraphIndex) ?? []) {
      result.push({
        type: "image",
        imageId: image.id,
        afterParagraph: paragraphIndex,
        ...(image.caption ? { caption: image.caption } : {}),
      });
    }
  }
  return result;
}

export async function revampNewsStory(input: RevampInput): Promise<RevampArticle> {
  const { chat, story, signal } = input;
  ensureNotAborted(signal);

  safeStage(input.onStage, {
    stage: "scrape",
    label: "Pulling the verified article and its original visual set…",
  });
  const { article: scrape, basis } = await scrapeWithFallback(story, signal);
  ensureNotAborted(signal);

  safeStage(input.onStage, {
    stage: "scrape",
    label: basis === "full-article" ? "Article extracted" : "Verified summary extracted",
    detail:
      basis === "full-article"
        ? `${scrape.wordCount.toLocaleString()} words · ${scrape.images.length} original visual${scrape.images.length === 1 ? "" : "s"}`
        : "The publisher did not expose full text; the verified summary is the evidence basis.",
  });

  const selected = selectSources(scrape, story, Math.min(newsMaxImages(), MAX_KEY_IMAGES));
  const context = scrape.excerpt || story.summary;

  safeStage(input.onStage, {
    stage: "rewrite",
    label: "Rewriting the headline and full article with Gemini…",
  });
  safeStage(input.onStage, {
    stage: "vision",
    label: "Reading camera angle, light, composition and mood in each original visual…",
    total: selected.length,
  });

  const articleId = `revamp_${randomUUID()}`;
  const createdAt = new Date().toISOString();
  const fetchErrors: string[] = [];

  // Visuals and the editorial rewrite start together. Image bytes are fetched
  // once, then reused for both vision analysis and reference-guided rendering.
  const visualsPromise = (async () => {
    const { references, errors: referenceErrors } = await loadReferences(selected, signal);
    fetchErrors.push(...referenceErrors);
    ensureNotAborted(signal);

    const analyses = await mapLimit(selected, 3, (source, index) =>
      analyzeEditorialImage(
        {
          ...(references[index] ? { image: references[index] } : {}),
          ...(source.source?.alt ? { alt: source.source.alt } : {}),
          ...(source.source?.caption ? { caption: source.source.caption } : {}),
          context: source.source?.context || source.source?.caption || context || story.summary,
          role: source.role,
          storyHeadline: story.headline,
          storySummary: story.summary,
          categoryLabel: categoryLabel(story.category),
          index: source.index,
        },
        signal,
      ),
    );
    ensureNotAborted(signal);

    const analysisErrors = analyses.flatMap((analysis) => (analysis.error ? [analysis.error] : []));
    const plans: VisualPlan[] = analyses.map((analysis, index) => ({
      selection: selected[index]!,
      analysis,
      reference: references[index] ?? null,
    }));

    safeStage(input.onStage, {
      stage: "vision",
      label: "Visual direction engineered",
      detail: `${analyses.length} rights-safe 16:9 prompt${analyses.length === 1 ? "" : "s"} ready`,
      total: analyses.length,
      completed: analyses.length,
    });

    const rendered = await renderVisuals(plans, input);
    return { ...rendered, analysisErrors };
  })().then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

  const rewritePromise = geminiClient
    .json<RewritePayload>({
      name: "news editorial rewrite",
      system:
        "You are a rigorous, elegant newsroom editor. Accuracy outranks style. " +
        "You rewrite only from supplied verified material and never invent facts, quotes or access.",
      prompt: buildRewritePrompt(story, scrape, basis),
      schema: REWRITE_SCHEMA,
      temperature: 0.55,
      maxOutputTokens: 6000,
      parse: normalizeRewrite,
      diagnose: (raw) => {
        if (!isRecord(raw)) return "Expected a JSON object.";
        if (typeof raw.headline !== "string") return "headline must be a string.";
        if (typeof raw.dek !== "string") return "dek must be a string.";
        if (!Array.isArray(raw.sections)) return "sections must be an array.";
        return "The payload did not contain 140+ words of clean paragraphs across at least one section.";
      },
    })
    .then((rewrite) => {
      const { blocks, paragraphCount } = contentBlocks(rewrite.value.sections);
      const wordCount = blocks.reduce(
        (count, block) => count + (block.type === "image" ? 0 : block.text.split(/\s+/).filter(Boolean).length),
        0,
      );
      const preview: RevampArticlePreview = {
        id: articleId,
        storyId: story.id,
        headline: rewrite.value.headline,
        dek: rewrite.value.dek,
        byline: `Adapted from ${story.sourceName} reporting`,
        originalHeadline: scrape.title || story.headline,
        sourceUrl: story.sourceUrl,
        sourceName: story.sourceName,
        category: story.category,
        region: story.region,
        blocks,
        images: [],
        wordCount,
        createdAt,
        model: rewrite.model,
        basis,
        imageErrors: [...fetchErrors],
      };

      safeStage(input.onStage, {
        stage: "rewrite",
        label: "Editorial rewrite complete",
        detail: `${wordCount} words · ${rewrite.value.sections.length} sections`,
      });
      try {
        input.onPreview?.(preview);
      } catch {
        // Preview frames are best-effort; never fail the generation for a closed stream.
      }
      return { blocks, paragraphCount, preview };
    });

  const [text, visualOutcome] = await Promise.all([rewritePromise, visualsPromise]);
  if (!visualOutcome.ok) throw visualOutcome.error;
  ensureNotAborted(signal);

  const { blocks: content, paragraphCount, preview } = text;
  const { rendered, errors, analysisErrors } = visualOutcome.value;

  const cover = rendered.find((item) => item.image.role === "cover")?.image ?? rendered[0]!.image;
  const inlineImages = rendered.map((item) => item.image).filter((image) => image.id !== cover.id);
  const blocks = insertInlineImages(content, paragraphCount, inlineImages);
  const allImages = rendered.map((item) => item.image);

  const article: RevampArticle = {
    ...preview,
    blocks,
    cover,
    images: allImages,
    imageErrors: [...new Set([...fetchErrors, ...analysisErrors, ...errors])].slice(0, 8),
  };

  try {
    const message: NewsChatMessage = {
      id: newNewsMessageId(),
      role: "assistant",
      content: `Revamp ready: “${article.headline}”. The cover and ${Math.max(0, allImages.length - 1)} inline visual${
        allImages.length - 1 === 1 ? "" : "s"
      } are in the studio.`,
      at: new Date().toISOString(),
      kind: "revamp",
      revampTarget: { storyId: story.id, rank: story.rank, headline: story.headline },
    };
    await mutateNewsChat(chat.id, (current) => ({
      ...current,
      revamps: [article, ...current.revamps.filter((item) => item.id !== article.id)].slice(0, 6),
      messages: [...current.messages, message].slice(-120),
    }));
  } catch {
    // The article is complete and downloadable even if persistence fails.
    console.warn("news.revamp.persist.failed", { story: story.id });
  }

  return article;
}
