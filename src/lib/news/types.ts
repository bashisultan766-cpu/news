/**
 * Client-safe contracts for the Newsroom & Revamp workspace.
 *
 * JSON-only: no Node imports, no provider keys. Shared by Next.js routes,
 * server orchestrators, and the client workspace.
 */

export {
  COLUMNISTS,
  INMATE_CRITERIA,
  NEWSPAPERS,
  NEWS_CATEGORIES,
  PRIORITY_CHANNELS,
  categoryById,
  categoryLabel,
  columnistForCategory,
  findColumnistByName,
  isPriorityChannelDomain,
  newspaperById,
  type Columnist,
  type InmateCriterionId,
  type NewsCategory,
  type NewsCategoryId,
  type Newspaper,
  type NewspaperId,
} from "./catalog";

import type { InmateCriterionId, NewspaperId } from "./catalog";

export type NewsSource = {
  name: string;
  domain: string;
  url: string;
  direct?: boolean;
};

export type NewsVerification = {
  verified: boolean;
  sourceCount: number;
  badge: string;
  confidence: number;
  sources: NewsSource[];
};

export type InmateCriteriaEvaluation = {
  /** True only when all 8 inmate newspaper criteria pass. */
  allPassed: boolean;
  /** Score out of 8 (0..8). */
  passedCount: number;
  /** "green" = 100% passes criteria; "editorial" = notable/useful fill for inmates. */
  tier: "green" | "editorial";
  checks: Record<InmateCriterionId, boolean>;
  rationale?: string;
};

export type NewsStory = {
  id: string;
  rank: number;
  headline: string;
  summary: string;
  newspaper?: NewspaperId;
  category: string;
  region: string;
  sourceName: string;
  sourceUrl: string;
  imageUrl?: string | null;
  imageSourceCredit?: string | null;
  publishedAt?: string | null;
  publishedLabel?: string;
  verification: NewsVerification;
  /** True when the article comes from one of the 10 priority channels. */
  priorityChannel?: boolean;
  criteria?: InmateCriteriaEvaluation;
  score?: number;
  /** True for non-priority / single-source fills when fewer than 10 priority stories existed. */
  fallback?: boolean;
};

export type NewsSearchStats = {
  candidates: number;
  clusters: number;
  offTopicDropped: number;
  mergedDuplicates: number;
  feeds: number;
  priorityHits?: number;
};

export type NewsResearchRun = {
  id: string;
  newspaper?: NewspaperId;
  category: string;
  categoryLabel: string;
  region: string;
  regionLabel?: string;
  language?: string;
  query: string;
  stories: NewsStory[];
  note?: string | null;
  createdAt: string;
  elapsedMs?: number;
  stats?: NewsSearchStats;
};

export type NewsRevampTarget = {
  storyId: string;
  rank: number;
  headline: string;
};

export type NewsChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  at: string;
  kind?: "text" | "research" | "revamp" | "error";
  runId?: string;
  stories?: NewsStory[];
  revampTarget?: NewsRevampTarget;
};

export type NewsChatSummary = {
  id: string;
  title: string;
  newspaper?: NewspaperId;
  messageCount: number;
  storyCount: number;
  updatedAt: string;
};

/* ------------------------------------------------------------------ */
/* Text-only Columnist Revamp contracts (zero image generation)        */
/* ------------------------------------------------------------------ */

export type RevampImageSource = {
  /** Direct URL of the original article's photo (never AI-generated). */
  url: string | null;
  /** Photographer, wire agency, or outlet credit extracted from the original article. */
  credit: string;
  caption?: string;
  /** Original article page URL where the image lives. */
  pageUrl: string;
};

export type RevampArticle = {
  id: string;
  storyId: string;
  newspaper: NewspaperId;
  category: string;
  region: string;
  language: "en" | "es";
  /** Columnist strictly chosen from the 15 approved columnists. */
  columnistName: string;
  columnistBeat: string;
  /** Revamped Heading. */
  heading: string;
  /** Revamped Sub Heading. */
  subHeading: string;
  /** Full revamped editorial Description (clean prose). */
  description: string;
  paragraphs: string[];
  /** Extracted original image reference + credit (no image generation). */
  imageSource: RevampImageSource;
  originalHeadline: string;
  sourceUrl: string;
  sourceName: string;
  wordCount: number;
  createdAt: string;
  model: string;
  basis: "full-article" | "summary";
};

export type RevampArticlePreview = RevampArticle;

export type RevampStage = {
  stage: "scrape" | "rewrite";
  label: string;
  detail?: string;
};

export type NewsChatSession = {
  id: string;
  title: string;
  newspaper: NewspaperId;
  messages: NewsChatMessage[];
  runs: NewsResearchRun[];
  latestStories: NewsStory[];
  revamps: RevampArticle[];
  category: string;
  region: string;
  topic?: string;
  subQueries?: string[];
  seenStoryUrls?: string[];
  createdAt: string;
  updatedAt: string;
};

export type NewsChatRequest = {
  chatId?: string;
  message?: string;
  newspaper?: NewspaperId;
  categoryOverride?: string;
  region?: string;
  language?: string;
  editMessageId?: string;
};

export type NewsChatAction =
  | { type: "research"; runId: string; stories: NewsStory[] }
  | { type: "revamp"; target: NewsRevampTarget }
  | { type: "text" };

export type NewsChatResponse = {
  chat: NewsChatSession;
  action: NewsChatAction;
  engine?: { online: boolean; message?: string };
};

export type NewsChatGetResponse = {
  chat: NewsChatSession | null;
  chats: NewsChatSummary[];
};

export type NewsEngineStatus = {
  online: boolean;
  version?: string;
  crawl4ai?: boolean;
  scrapling?: boolean;
  trafilatura?: boolean;
  googlenewsdecoder?: boolean;
  agentReach?: boolean;
  message?: string;
};

export type NewsStatusResponse = {
  engine: NewsEngineStatus;
  gemini: { configured: boolean; available?: number; total?: number };
  cloudflareText: { configured: boolean; model?: string };
  storage: { persistent: boolean; chats: number };
};

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function storyByRank(stories: readonly NewsStory[], rank: number): NewsStory | undefined {
  return stories.find((story) => story.rank === rank);
}
