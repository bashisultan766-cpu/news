/**
 * Conversational brain for MailCall Newspaper.
 *
 * Routes user messages + UI Newspaper/Category clicks through `planNewsResearch`
 * using Gemini primary (15-key rotation) + Cloudflare Workers AI text fallback,
 * with multilingual deterministic fallback.
 */

import {
  NEWSPAPERS,
  NEWS_CATEGORIES,
  type NewsCategory,
  type NewspaperId,
} from "@/lib/news/catalog";
import type {
  NewsChatMessage,
  NewsStory,
  RevampArticle,
} from "@/lib/news/types";
import { geminiClient, type GeminiClient } from "@/server/brandingStudio/geminiClient";
import { normalizeNewspaperId } from "./normalize";
import { generateNewsJson } from "./textAi";

const CLASSIFY_TIMEOUT_MS = 45_000;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
const DEFAULT_TIMEFRAME: NewsTimeframe = "any";

export type NewsTimeframe = "1h" | "24h" | "7d" | "30d" | "any";
const TIMEFRAMES: readonly NewsTimeframe[] = ["1h", "24h", "7d", "30d", "any"];

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  "celebrity-gossip": ["celebrity gossip", "celeb gossip", "gossip", "celebrities"],
  "fashion-health-fitness": ["fashion health and fitness", "health and fitness", "fashion fitness"],
  "inmate-education": ["inmate education", "prison education", "reentry education"],
  politics: ["politics", "political", "government", "congress", "white house"],
  "rags-to-riches": ["rags to riches", "success story", "millionaire comeback"],
  "criminal-law-sentencing": ["criminal law", "sentencing guidelines", "inmate sentencing", "parole law"],
  "inmate-news": ["inmate news", "prison news", "prisoners", "inmates", "corrections"],
  entertainment: ["entertainment", "movies", "television", "streaming"],
  exclusive: ["exclusive", "exclusives", "special report"],
  "social-media-travel": ["social media and travel", "social media travel", "travel trends"],
  "most-expensive": ["most expensive", "luxury items", "expensive auctions"],
  "comics-puzzles-humor": ["comics puzzles and humor", "comics", "puzzles", "humor"],
  horoscopes: ["horoscope", "horoscopes", "zodiac", "astrology"],
  technology: ["technology", "tech news", "ai tech"],
  "mailcall-subscription": ["mailcall", "mail call", "subscription advertisement"],
  "how-to": ["how to", "how-to", "practical guide"],
  music: ["music", "hip hop", "albums", "concerts"],
  "faith-and-hope": ["faith and hope", "faith", "inspirational"],
  "real-estate": ["real estate", "housing market", "property"],
  sports: ["sports", "us sports", "nfl", "nba", "mlb", "ufc", "boxing"],
};

export type NewsResearchPlan =
  | { kind: "chat"; reply: string }
  | { kind: "qa"; reply: string }
  | {
      kind: "search";
      newspaper: NewspaperId;
      category: string;
      categoryLabel: string;
      region: string;
      language: string;
      query?: string;
      topic: string;
      subQueries: string[];
      count: number;
      timeframe: NewsTimeframe;
      followUp: boolean;
      mode: "category_desk" | "custom";
      seenStoryUrls: string[];
    }
  | { kind: "revamp"; rank: number; reply?: string };

export type NewsChatContext = {
  message: string;
  newspaper?: NewspaperId;
  category: string;
  region: string;
  language?: string;
  messages: readonly NewsChatMessage[];
  stories: readonly NewsStory[];
  revamps?: readonly RevampArticle[];
  categoryOverride?: string;
  topic?: string;
  subQueries?: readonly string[];
  seenStoryUrls?: readonly string[];
};

export type ClassifyDeps = {
  client?: Pick<GeminiClient, "json">;
  allowCloudflareFallback?: boolean;
};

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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanReply(value: unknown, max = 4500): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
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
  return (
    NEWS_CATEGORIES.find((item) => item.id === lowered) ??
    NEWS_CATEGORIES.find((item) =>
      CATEGORY_KEYWORDS[item.id]?.some((keyword) => lowered === keyword.toLowerCase()),
    ) ??
    NEWS_CATEGORIES.find((item) => item.id === fallback) ??
    NEWS_CATEGORIES[6]!
  );
}

