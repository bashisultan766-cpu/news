/**
 * Conversational brain for the News Revamp Agent.
 *
 * Every message is routed through Gemini with the full session history and the
 * stories currently on screen. Four natural modes are distinguished:
 * conversational chat, grounded Q&A about loaded stories, fresh news research
 * with an exact requested count, and a full article + multi-image revamp.
 *
 * Gemini is a decision layer, not a source of news facts: research always goes
 * to the FastAPI engine, and Q&A is grounded only in data already in the
 * session. A short timeout and a deterministic fallback keep the chat usable
 * when the model is temporarily unavailable.
 */

import type {
  NewsChatMessage,
  NewsStory,
  RevampArticle,
} from "@/lib/news/types";
import { NEWS_CATEGORIES, type NewsCategory } from "@/lib/news/types";
import { geminiClient, type GeminiClient } from "@/server/brandingStudio/geminiClient";

const CLASSIFY_TIMEOUT_MS = 12_000;

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  global: ["global", "world", "international", "worldwide", "foreign"],
  "white-americans": [
    "white American", "white Americans", "US demographics", "demographics",
    "white working class", "American demographics",
  ],
  arab: ["Arab", "Arabic", "Middle East", "Gulf", "MENA", "Saudi", "Palestine", "Israel"],
  "african-black": [
    "African American", "black community", "black America", "Africa",
    "African", "diaspora",
  ],
  "spanish-latino": ["Spanish", "Hispanic", "Latino", "Latina", "Latin America", "español"],
  "urban-culture": ["urban", "street culture", "hip hop", "city culture", "youth culture"],
  "us-sports": [
    "sport", "sports", "NFL", "NBA", "MLB", "NHL", "ESPN", "basketball",
    "baseball", "hockey", "American football", "cricket",
  ],
};

export type NewsIntent =
  | { kind: "chat"; reply: string }
  | { kind: "qa"; reply: string }
  | {
      kind: "search";
      category: string;
      categoryLabel: string;
      region: string;
      language: string;
      query?: string;
      limit: number;
    }
  | { kind: "revamp"; rank: number; reply?: string };

export type NewsChatContext = {
  message: string;
  category: string;
  region: string;
  language?: string;
  messages: readonly NewsChatMessage[];
  stories: readonly NewsStory[];
  revamps?: readonly RevampArticle[];
};

export type ClassifyDeps = { client?: GeminiClient };

const MODE_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    mode: {
      type: "STRING",
      enum: ["conversational_chat", "contextual_qa", "news_research", "revamp_story"],
    },
    reply: { type: "STRING" },
    category: { type: "STRING" },
    topic: { type: "STRING" },
    limit: { type: "NUMBER" },
    region: { type: "STRING" },
    language: { type: "STRING" },
    rank: { type: "NUMBER" },
  },
  required: ["mode"],
};

const CATEGORY_IDS = NEWS_CATEGORIES.map((item) => item.id);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function resolveCategory(value: string, fallback: string): NewsCategory {
  const lowered = value.toLowerCase().trim();
  return NEWS_CATEGORIES.find((item) => item.id === lowered)
    ?? NEWS_CATEGORIES.find((item) => CATEGORY_KEYWORDS[item.id]?.some((keyword) => lowered.includes(keyword.toLowerCase())))
    ?? NEWS_CATEGORIES.find((item) => item.id === fallback)
    ?? NEWS_CATEGORIES[0]!;
}

/** Last user message in the window that actually names a news desk. */
function categoryFromHistory(messages: readonly NewsChatMessage[]): NewsCategory | null {
  for (const message of [...messages].reverse()) {
    if (message.role !== "user") continue;
    const lowered = message.content.toLowerCase();
    const found = NEWS_CATEGORIES.find((item) =>
      (CATEGORY_KEYWORDS[item.id] ?? []).some((keyword) => lowered.includes(keyword.toLowerCase())),
    );
    if (found) return found;
    if (/\bwhite americans?\b|\bus demographics\b|\bwhite working class\b/i.test(message.content)) {
      return NEWS_CATEGORIES.find((item) => item.id === "white-americans") ?? null;
    }
  }
  return null;
}

/** Short edits/repeats that reference the conversation instead of a new topic. */
function isContextFollowUp(message: string): boolean {
  if (NEWS_CATEGORIES.some((item) =>
    (CATEGORY_KEYWORDS[item.id] ?? []).some((keyword) => message.toLowerCase().includes(keyword.toLowerCase())),
  )) return false;
  return /\b(according to my demands|rest of them|the rest|same (?:topic|desk|category|news)|send more|show more|give me more|more of them|again|verified or non[- ]?verified|tags)\b/i.test(message)
    || message.trim().split(/\s+/).length <= 4;
}

