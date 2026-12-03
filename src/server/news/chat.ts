/**
 * Conversational brain for the News Revamp Agent.
 *
 * Every message is routed through ONE planner, `planNewsResearch`, which
 * returns a single `NewsResearchPlan`. Gemini is used as a decision layer when
 * available, but both the online (model-backed) and offline (deterministic)
 * paths flow through the exact same `finalizePlan` normaliser, so there is no
 * offline/online routing divergence.
 *
 * Priority (highest first):
 *   1. An explicitly clicked top UI category pill (`categoryOverride`).
 *   2. A typed chat message's own new topic — a typed message ALWAYS wins over
 *      sticky pills and is never overwritten with "global".
 *   3. An explicit follow-up referring to prior results WITHOUT a new topic
 *      ("5 more", "show the rest", "only verified"), which preserves the active
 *      `topic`, `subQueries` and `seenStoryUrls` (already-shown URLs excluded).
 *
 * Gemini is never a source of news facts: research always goes to the FastAPI
 * engine, and Q&A is grounded only in data already in the session. A short
 * timeout and a deterministic fallback keep the chat usable when the model is
 * temporarily unavailable.
 */

import type {
  NewsChatMessage,
  NewsStory,
  RevampArticle,
} from "@/lib/news/types";
import { NEWS_CATEGORIES, type NewsCategory } from "@/lib/news/types";
import { geminiClient, type GeminiClient } from "@/server/brandingStudio/geminiClient";

const CLASSIFY_TIMEOUT_MS = 45_000;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 25;
const DEFAULT_TIMEFRAME: NewsTimeframe = "any";

/** Freshness window extracted by the LLM refiner; ordering stays latest-first. */
export type NewsTimeframe = "1h" | "24h" | "7d" | "30d" | "any";
const TIMEFRAMES: readonly NewsTimeframe[] = ["1h", "24h", "7d", "30d", "any"];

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
    "baseball", "hockey", "American football",
  ],
};

export type NewsResearchPlan =
  | { kind: "chat"; reply: string }
  | { kind: "qa"; reply: string }
  | {
      kind: "search";
      /** News desk id, or "custom" for a free-form topic. Never silently "global". */
      category: string;
      categoryLabel: string;
      region: string;
      language: string;
      /** Precise engine query. Omitted for pure category-desk fetches. */
      query?: string;
      /** Active research topic carried across turns. */
      topic: string;
      /** Sub-queries for the active topic; reused verbatim on follow-ups. */
      subQueries: string[];
      /** Requested story count, 1-25. Default 5. */
      count: number;
      /** Freshness window; ordering is always latest-first. */
      timeframe: NewsTimeframe;
      /** True only for an explicit prior-results follow-up without a new topic. */
      followUp: boolean;
      /** Engine mode: a full category desk, or a custom topic search. */
      mode: "category_desk" | "custom";
      /** Source URLs already shown; excluded from this request's results. */
      seenStoryUrls: string[];
    }
  | { kind: "revamp"; rank: number; reply?: string };

export type NewsChatContext = {
  message: string;
  /** Active session category (not a sticky UI pill). */
  category: string;
  region: string;
  language?: string;
  messages: readonly NewsChatMessage[];
  stories: readonly NewsStory[];
  revamps?: readonly RevampArticle[];
  /** Explicitly clicked top UI category pill; the ONLY way pills trigger a fetch. */
  categoryOverride?: string;
  /** Active topic carried from session memory. */
  topic?: string;
  /** Sub-queries generated for the active topic. */
  subQueries?: readonly string[];
  /** Source URLs already shown in this session. */
  seenStoryUrls?: readonly string[];
};

export type ClassifyDeps = { client?: GeminiClient };

const PLAN_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    mode: {
      type: "STRING",
      enum: ["conversational_chat", "contextual_qa", "news_research", "revamp_story"],
    },
    reply: { type: "STRING" },
    category: { type: "STRING" },
    topic: { type: "STRING" },
    subQueries: { type: "ARRAY", items: { type: "STRING" } },
    count: { type: "NUMBER" },
    timeframe: { type: "STRING", enum: ["1h", "24h", "7d", "30d", "any"] },
    region: { type: "STRING" },
    language: { type: "STRING" },
    rank: { type: "NUMBER" },
  },
  required: ["mode"],
};