function matchedCategory(value: string): NewsCategory | null {
  const lowered = value.toLowerCase();
  for (const item of NEWS_CATEGORIES) {
    if (lowered === item.id || lowered === item.label.toLowerCase()) return item;
    if (new RegExp(`\\b${escapeRegex(item.id)}\\b`, "i").test(lowered)) return item;
    for (const keyword of CATEGORY_KEYWORDS[item.id] ?? []) {
      const escaped = escapeRegex(keyword.toLowerCase());
      if (new RegExp(`\\b${escaped}\\b`, "i").test(lowered)) return item;
    }
  }
  return null;
}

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

const TIMEFRAME_PHRASE_RE = new RegExp(
  [
    "\\b(?:last|past|previous|within|next|in\\s+the\\s+last)\\s+\\d{1,3}\\s*(?:h|hr|hrs|hour|hours|d|day|days|w|week|weeks|m|mo|month|months|min|mins|minute|minutes)\\b",
    "\\b\\d{1,3}\\s*(?:h|hr|hrs|hour|hours|d|day|days|w|week|weeks|m|mo|month|months|min|mins|minute|minutes)\\b",
    "\\b(?:last|past|previous|this)\\s+(?:hour|day|week|month|24\\s*hours|48\\s*hours)\\b",
    "\\b(?:today|tonight|yesterday|this\\s+week|this\\s+month|any\\s+time|all\\s+time)\\b",
    "\\b(?:1h|24h|7d|30d|48h)\\b",
  ].join("|"),
  "gi",
);

function countFromMessage(message: string): number | null {
  const cleaned = message.replace(TIMEFRAME_PHRASE_RE, " ");
  const digits = COUNT_RE.exec(cleaned);
  if (digits) return clampCount(digits[1]);
  const words = WORD_COUNT_RE.exec(cleaned);
  if (words) return clampCount(WORD_COUNTS[words[1]!.toLowerCase().replace(/\s+/g, "-")] ?? words[1]);
  return null;
}

export function normaliseTimeframe(value: unknown, fallback: NewsTimeframe = DEFAULT_TIMEFRAME): NewsTimeframe {
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if ((TIMEFRAMES as readonly string[]).includes(lowered)) return lowered as NewsTimeframe;
  }
  return fallback;
}

export function timeframeFromMessage(message: string): NewsTimeframe {
  const lower = message.toLowerCase();
  if (/\b(any time|all time|ever|no time limit|any)\b/.test(lower)) return "any";
  if (/\b1h\b|\b1\s*hour\b|\blast hour\b|\bpast hour\b|\bthis hour\b/.test(lower)) return "1h";
  if (/\b24h\b|\b24\s*hours?\b|\blast 24 hours\b|\bpast 24 hours\b|\btoday\b|\b1d\b|\b1\s*day\b|\blast day\b|\bpast day\b/.test(lower)) return "24h";
  if (/\b7d\b|\b7\s*days?\b|\b1\s*week\b|\b1w\b|\blast week\b|\bpast week\b|\bthis week\b/.test(lower)) return "7d";
  if (/\b30d\b|\b30\s*days?\b|\b1\s*month\b|\blast month\b|\bpast month\b|\bthis month\b/.test(lower)) return "30d";
  return DEFAULT_TIMEFRAME;
}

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