function countFromHistory(messages: readonly NewsChatMessage[]): number | null {
  for (const message of [...messages].reverse()) {
    const match = /\b(\d{1,2})\b/.exec(message.content);
    if (match) return clampCount(match[1]);
  }
  return null;
}

function normalisedRegion(value: string, fallback: string): string {
  return /^[a-z]{2}-[a-z]{2}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function normalisedLanguage(value: string, fallback: string): string {
  return /^[a-z]{2,5}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function clampCount(value: unknown): number {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(25, parsed)) : 5;
}

function clampRank(value: unknown): number {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(25, parsed)) : 1;
}

function historyDigest(messages: readonly NewsChatMessage[]): string {
  return messages.slice(-6).map((message) => {
    const role = message.role === "user" ? "User" : "Editor";
    return `${role}: ${clean(message.content, 500)}`;
  }).join("\n") || "(no previous messages)";
}

function storiesDigest(stories: readonly NewsStory[]): string {
  if (stories.length === 0) return "(no stories are loaded in this session)";
  return stories.map((story) => [
    `#${story.rank} ${story.headline}`,
    `Summary: ${clean(story.summary, 360)}`,
    `Published: ${story.publishedLabel ?? story.publishedAt ?? "unknown"}`,
    `Verification: ${story.verification.badge}`,
    `Source: ${story.sourceName} — ${story.sourceUrl}`,
  ].join("\n")).join("\n\n");
}

function revampDigest(revamps: readonly RevampArticle[]): string {
  if (revamps.length === 0) return "";
  return revamps.slice(0, 2).map((article) => {
    const body = article.blocks
      .filter((block) => block.type === "paragraph" || block.type === "heading")
      .map((block) => ("text" in block ? block.text : ""))
      .join(" ")
      .slice(0, 1600);
    return `Revamped article: ${article.headline}\n${body}`;
  }).join("\n\n");
}

function buildPrompt(input: NewsChatContext): string {
  const categories = NEWS_CATEGORIES.map((item) => `${item.id} (${item.label})`).join(", ");
  return [
    "You are the conversational brain of a world-class newsroom assistant. Classify the user's LATEST message and, for text modes, write the reply yourself.",
    "Reply in the SAME language and register as the user, including Urdu or Roman Urdu. Be warm, concise and genuinely useful — like a senior editor chatting with a colleague, never a robotic menu.",
    "",
    "MODES:",
    "1. conversational_chat — greetings, small talk, capability questions, general advice. No search, no news claims. Set reply to a natural short answer.",
    "2. contextual_qa — a question about the stories already on screen (freshness, detail on #N, comparisons, why #N matters). Answer ONLY from the supplied session data; cite ranks, badges and publication times. No search.",
    "3. news_research — the user wants news stories. Extract the EXACT requested count as a number 1-25 (words like five, ten, twelve, fifteen, twenty are valid); default to 5 when no count is given. Extract the true topic/region regardless of phrasing. Set category to one of: " + categories + ", or 'custom' for any other topic. Put the precise topic in topic. Never reuse a previous category when a new topic is stated.",
    "4. revamp_story — the user wants a story rebuilt with a rewritten article and generated images. Extract rank from '#N', ordinals like 'second', or 'story N'. Set rank accordingly.",
    "",
    "SMART MEMORY: short follow-ups such as 'send me according to my demands with verified or non-verified tags', 'give me the rest of them', 'show more', or a bare count MUST inherit the active topic/category, region and language from RECENT CONVERSATION and STORIES CURRENTLY ON SCREEN. Do not search the literal follow-up sentence. Only switch topics when the latest message states a new, explicit topic.",
    "",
    "HONESTY: never invent headlines, dates or facts outside the supplied data. For contextual_qa, if the data is insufficient, say so plainly and offer to research it.",
    "",
    `CURRENT SESSION CATEGORY: ${input.category}`,
    `CURRENT REGION: ${input.region}`,
    "RECENT CONVERSATION:",
    historyDigest(input.messages),
    "",
    "STORIES CURRENTLY ON SCREEN:",
    storiesDigest(input.stories),
    "",
    "ALREADY GENERATED ARTICLE TEXT (may be used for deeper Q&A):",
    revampDigest(input.revamps ?? []) || "(none)",
    "",
    `LATEST USER MESSAGE: ${input.message}`,
    "",
    "Return JSON only, matching the schema. For conversational_chat and contextual_qa, include a polished reply. For news_research and revamp_story, a short reply is optional.",
  ].join("\n");
}