const CATEGORY_IDS = NEWS_CATEGORIES.map((item) => item.id);

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function clampCount(value: unknown): number {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(MAX_LIMIT, parsed)) : DEFAULT_LIMIT;
}

function clampRank(value: unknown): number {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(25, parsed)) : 1;
}

function normalisedRegion(value: string, fallback: string): string {
  return /^[a-z]{2}-[a-z]{2}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function normalisedLanguage(value: string, fallback: string): string {
  return /^[a-z]{2,5}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function resolveCategory(value: string, fallback: string): NewsCategory {
  const lowered = value.toLowerCase().trim();
  return NEWS_CATEGORIES.find((item) => item.id === lowered)
    ?? NEWS_CATEGORIES.find((item) => CATEGORY_KEYWORDS[item.id]?.some((keyword) => lowered.includes(keyword.toLowerCase())))
    ?? NEWS_CATEGORIES.find((item) => item.id === fallback)
    ?? NEWS_CATEGORIES[0]!;
}

/** Which known desk, if any, the text explicitly names. */
function matchedCategory(value: string): NewsCategory | null {
  const lowered = value.toLowerCase();
  for (const item of NEWS_CATEGORIES) {
    if ((CATEGORY_KEYWORDS[item.id] ?? []).some((keyword) => lowered.includes(keyword.toLowerCase()))) return item;
  }
  if (/\bwhite americans?\b|\bus demographics\b|\bwhite working class\b/i.test(value)) {
    return NEWS_CATEGORIES.find((item) => item.id === "white-americans") ?? null;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Counts                                                              */
/* ------------------------------------------------------------------ */

const WORD_COUNTS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, "twenty-one": 21, "twenty one": 21, "twenty-two": 22, "twenty two": 22,
  "twenty-three": 23, "twenty three": 23, "twenty-four": 24, "twenty four": 24,
  "twenty-five": 25, "twenty five": 25,
};

const COUNT_RE = /\b(\d{1,2})\b/;
const WORD_COUNT_RE = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|twenty[- ]?one|twenty[- ]?two|twenty[- ]?three|twenty[- ]?four|twenty[- ]?five)\b/i;

// Timeframe phrases (e.g. "last 24 hours", "7d", "1 week") are NOT counts;
// strip them before reading an explicit story count.
const TIMEFRAME_PHRASE_RE = new RegExp(
  [
    "\b(?:last|past|previous|within|next|in\s+the\s+last)\s+\d{1,3}\s*(?:h|hr|hrs|hour|hours|d|day|days|w|week|weeks|m|mo|month|months|min|mins|minute|minutes)\b",
    "\b\d{1,3}\s*(?:h|hr|hrs|hour|hours|d|day|days|w|week|weeks|m|mo|month|months|min|mins|minute|minutes)\b",
    "\b(?:last|past|previous|this)\s+(?:hour|day|week|month|24\s*hours|48\s*hours)\b",
    "\b(?:today|tonight|yesterday|this\s+week|this\s+month|any\s+time|all\s+time)\b",
    "\b(?:1h|24h|7d|30d|48h)\b",
  ].join("|"),
  "gi",
);

/** Explicit count named in THIS message, if any (timeframe numbers excluded). */
function countFromMessage(message: string): number | null {
  const cleaned = message.replace(TIMEFRAME_PHRASE_RE, " ");
  const digits = COUNT_RE.exec(cleaned);
  if (digits) return clampCount(digits[1]);
  const words = WORD_COUNT_RE.exec(cleaned);
  if (words) return clampCount(WORD_COUNTS[words[1]!.toLowerCase().replace(/\s+/g, "-")] ?? words[1]);
  return null;
}

/* ------------------------------------------------------------------ */
/* Timeframe                                                           */
/* ------------------------------------------------------------------ */

export function normaliseTimeframe(value: unknown, fallback: NewsTimeframe = DEFAULT_TIMEFRAME): NewsTimeframe {
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if ((TIMEFRAMES as readonly string[]).includes(lowered)) return lowered as NewsTimeframe;
  }
  return fallback;
}

/** Deterministic timeframe reading used by the offline fallback. */
export function timeframeFromMessage(message: string): NewsTimeframe {
  const lower = message.toLowerCase();
  if (/\b(any time|all time|ever|no time limit|any)\b/.test(lower)) return "any";
  // 1 hour
  if (/\b1h\b|\b1\s*hour\b|\blast hour\b|\bpast hour\b|\bthis hour\b/.test(lower)) return "1h";
  // 24 hours
  if (/\b24h\b|\b24\s*hours?\b|\blast 24 hours\b|\bpast 24 hours\b|\btoday\b|\b1d\b|\b1\s*day\b|\blast day\b|\bpast day\b/.test(lower)) return "24h";
  // 1 week / 7 days
  if (/\b7d\b|\b7\s*days?\b|\b1\s*week\b|\b1w\b|\blast week\b|\bpast week\b|\bthis week\b/.test(lower)) return "7d";
  // 1 month / 30 days
  if (/\b30d\b|\b30\s*days?\b|\b1\s*month\b|\blast month\b|\bpast month\b|\bthis month\b/.test(lower)) return "30d";
  return DEFAULT_TIMEFRAME;
}

/**
 * Scan backwards through USER messages only (never assistant output) for the
 * most recent explicitly stated count.
 */
export function countFromHistory(messages: readonly NewsChatMessage[]): number | null {
  for (const message of [...messages].reverse()) {
    if (message.role !== "user") continue;
    const cleaned = message.content.replace(TIMEFRAME_PHRASE_RE, " ");
    const match = COUNT_RE.exec(cleaned) ?? WORD_COUNT_RE.exec(cleaned);
    if (match) {
      const raw = match[1]!.toLowerCase().replace(/\s+/g, "-");
      return clampCount(WORD_COUNTS[raw] ?? match[1]);
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Follow-up detection                                                 */
/* ------------------------------------------------------------------ */

/**
 * Command / filler / count words stripped to reveal whether a message carries
 * a NEW topic. Topic words (e.g. "health", "cricket", "AI") are never stripped.
 */
const FILLER_RE = new RegExp(
  [
    "\\b(?:get|give|show|find|fetch|research|pull|send|search|read|list|share|provide|display|tell)\\s+(?:me|us)\\b",
    "\\b(?:get|give|show|find|fetch|research|pull|send|search|read|list|share|provide|display|tell)\\b",
    "\\b(?:today'?s?|latest|current|recent|top|headlines?|stories|story|news|please|about|on|for me|regarding|update|updates)\\b",
    "\\b(?:according to my demands|according to my demand|verified or non[- ]?verified|non[- ]?verified|unverified|verified|tags|tagged|only|just|with tags)\\b",
    "\\b(?:the|rest|them|more|same|again|repeat|next|others|other|remaining|previous|above|below|also|additional|extra|ones?)\\b",
    "\\b(?:a|an|of|for|to|in|and|or|me|us|my|your|some)\\b",
    "\\b(?:can|could|would|will|please|kindly)\\b",
    "\\bplease find\\b|\\bshow me\\b|\\bgive me some\\b|\\bgive me\\b|\\bgive us\\b|\\bi want\\b|\\bi'd like\\b|\\bi would like\\b",
    "\\d{1,2}(?:st|nd|rd|th)?",
  ].join("|"),
  "gi",
);

/** Explicit references to prior results (NOT a `<= N words` heuristic). */
const PRIOR_REFERENCE_RE = new RegExp(
  [
    "\\b\\d{1,2}\\s+more\\b",
    "\\b(?:more|show more|send more|give me more|more of them|more stories|more news)\\b",
    "\\b(?:show|send|give me|get me|pull)\\s+(?:me\\s+)?(?:the\\s+)?(?:rest|remaining|others|other ones|more)\\b",
    "\\bthe rest\\b",
    "\\brest of (?:them|these|those|the stories|the news)\\b",
    "\\b(?:next|continue|keep going|go on)\\b",
    "\\bagain\\b",
    "\\brepeat\\b",
    "\\bonly verified\\b",
    "\\bverified only\\b",
    "\\bnon[- ]?verified\\b",
    "\\bunverified\\b",
    "\\bwith (?:verified or non[- ]?verified|non[- ]?verified or verified) tags\\b",
    "\\b(?:verified or non[- ]?verified|non[- ]?verified or verified) tags\\b",
    "\\baccording to my demands\\b",
    "\\bsame (?:topic|desk|category|news|stories|query)\\b",
    "\\bsend me according to my demands\\b",
    "\\btags\\b",
  ].join("|"),
  "i",
);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Strip commands, counts, category names and follow-up filler to find a NEW topic. */
export function extractTopic(message: string): string {
  let working = message.toLowerCase();
  for (const item of NEWS_CATEGORIES) {
    working = working.replace(new RegExp(`\\b${escapeRegex(item.id)}\\b`, "g"), " ");
    working = working.replace(new RegExp(`\\b${escapeRegex(item.id.replace(/-/g, " "))}\\b`, "g"), " ");
    const label = item.label.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    if (label) working = working.replace(new RegExp(`\\b${escapeRegex(label)}\\b`, "g"), " ");
    const short = item.shortLabel.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    if (short) working = working.replace(new RegExp(`\\b${escapeRegex(short)}\\b`, "g"), " ");
    for (const keyword of CATEGORY_KEYWORDS[item.id] ?? []) {
      const kw = keyword.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
      if (kw) working = working.replace(new RegExp(`\\b${escapeRegex(kw)}\\b`, "g"), " ");
    }
  }
  working = working.replace(FILLER_RE, " ");
  working = working.replace(/[?!.,;:()[\]{}"']/g, " ");
  working = working.replace(/\s+/g, " ").trim();
  return applySpellingFixes(working);
}

/**
 * Lightweight deterministic spelling cleaner for the OFFLINE fallback (and a
 * safety net under the LLM refiner). Common misspellings are corrected
 * word-by-word; nothing else is rewritten.
 */
const SPELLING_FIXES: Record<string, string> = {
  swiming: "swimming",
  swimin: "swimming",
  swimmin: "swimming",
  swimnig: "swimming",
  swimimg: "swimming",
  swimng: "swimming",
  footbal: "football",
  footballl: "football",
  footbol: "football",
  fooball: "football",
  socer: "soccer",
  basketbal: "basketball",
  basebal: "baseball",
  volleybal: "volleyball",
  tenis: "tennis",
  runing: "running",
  runnning: "running",
  crickett: "cricket",
  olympics: "olympic",
  olimpic: "olympic",
  politcs: "politics",
  politcal: "political",
  econimy: "economy",
  busines: "business",
  technolgy: "technology",
  tecnology: "technology",
  sciense: "science",
  scince: "science",
  medicin: "medicine",
  helth: "health",
  heath: "health",
  enviroment: "environment",
  climte: "climate",
  wheather: "weather",
  electon: "election",
  electoin: "election",
  goverment: "government",
  governmnet: "government",
  presiden: "president",
  recieve: "receive",
  seperate: "separate",
  definately: "definitely",
  adress: "address",
  accross: "across",
  becuase: "because",
  wether: "whether",
  wich: "which",
  waht: "what",
  hwo: "how",
};

export function applySpellingFixes(text: string): string {
  if (!text) return text;
  return text
    .split(" ")
    .map((word) => {
      const bare = word.toLowerCase();
      return SPELLING_FIXES[bare] ?? word;
    })
    .join(" ");
}

/**
 * Lightweight deterministic spelling + filler cleaner used by the offline
 * fallback so even with no LLM available "some swiming" -> "swimming".
 */
export function cleanOfflineQuery(message: string): string {
  return extractTopic(message).replace(/\s+/g, " ").trim();
}

/** Does the message state a new topic beyond referencing prior results? */
export function hasNewTopic(message: string): boolean {
  return extractTopic(message).length >= 3;
}

/**
 * A message is a follow-up ONLY when the user explicitly references prior
 * results AND states no new topic. Short message length is never sufficient.
 */
export function isFollowUpRequest(message: string, hasPriorResults: boolean): boolean {
  if (!hasPriorResults) return false;
  if (hasNewTopic(message)) return false;
  return PRIOR_REFERENCE_RE.test(message);
}

/* ------------------------------------------------------------------ */
/* Sub-queries                                                         */
/* ------------------------------------------------------------------ */

/** Deterministic sub-queries for a custom topic; reused across turns. */
function deriveSubQueries(topic: string, category: string): string[] {
  const base = topic.trim();
  if (!base) return [];
  const queries = new Set<string>([base]);
  const known = matchedCategory(base);
  if (known) queries.add(`${base} latest`);
  if (category && category !== "custom" && !known) queries.add(`${base} ${category}`);
  return [...queries].slice(0, 4);
}

function mergeSubQueries(model: string[] | undefined, derived: string[]): string[] {
  const out: string[] = [];
  for (const value of [...(model ?? []), ...derived]) {
    const trimmed = value.trim().slice(0, 200);
    if (trimmed && !out.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) out.push(trimmed);
    if (out.length >= 4) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Digests for the model prompt                                        */
/* ------------------------------------------------------------------ */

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
  const activeTopic = input.topic ? `\nACTIVE TOPIC: ${input.topic}` : "";
  const activeSubQueries = input.subQueries?.length ? `\nACTIVE SUB-QUERIES: ${input.subQueries.join(" | ")}` : "";
  return [
    "You are the conversational brain of a world-class newsroom assistant. Classify the user's LATEST message and, for text modes, write the reply yourself.",
    "Reply in the SAME language and register as the user, including Urdu or Roman Urdu. Be warm, concise and genuinely useful — like a senior editor chatting with a colleague, never a robotic menu.",
    "",
    "MODES:",
    "1. conversational_chat — greetings, small talk, capability questions, general advice. No search, no news claims. Set reply to a natural short answer.",
    "2. contextual_qa — a question about the stories already on screen (freshness, detail on #N, comparisons, why #N matters). Answer ONLY from the supplied session data; cite ranks, badges and publication times. No search.",
    "3. news_research — the user wants news stories. This is a MANDATORY query-refinement step before any live internet search. " + "FIX SPELLING automatically (e.g. 'swiming'->'swimming', 'footbal'->'football'). Strip ALL conversational filler ('give me some', 'please find', 'show me', 'I want', 'can you', etc.) leaving a clean topic. " + "Extract the EXACT requested count as `count`, a number 1-25 (words like five, ten, twelve, fifteen, twenty are valid); default to 5 when no count is given. " + "Extract `timeframe`: one of '1h' | '24h' | '7d' | '30d' | 'any', default 'any'; results are always ordered latest-first. " + "Extract the true topic regardless of phrasing. Set category to one of: " + categories + ", or 'custom' for any other topic. Put the precise cleaned topic in topic, and produce up to 4 concise sub-queries in subQueries. NEVER overwrite a user's stated topic with 'global'. A typed message's own topic always wins over the current session category.",
    "4. revamp_story — the user wants a story rebuilt with a rewritten article and generated images. Extract rank from '#N', ordinals like 'second', or 'story N'. Set rank accordingly.",
    "",
    "SMART MEMORY: a message is a FOLLOW-UP ONLY when it explicitly references prior results AND names no new topic (e.g. '5 more', 'show the rest', 'only verified', 'send me according to my demands with verified or non-verified tags'). A bare short message is NOT automatically a follow-up. Follow-ups inherit the ACTIVE TOPIC, ACTIVE SUB-QUERIES, region and language; already-shown stories are excluded. Only switch topics when the latest message states a new, explicit topic.",
    "",
    "HONESTY: never invent headlines, dates or facts outside the supplied data. For contextual_qa, if the data is insufficient, say so plainly and offer to research it.",
    "",
    `CURRENT SESSION CATEGORY: ${input.category}`,
    `CURRENT REGION: ${input.region}` + activeTopic + activeSubQueries,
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

/* ------------------------------------------------------------------ */
/* Deterministic classification (offline path)                         */
/* ------------------------------------------------------------------ */

const REVAMP_RE = /\brevamp\b|\brewrite\b|\bmake images?\b/i;
const ORDINAL_RE = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\b/i;
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11,
  twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
  sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
};
const GREETING_RE = /^\s*(hi|hello|hey|salam|assalam|thanks|thank you)\b/i;

type RawClassification = {
  mode: "conversational_chat" | "contextual_qa" | "news_research" | "revamp_story";
  reply?: string;
  category?: string;
  topic?: string;
  subQueries?: string[];
  count?: number;
  timeframe?: string;
  region?: string;
  language?: string;
  rank?: number;
};

function revampRank(message: string): number | null {
  const ordinal = ORDINAL_RE.exec(message);
  const rankMatch = ordinal
    ? [ordinal[0], String(ORDINALS[ordinal[1]!.toLowerCase()] ?? 1)]
    : /#\s*(\d{1,2})/i.exec(message)
      ?? /\b(?:story|article|news|number|no\.?)\s*#?\s*(\d{1,2})/i.exec(message)
      ?? /\b(\d{1,2})(?:st|nd|rd|th)\b/i.exec(message);
  return rankMatch ? clampRank(rankMatch[1]) : null;
}

function hasPriorResults(input: NewsChatContext): boolean {
  return input.stories.length > 0
    || Boolean((input.topic ?? "").trim())
    || (input.seenStoryUrls != null && input.seenStoryUrls.length > 0);
}

function deterministicRaw(message: string, input: NewsChatContext): RawClassification {
  const lowered = message.toLowerCase();

  if (REVAMP_RE.test(lowered)) {
    return { mode: "revamp_story", rank: revampRank(message) ?? 1 };
  }

  if (GREETING_RE.test(message)) return { mode: "conversational_chat" };

  const asksQuestion = /\b(are|is|do|does|did|what|why|how|can|could|which|tell me|compare|explain)\b/i.test(message);
  const refersToStories = /\b(these|this|those|story|stories|news|first|second|third|fourth|fifth|it)\b|#\s*\d+/i.test(message);
  if (asksQuestion && refersToStories && !isFollowUpRequest(message, hasPriorResults(input))) {
    return { mode: "contextual_qa" };
  }

  const pillCategory = input.categoryOverride ? resolveCategory(input.categoryOverride, input.category) : null;
  const known = matchedCategory(message);
  const topic = cleanOfflineQuery(message);
  const count = countFromMessage(message) ?? undefined;
  const timeframe = timeframeFromMessage(message);

  // Pill click: pure category-desk fetch.
  if (pillCategory && !hasNewTopic(message)) {
    return { mode: "news_research", category: pillCategory.id, count, timeframe };
  }

  // Typed new topic always wins over sticky pills / session category.
  if (hasNewTopic(message)) {
    return {
      mode: "news_research",
      category: known ? known.id : "custom",
      topic: topic || known?.id || "",
      subQueries: deriveSubQueries(topic, known?.id ?? "custom"),
      count,
      timeframe,
    };
  }

  // Explicit follow-up with no new topic.
  if (isFollowUpRequest(message, hasPriorResults(input))) {
    return { mode: "news_research", count, timeframe };
  }

  // A message naming a known desk with no custom topic = category desk.
  if (known) return { mode: "news_research", category: known.id, count, timeframe };

  // Fall back to conversational chat when there is no search signal at all.
  return { mode: "conversational_chat" };
}

/* ------------------------------------------------------------------ */
/* Unified finalisation                                                */
/* ------------------------------------------------------------------ */

function collectSeenUrls(input: NewsChatContext): string[] {
  const out: string[] = [];
  const push = (value: string | null | undefined) => {
    if (!value) return;
    const trimmed = value.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  };
  for (const url of input.seenStoryUrls ?? []) push(url);
  for (const story of input.stories) {
    push(story.sourceUrl);
    for (const source of story.verification.sources) push(source.url);
  }
  return out.slice(0, 500);
}

function finalizePlan(raw: RawClassification, input: NewsChatContext): NewsResearchPlan {
  const message = input.message;
  const hasPrior = hasPriorResults(input);
  const explicitFollowUp = isFollowUpRequest(message, hasPrior);
  const typedTopic = extractTopic(message);
  const knownCategory = matchedCategory(message);
  const hasNew = !explicitFollowUp && (hasNewTopic(message) || knownCategory != null);
  const pillCategory = input.categoryOverride ? resolveCategory(input.categoryOverride, input.category) : null;
  const timeframe = normaliseTimeframe(raw.timeframe, timeframeFromMessage(message));

  /* ---- revamp mode (deterministic; a model can't downgrade it) ---- */
  if (raw.mode === "revamp_story" || REVAMP_RE.test(message)) {
    return { kind: "revamp", rank: revampRank(message) ?? clampRank(raw.rank ?? 1) };
  }

  const wantsSearch = raw.mode === "news_research"
    || explicitFollowUp
    || pillCategory != null
    || (hasNew && raw.mode !== "conversational_chat" && raw.mode !== "contextual_qa");

  if (!wantsSearch) {
    const isChat = raw.mode === "conversational_chat";
    return {
      kind: isChat ? "chat" : "qa",
      reply: raw.reply?.trim() ||
        (isChat
          ? chatFallback(message)
          : input.stories.length ? groundedFreshnessReply(input.stories) : qaFallback()),
    };
  }

  /* ---- news research ---- */

  const seenStoryUrls = collectSeenUrls(input);

  // (1) Explicitly clicked pill -> category-feed fetch, never a typed-topic override.
  if (pillCategory && !hasNew) {
    return {
      kind: "search",
      category: pillCategory.id,
      categoryLabel: pillCategory.label,
      region: normalisedRegion(input.region, pillCategory.region),
      language: normalisedLanguage(input.language ?? pillCategory.language, pillCategory.language),
      topic: "",
      subQueries: [],
      count: clampCount(raw.count ?? countFromMessage(message) ?? DEFAULT_LIMIT),
      timeframe,
      followUp: false,
      mode: "category_desk",
      seenStoryUrls,
    };
  }

  const sessionTopic = (input.topic ?? "").trim();
  const sessionSubQueries = (input.subQueries ?? []).map((q) => q.trim()).filter(Boolean);

  // (2) Typed new topic -> custom (or explicitly named known desk). Top priority.
  if (hasNew) {
    const known = knownCategory;
    // Explicitly naming a known desk -> category desk (never re-tagged custom).
    const explicitDesk = known;
    const modelDesk = !known && !typedTopic && raw.category && (CATEGORY_IDS as readonly string[]).includes(raw.category)
      ? resolveCategory(raw.category, input.category)
      : null;
    const desk = explicitDesk ?? modelDesk;
    const topic = typedTopic || (raw.topic ?? "").trim() || known?.id || "";
    const subQueries = mergeSubQueries(raw.subQueries, deriveSubQueries(topic, desk?.id ?? "custom"));

    if (desk) {
      return {
        kind: "search",
        category: desk.id,
        categoryLabel: desk.label,
        region: normalisedRegion(raw.region ?? "", desk.region),
        language: normalisedLanguage(raw.language ?? input.language ?? "", desk.language),
        topic,
        subQueries,
        count: clampCount(raw.count ?? countFromMessage(message) ?? DEFAULT_LIMIT),
        timeframe,
        followUp: false,
        mode: "category_desk",
        seenStoryUrls,
      };
    }

    return {
      kind: "search",
      category: "custom",
      categoryLabel: "Custom research",
      region: normalisedRegion(raw.region ?? "", input.region),
      language: normalisedLanguage(raw.language ?? input.language ?? "", "en"),
      query: topic || message.trim().slice(0, 240),
      topic,
      subQueries,
      count: clampCount(raw.count ?? countFromMessage(message) ?? DEFAULT_LIMIT),
      timeframe,
      followUp: false,
      mode: "custom",
      seenStoryUrls,
    };
  }

  // (3) Explicit follow-up with no new topic -> reuse active memory verbatim.
  const topic = sessionTopic;
  const subQueries = sessionSubQueries.length ? sessionSubQueries : deriveSubQueries(topic, input.category);
  const sessionCategory = resolveCategory(input.category, "global");
  const rememberedCategory = input.category === "custom" ? "custom" : sessionCategory.id;
  const isCustom = rememberedCategory === "custom" || (Boolean(topic) && !matchedCategory(topic));
  return {
    kind: "search",
    category: isCustom ? "custom" : rememberedCategory,
    categoryLabel: isCustom ? "Custom research" : sessionCategory.label,
    region: normalisedRegion(input.region, sessionCategory.region),
    language: normalisedLanguage(input.language ?? sessionCategory.language, sessionCategory.language),
    ...(isCustom && topic ? { query: topic } : {}),
    topic,
    subQueries,
    count: clampCount(raw.count ?? countFromMessage(message) ?? countFromHistory(input.messages) ?? DEFAULT_LIMIT),
    timeframe,
    followUp: explicitFollowUp,
    mode: isCustom ? "custom" : "category_desk",
    seenStoryUrls,
  };
}

/* ------------------------------------------------------------------ */
/* Fallbacks for text modes                                            */
/* ------------------------------------------------------------------ */

function chatFallback(message: string): string {
  const lower = message.toLowerCase();
  if (/kaise ho|kya haal|kese ho/.test(lower)) {
    return "Wa alaikum salam! Main theek hoon, shukriya. Aap kya news dekhna chahte hain? Koi topic bata dijiye — 1 se 25 tak stories la sakta hoon, ya screen wali kisi story ke baare mein poochhiye.";
  }
  if (/^(salam|assalam|assalamualaikum)/.test(lower.trim())) {
    return "Wa alaikum salam! Main aapka newsroom editor hoon. Koi topic ya story batayiye.";
  }
  if (/^(hi|hello|hey|good (morning|evening))\b/.test(lower.trim())) {
    return "Hello! I'm your newsroom editor. Ask me about the stories on screen, request a fresh brief on any topic, or tell me which story to revamp.";
  }
  return "I'm here as your newsroom editor. Ask for a topic with any count from 1 to 25, ask a question about the stories on screen, or say which story to revamp.";
}

function qaFallback(): string {
  return "I can only answer from the stories already in this session. The details here aren't enough for a confident answer — tell me which story you mean, or ask me to research it freshly.";
}

function groundedFreshnessReply(stories: readonly NewsStory[]): string {
  const dated = stories.filter((story) => story.publishedLabel || story.publishedAt).slice(0, 6);
  if (dated.length === 0) {
    return "I don't have publication timestamps for the stories in this session, so I can't honestly confirm how fresh they are. Ask me to research the topic again.";
  }
  const lines = dated.map((story) => `#${story.rank} — ${story.publishedLabel ?? story.publishedAt}`);
  return `Yes — these are current. ${lines.join("; ")}. ${stories[0]?.verification.badge ?? "Verification details are shown on each card."} All times come from the source feeds, not from me.`;
}

/* ------------------------------------------------------------------ */
/* Timeout                                                             */
/* ------------------------------------------------------------------ */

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

/* ------------------------------------------------------------------ */
/* THE single planner                                                  */
/* ------------------------------------------------------------------ */

function pickMode(value: unknown): RawClassification["mode"] {
  const mode = clean(value, 40);
  if (mode === "contextual_qa" || mode === "news_research" || mode === "revamp_story") return mode;
  return "conversational_chat";
}

/**
 * Classify one message with full conversational + on-screen + session context
 * and return ONE consistent `NewsResearchPlan`. Online (Gemini) and offline
 * (deterministic) paths share `finalizePlan`; there is no routing divergence.
 */
export async function planNewsResearch(
  input: NewsChatContext,
  deps: ClassifyDeps = {},
): Promise<NewsResearchPlan> {
  const message = input.message.trim();
  const context: NewsChatContext = { ...input, message };
  const client = deps.client ?? geminiClient;

  let raw: RawClassification;
  try {
    const result = await withTimeout(client.json<Record<string, unknown>>({
      name: "news intent",
      system:
        "You are a precise newsroom intent router. You never invent facts. " +
        "For text modes you write the answer yourself from supplied session data. Return JSON only.",
      prompt: buildPrompt(context),
      schema: PLAN_SCHEMA,
      temperature: 0.25,
      maxOutputTokens: 1800,
      parse: (parsed) => asRecord(parsed) ?? null,
    }), CLASSIFY_TIMEOUT_MS);

    const row = result.value;
    raw = {
      mode: pickMode(row.mode),
      reply: clean(row.reply, 1400),
      category: clean(row.category, 40).toLowerCase(),
      topic: clean(row.topic, 240),
      subQueries: Array.isArray(row.subQueries)
        ? row.subQueries.filter((item): item is string => typeof item === "string").map((item) => item.trim().slice(0, 200)).filter(Boolean).slice(0, 4)
        : [],
      count: typeof row.count === "number" ? row.count : (typeof row.limit === "number" ? row.limit : undefined),
      timeframe: clean(row.timeframe, 8).toLowerCase(),
      region: clean(row.region, 12),
      language: clean(row.language, 8),
      rank: typeof row.rank === "number" ? row.rank : undefined,
    };
  } catch {
    // Offline deterministic path — same finalisation, no routing divergence.
    raw = deterministicRaw(message, context);
  }

  return finalizePlan(raw, context);
}

export { CATEGORY_KEYWORDS };