const FILLER_RE = new RegExp(
  [
    "\\b(?:get|give|show|find|fetch|research|pull|send|search|read|list|share|provide|display|tell)\\s+(?:me|us)\\b",
    "\\b(?:get|give|show|find|fetch|research|pull|send|search|read|list|share|provide|display|tell)\\b",
    "\\b(?:global|urban|spanish|sports)\\s+(?:newspaper|edition|desk|section)\\b",
    "\\b(?:newspaper|edition|desk|section|category|categories|articles)\\b",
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

const SPELLING_FIXES: Record<string, string> = {
  swiming: "swimming",
  swimin: "swimming",
  swimmin: "swimming",
  footbal: "football",
  footballl: "football",
  socer: "soccer",
  basketbal: "basketball",
  basebal: "baseball",
  crickett: "cricket",
  politcs: "politics",
  politcal: "political",
  technolgy: "technology",
  tecnology: "technology",
  helth: "health",
  heath: "health",
  goverment: "government",
};

export function applySpellingFixes(text: string): string {
  if (!text) return text;
  return text
    .split(" ")
    .map((word) => SPELLING_FIXES[word.toLowerCase()] ?? word)
    .join(" ");
}

export function cleanOfflineQuery(message: string): string {
  return extractTopic(message).replace(/\s+/g, " ").trim();
}

export function hasNewTopic(message: string): boolean {
  return extractTopic(message).length >= 3;
}

export function isFollowUpRequest(message: string, hasPriorResults: boolean): boolean {
  if (!hasPriorResults) return false;
  if (hasNewTopic(message)) return false;
  return PRIOR_REFERENCE_RE.test(message);
}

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

function historyDigest(messages: readonly NewsChatMessage[]): string {
  return (
    messages
      .slice(-6)
      .map((message) => {
        const role = message.role === "user" ? "User" : "Editor";
        return `${role}: ${clean(message.content, 500)}`;
      })
      .join("\n") || "(no previous messages)"
  );
}

function storiesDigest(stories: readonly NewsStory[]): string {
  if (stories.length === 0) return "(no stories are loaded in this session)";
  return stories
    .map((story) =>
      [
        `#${story.rank} [${story.category}] ${story.headline}`,
        `Criteria Score: ${
          story.criteria
            ? `${story.criteria.passedCount}/8 (${story.criteria.tier === "green" ? "Green Verified" : "Editorial Pick"})${story.criteria.rationale ? ` — ${story.criteria.rationale}` : ""}`
            : story.verification.badge
        }`,
        `Summary: ${clean(story.summary, 420)}`,
        `Published: ${story.publishedLabel ?? story.publishedAt ?? "unknown"} | Priority Channel: ${story.priorityChannel ? "Yes" : "No"}`,
        `Source: ${story.sourceName} — ${story.sourceUrl}`,
      ].join("\n"),
    )
    .join("\n\n");
}

function revampDigest(revamps: readonly RevampArticle[]): string {
  if (revamps.length === 0) return "";
  return revamps
    .slice(0, 2)
    .map((article) => `Revamped article (${article.columnistName}): ${article.heading}\n${article.description.slice(0, 1400)}`)
    .join("\n\n");
}

function buildPrompt(input: NewsChatContext): string {
  const categories = NEWS_CATEGORIES.map((item) => `${item.id} (${item.label})`).join(", ");
  const newspaper = normalizeNewspaperId(input.newspaper);
  const paperObj = NEWSPAPERS.find((p) => p.id === newspaper) ?? NEWSPAPERS[0]!;
  const activeTopic = input.topic ? `\nACTIVE TOPIC: ${input.topic}` : "";
  const activeSubQueries = input.subQueries?.length ? `\nACTIVE SUB-QUERIES: ${input.subQueries.join(" | ")}` : "";
  return [
    "You are the senior editorial assistant for MailCall Newspaper (U.S. inmate print publication desk).",
    "Reply in the EXACT same language & style as the user (English, Roman Urdu, Urdu script, or Spanish). Be direct, accurate, and genuinely helpful.",
    "",
    "MODES:",
    "1. conversational_chat — greetings, small talk, tool/capability questions.",
    "2. contextual_qa — ANY question, suitability check, comparison, or decision about the stories ALREADY ON SCREEN (e.g., 'Can we put these 10 stories in Real Estate?', 'Which of these fit Politics?', 'kya yeh 10 news real estate mein use kar sakte hain?', 'are these fresh?'). CRITICAL: Even when the question mentions another category (like Real Estate, Sports, Politics), if the user asks WHETHER/HOW the currently loaded stories can be used/placed there, choose `contextual_qa` (NOT `news_research`). In `reply`, give a clear verdict (Yes / No / Partial) plus story-by-story `#N` reasons grounded ONLY in the loaded stories and 8 inmate criteria.",
    "3. news_research — user explicitly asks to fetch/search/find new or more stories. Fix typos, strip filler, extract count (1-25, default 10), timeframe ('1h'|'24h'|'7d'|'30d'|'any'), and category from: " + categories + ", or 'custom' for any other topic.",
    "4. revamp_story — user asks to revamp/rewrite a specific story (#N or ordinal).",
    "",
    `CURRENT NEWSPAPER: ${paperObj.label} (${paperObj.id})`,
    `CURRENT CATEGORY: ${input.category}`,
    `CURRENT REGION: ${input.region}` + activeTopic + activeSubQueries,
    "RECENT CONVERSATION:",
    historyDigest(input.messages),
    "",
    "STORIES CURRENTLY ON SCREEN:",
    storiesDigest(input.stories),
    "",
    "ALREADY REVAMPED ARTICLES:",
    revampDigest(input.revamps ?? []) || "(none)",
    "",
    `LATEST USER MESSAGE: ${input.message}`,
    "",
    "Return JSON only matching the schema.",
  ].join("\n");
}

const REVAMP_RE = /\brevamp\b|\brewrite\b/i;
const ORDINAL_RE = /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\b/i;
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11,
  twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
  sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
};
const GREETING_RE = /^\s*(hi|hello|hey|salam|assalam|thanks|thank you|hola)\b/i;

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
    : /#\s*(\d{1,2})/i.exec(message) ??
      /\b(?:story|article|news|number|no\.?)\s*#?\s*(\d{1,2})/i.exec(message) ??
      /\b(\d{1,2})(?:st|nd|rd|th)\b/i.exec(message);
  return rankMatch ? clampRank(rankMatch[1]) : null;
}