function fallback(mode: "chat" | "qa", message: string): { kind: "chat" | "qa"; reply: string } {
  const lower = message.toLowerCase();
  if (/kaise ho|kya haal|kese ho/.test(lower)) {
    return {
      kind: "chat",
      reply: "Wa alaikum salam! Main theek hoon, shukriya. Aap kya news dekhna chahte hain? Koi topic bata dijiye — 1 se 25 tak stories la sakta hoon, ya screen wali kisi story ke baare mein poochhiye.",
    };
  }
  if (/^(salam|assalam|assalamualaikum)/.test(lower.trim())) {
    return {
      kind: "chat",
      reply: "Wa alaikum salam! Main aapka newsroom editor hoon. Koi topic ya story batayiye.",
    };
  }
  if (/^(hi|hello|hey|good (morning|evening))\b/.test(lower.trim())) {
    return {
      kind: "chat",
      reply: "Hello! I'm your newsroom editor. Ask me about the stories on screen, request a fresh brief on any topic, or tell me which story to revamp.",
    };
  }
  return {
    kind: mode,
    reply: mode === "qa"
      ? "I can only answer from the stories already in this session. The details here aren't enough for a confident answer — tell me which story you mean, or ask me to research it freshly."
      : "I'm here as your newsroom editor. Ask for a topic with any count from 1 to 25, ask a question about the stories on screen, or say which story to revamp.",
  };
}

function groundedFreshnessReply(stories: readonly NewsStory[]): string {
  const dated = stories.filter((story) => story.publishedLabel || story.publishedAt).slice(0, 6);
  if (dated.length === 0) {
    return "I don't have publication timestamps for the stories in this session, so I can't honestly confirm how fresh they are. Ask me to research the topic again.";
  }
  const lines = dated.map((story) => `#${story.rank} — ${story.publishedLabel ?? story.publishedAt}`);
  return `Yes — these are current. ${lines.join("; ")}. ${stories[0]?.verification.badge ?? "Verification details are shown on each card."} All times come from the source feeds, not from me.`;
}