function hasPriorResults(input: NewsChatContext): boolean {
  return (
    input.stories.length > 0 ||
    Boolean((input.topic ?? "").trim()) ||
    (input.seenStoryUrls != null && input.seenStoryUrls.length > 0)
  );
}

const ROMAN_URDU_QA_RE =
  /\b(?:kya|kyun|kaise|konsi|kaun\s*si|batao|btayen|btao|samjhao|put\s+k[ae]r|use\s+k[ae]r|laga\s+sakt|daal\s+sakt|rakh\s+sakt|chal\s+sakt|fit\s+h|kar\s+sakt)\b|[\u0600-\u06FF]/i;
const ENGLISH_QA_VERB_RE =
  /\b(are|is|do|does|did|what|why|how|can|could|should|would|which|tell me|compare|explain|fit|suitable|relevant|evaluate|analyze|put|use)\b/i;
const FETCH_COMMAND_RE =
  /\b(give me|get me|find me|fetch|pull|search for|send me|show me)\b|\b\d{1,2}\s+(?:more|latest|new)\b/i;
const STORY_REF_RE =
  /\b(these|this|those|them|story|stories|article|articles|news|above|current|yeh|ye|inhe|inko|in\s*ko|in\s*mein|first|second|third|fourth|fifth|it)\b|#\s*\d+/i;

function isQuestionAboutLoadedStories(message: string, hasStories: boolean, hasPillOverride: boolean): boolean {
  if (!hasStories || hasPillOverride) return false;
  if (FETCH_COMMAND_RE.test(message)) return false;
  if (ROMAN_URDU_QA_RE.test(message) && (STORY_REF_RE.test(message) || /\?/.test(message))) return true;
  return ENGLISH_QA_VERB_RE.test(message) && STORY_REF_RE.test(message);
}