/** Deterministic safety net used when Gemini is unavailable or returns junk. */
export function parseNewsIntent(
  message: string,
  fallbackCategory: { category: string; region: string },
  stories: readonly NewsStory[] = [],
): NewsIntent {
  const lowered = message.toLowerCase();
  const countMatch = /\b(\d{1,2})\b/.exec(message)
    ?? /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[- ]?one|twenty[- ]?two|twenty[- ]?three|twenty[- ]?four|twenty[- ]?five)\b/i.exec(message);
  const wordCounts: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
    nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
    fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, "twenty-one": 21, "twenty two": 22, "twenty-three": 23,
    "twenty four": 24, "twenty-five": 25,
  };
  const limit = countMatch
    ? clampCount(wordCounts[countMatch[1]!.toLowerCase()] ?? countMatch[1])
    : 5;

  if (/\brevamp\b|\brewrite\b|\bmake images?\b/i.test(lowered)) {
    const ordinals: Record<string, number> = {
      first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
      seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11,
      twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
      sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
      twentieth: 20,
    };
    const ordinalMatch = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\b/i.exec(message);
    const rankMatch = ordinalMatch
      ? [ordinalMatch[0], String(ordinals[ordinalMatch[1]!.toLowerCase()] ?? 1)]
      : /#\s*(\d{1,2})/i.exec(message)
        ?? /\b(?:story|article|news|number|no\.?)\s*#?\s*(\d{1,2})/i.exec(message)
        ?? /\b(\d{1,2})(?:st|nd|rd|th)\b/i.exec(message);
    return { kind: "revamp", rank: clampRank(rankMatch?.[1] ?? 1) };
  }

  if (/^\s*(hi|hello|hey|salam|assalam|thanks|thank you)\b/i.test(message)) {
    return fallback("chat", message);
  }

  // Grounded follow-ups are questions about the stories already on screen.
  // The deterministic net must never turn them into a redundant new search.
  const asksQuestion = /\b(are|is|do|does|did|what|why|how|can|could|which|tell me|compare|explain)\b/i.test(message);
  const refersToStories = /\b(these|this|those|story|stories|news|first|second|third|fourth|fifth|it)\b|#\s*\d+/i.test(message);
  if (asksQuestion && refersToStories) {
    return { kind: "qa", reply: stories.length ? groundedFreshnessReply(stories) : fallback("qa", message).reply };
  }

  const category = resolveCategory(message, fallbackCategory.category);
  const matchedCategory = NEWS_CATEGORIES.some((entry) =>
    (CATEGORY_KEYWORDS[entry.id] ?? []).some((keyword) => lowered.includes(keyword.toLowerCase())),
  );
  const custom = lowered.replace(/\b(?:get|give|show|find|fetch|research|pull|send)\s+(?:me|us)\b/gi, " ")
    .replace(/\b(?:today'?s?|latest|current|top|headlines?|stories|story|news|please|about|on|for me)\b/gi, " ")
    .replace(/\b(?:according|to|my|demands?|tags?|verified|non[- ]?verified|unverified|the|rest|them|more|same)\b/gi, " ")
    .replace(/\d{1,2}/g, " ")
    .replace(/[?!/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // A follow-up with no new topic keeps the conversation's active desk instead
  // of turning words like "according to my demands" into a literal query.
  const keepActive = !matchedCategory && custom.length < 3;
  const resolved = keepActive ? resolveCategory("", fallbackCategory.category) : category;

  return {
    kind: "search",
    category: keepActive ? resolved.id : matchedCategory ? category.id : "custom",
    categoryLabel: keepActive ? resolved.label : matchedCategory ? category.label : "Custom research",
    region: keepActive ? resolved.region : matchedCategory ? category.region : fallbackCategory.region,
    language: keepActive ? resolved.language : matchedCategory ? category.language : "en",
    ...(matchedCategory || keepActive ? {} : { query: custom.slice(0, 240) }),
    limit,
  };
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Intent classification timed out.")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Classify one message with full conversational and on-screen context. */
export async function classifyNewsIntent(
  input: NewsChatContext,
  deps: ClassifyDeps = {},
): Promise<NewsIntent> {
  const client = deps.client ?? geminiClient;
  try {
    const result = await withTimeout(client.json<Record<string, unknown>>({
      name: "news intent",
      system:
        "You are a precise newsroom intent router. You never invent facts. " +
        "For text modes you write the answer yourself from supplied session data. Return JSON only.",
      prompt: buildPrompt(input),
      schema: MODE_SCHEMA,
      temperature: 0.25,
      maxOutputTokens: 1800,
      parse: (raw) => asRecord(raw) ?? null,
    }), CLASSIFY_TIMEOUT_MS);

    const row = result.value;
    const mode = clean(row.mode, 40);
    const reply = clean(row.reply, 1400);

    // Gemini occasionally re-reads a short follow-up as a literal query. The
    // conversation wins: inherit its desk and count when no new topic is named.
    if (mode === "news_research" && isContextFollowUp(input.message)) {
      const inherited = categoryFromHistory(input.messages)
        ?? (input.stories[0]?.category ? resolveCategory(input.stories[0].category, input.category) : resolveCategory("", input.category));
      return {
        kind: "search",
        category: inherited.id,
        categoryLabel: inherited.label,
        region: input.region,
        language: input.language ?? inherited.language,
        limit: countFromHistory(input.messages) ?? clampCount(row.limit ?? 5),
      };
    }

    if (mode === "conversational_chat" || mode === "contextual_qa") {
      const isChat = mode === "conversational_chat";
      return {
        kind: isChat ? "chat" : "qa",
        reply: reply || (isChat
          ? fallback("chat", input.message).reply
          : input.stories.length ? groundedFreshnessReply(input.stories) : fallback("qa", input.message).reply),
      };
    }

    if (mode === "revamp_story") {
      return { kind: "revamp", rank: clampRank(row.rank) };
    }

    if (mode === "news_research") {
      const topic = clean(row.topic, 240);
      const rawCategory = clean(row.category, 40).toLowerCase();
      const isCustom = rawCategory === "custom" || (!(CATEGORY_IDS as readonly string[]).includes(rawCategory) && topic.length > 0);
      const category = isCustom
        ? { id: "custom", label: "Custom research", region: input.region, language: input.language ?? "en" }
        : resolveCategory(rawCategory, input.category);
      return {
        kind: "search",
        category: category.id,
        categoryLabel: category.label,
        region: normalisedRegion(clean(row.region, 12), category.region),
        language: normalisedLanguage(clean(row.language, 8), category.language),
        ...(isCustom && topic ? { query: topic } : {}),
        limit: clampCount(row.limit ?? 5),
      };
    }

    return parseNewsIntent(input.message, { category: input.category, region: input.region }, input.stories);
  } catch {
    return parseNewsIntent(input.message, { category: input.category, region: input.region }, input.stories);
  }
}

export { CATEGORY_KEYWORDS };