function deterministicRaw(message: string, input: NewsChatContext): RawClassification {
  const lowered = message.toLowerCase();

  if (REVAMP_RE.test(lowered)) {
    return { mode: "revamp_story", rank: revampRank(message) ?? 1 };
  }
  if (GREETING_RE.test(message)) return { mode: "conversational_chat" };

  if (
    isQuestionAboutLoadedStories(
      message,
      input.stories.length > 0,
      Boolean(input.categoryOverride),
    ) &&
    !isFollowUpRequest(message, hasPriorResults(input))
  ) {
    return { mode: "contextual_qa" };
  }

  const pillCategory = input.categoryOverride ? resolveCategory(input.categoryOverride, input.category) : null;
  const known = matchedCategory(message);
  const topic = cleanOfflineQuery(message);
  const count = countFromMessage(message) ?? undefined;
  const timeframe = timeframeFromMessage(message);

  if (pillCategory && !hasNewTopic(message)) {
    return { mode: "news_research", category: pillCategory.id, count, timeframe };
  }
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
  if (isFollowUpRequest(message, hasPriorResults(input))) {
    return { mode: "news_research", count, timeframe };
  }
  if (known) return { mode: "news_research", category: known.id, count, timeframe };
  return { mode: "conversational_chat" };
}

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
  const newspaper = normalizeNewspaperId(input.newspaper);
  const paperObj = NEWSPAPERS.find((p) => p.id === newspaper) ?? NEWSPAPERS[0]!;
  const defaultRegion = paperObj.region;
  const defaultLang = paperObj.language;

  const hasPrior = hasPriorResults(input);
  const explicitFollowUp = isFollowUpRequest(message, hasPrior);
  const typedTopic = extractTopic(message);
  const knownCategory = matchedCategory(message);
  const hasNew = !explicitFollowUp && (hasNewTopic(message) || knownCategory != null);
  const pillCategory = input.categoryOverride ? resolveCategory(input.categoryOverride, input.category) : null;
  const timeframe = normaliseTimeframe(raw.timeframe, timeframeFromMessage(message));

  if (raw.mode === "revamp_story" || REVAMP_RE.test(message)) {
    return { kind: "revamp", rank: revampRank(message) ?? clampRank(raw.rank ?? 1) };
  }

  const wantsSearch =
    raw.mode === "news_research" ||
    explicitFollowUp ||
    pillCategory != null ||
    (hasNew && raw.mode !== "conversational_chat" && raw.mode !== "contextual_qa");

  if (!wantsSearch) {
    const isChat = raw.mode === "conversational_chat";
    return {
      kind: isChat ? "chat" : "qa",
      reply:
        raw.reply?.trim() ||
        (isChat
          ? chatFallback(message)
          : input.stories.length
            ? groundedFreshnessReply(message, input.stories)
            : qaFallback()),
    };
  }

  const seenStoryUrls = collectSeenUrls(input);

  if (pillCategory && !typedTopic) {
    return {
      kind: "search",
      newspaper,
      category: pillCategory.id,
      categoryLabel: pillCategory.label,
      region: normalisedRegion(input.region, defaultRegion),
      language: normalisedLanguage(input.language ?? defaultLang, defaultLang),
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

  if (hasNew) {
    const explicitDesk = knownCategory;
    const modelDesk =
      !knownCategory && !typedTopic && raw.category && (CATEGORY_IDS as readonly string[]).includes(raw.category)
        ? resolveCategory(raw.category, input.category)
        : null;
    const desk = explicitDesk ?? modelDesk;
    const topic = typedTopic || (raw.topic ?? "").trim() || knownCategory?.id || "";
    const subQueries = mergeSubQueries(raw.subQueries, deriveSubQueries(topic, desk?.id ?? "custom"));

    if (desk) {
      return {
        kind: "search",
        newspaper,
        category: desk.id,
        categoryLabel: desk.label,
        region: normalisedRegion(raw.region ?? "", defaultRegion),
        language: normalisedLanguage(raw.language ?? input.language ?? "", defaultLang),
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
      newspaper,
      category: "custom",
      categoryLabel: "Custom research",
      region: normalisedRegion(raw.region ?? "", defaultRegion),
      language: normalisedLanguage(raw.language ?? input.language ?? "", defaultLang),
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

  const topic = sessionTopic;
  const subQueries = sessionSubQueries.length ? sessionSubQueries : deriveSubQueries(topic, input.category);
  const sessionCategory = resolveCategory(input.category, "inmate-news");
  const rememberedCategory = input.category === "custom" ? "custom" : sessionCategory.id;
  const isCustom = rememberedCategory === "custom" || (Boolean(topic) && !matchedCategory(topic));
  return {
    kind: "search",
    newspaper,
    category: isCustom ? "custom" : rememberedCategory,
    categoryLabel: isCustom ? "Custom research" : sessionCategory.label,
    region: normalisedRegion(input.region, defaultRegion),
    language: normalisedLanguage(input.language ?? defaultLang, defaultLang),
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

function chatFallback(message: string): string {
  const lower = message.toLowerCase();
  if (/kaise ho|kya haal|kese ho/.test(lower)) {
    return "Wa alaikum salam! Main theek hoon. Kisi bhi newspaper (Global, Urban, Spanish, Sports) ki 20 categories mein se koi select karein ya topic likhein — 10 authentic stories la kar columnist revamp kar sakta hoon.";
  }
  if (/^(salam|assalam|assalamualaikum)/.test(lower.trim())) {
    return "Wa alaikum salam! Newspaper aur category select karein ya koi topic batayein.";
  }
  return "Pick any of the 4 Newspapers (Global, Urban, Spanish, Sports) and choose from the 20 categories to fetch 10 stories, or ask about any topic.";
}

function qaFallback(): string {
  return "I can only answer from the stories already in this session. Tell me which story number you mean, or run a fresh search.";
}

function groundedFreshnessReply(message: string, stories: readonly NewsStory[]): string {
  const romanUrdu = ROMAN_URDU_QA_RE.test(message);
  const dated = stories.filter((story) => story.publishedLabel || story.publishedAt).slice(0, 6);
  const green = stories.filter((story) => story.criteria?.allPassed === true).map((s) => `#${s.rank}`);
  if (dated.length === 0) {
    return romanUrdu
      ? `Is waqt screen par ${stories.length} stories load hain (${green.length ? `Green 8/8: ${green.join(", ")}` : "Editorial Picks"}), lekin live AI text model abhi unavailable hai — thori der baad dubara poochein ya upar se category select karein.`
      : "I don't have publication timestamps for the stories in this session. Ask me to research the topic again.";
  }
  const lines = dated.map((story) => `#${story.rank} (${story.publishedLabel ?? story.publishedAt}) — ${story.headline}`);
  if (romanUrdu) {
    return `Abhi screen par ${stories.length} stories maujood hain (${green.length ? `Green 8/8: ${green.join(", ")}` : "Editorial Picks"}):\n${lines.join("\n")}\nLive AI analysis ke liye check karein ke Gemini/Cloudflare text connection active hai.`;
  }
  return `Yes — these are current. ${lines.join("; ")}. ${stories[0]?.verification.badge ?? ""}`.trim();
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

function pickMode(value: unknown): RawClassification["mode"] {
  const mode = clean(value, 40);
  if (mode === "contextual_qa" || mode === "news_research" || mode === "revamp_story") return mode;
  return "conversational_chat";
}

export async function planNewsResearch(
  input: NewsChatContext,
  deps: ClassifyDeps = {},
): Promise<NewsResearchPlan> {
  const message = input.message.trim();
  const context: NewsChatContext = { ...input, message };
  const client = deps.client ?? geminiClient;
  const allowCloudflareFallback =
    deps.allowCloudflareFallback ?? (deps.client ? false : true);

  let raw: RawClassification;
  try {
    const result = await withTimeout(
      generateNewsJson<Record<string, unknown>>({
        name: "news intent",
        system:
          "You are MailCall Newspaper's editorial assistant. Never invent facts. Return valid JSON only.",
        prompt: buildPrompt(context),
        schema: PLAN_SCHEMA,
        temperature: 0.25,
        maxOutputTokens: 2400,
        parse: (parsed) => asRecord(parsed) ?? null,
        diagnose: () => "Unable to classify newsroom chat intent.",
        client,
        allowCloudflareFallback,
      }),
      CLASSIFY_TIMEOUT_MS,
    );

    const row = result.value;
    raw = {
      mode: pickMode(row.mode),
      reply: cleanReply(row.reply, 4500),
      category: clean(row.category, 60).toLowerCase(),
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
    raw = deterministicRaw(message, context);
  }

  return finalizePlan(raw, context);
}

export { CATEGORY_KEYWORDS };
