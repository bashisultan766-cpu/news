/**
 * Client-safe contracts for the News Revamp Agent.
 *
 * JSON-only: no Node imports, no provider keys. These types are shared by the
 * Next.js routes, the server orchestrator and the client workspace.
 */

export const NEWS_CATEGORIES = [
  { id: "global", label: "Global", shortLabel: "Global", region: "wt-wt", language: "en" },
  { id: "white-americans", label: "White Americans / US Demographics", shortLabel: "White Americans", region: "us-en", language: "en" },
  { id: "arab", label: "Arab & Middle East", shortLabel: "Arab", region: "xa-ar", language: "en" },
  { id: "african-black", label: "African & Black Community", shortLabel: "African / Black", region: "za-en", language: "en" },
  { id: "spanish-latino", label: "Spanish / Hispanic / Latino", shortLabel: "Spanish / Latino", region: "es-es", language: "es" },
  { id: "urban-culture", label: "Urban Culture", shortLabel: "Urban", region: "us-en", language: "en" },
  { id: "us-sports", label: "US Sports", shortLabel: "US Sports", region: "us-en", language: "en" },
] as const;

export type NewsCategoryId = (typeof NEWS_CATEGORIES)[number]["id"];
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export function categoryById(id: string): NewsCategory | undefined {
  return NEWS_CATEGORIES.find((category) => category.id === id);
}

export function categoryLabel(id: string): string {
  return categoryById(id)?.label ?? (id === "custom" ? "Custom research" : "Global");
}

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

export type NewsStory = {
  id: string;
  rank: number;
  headline: string;
  summary: string;
  category: string;
  region: string;
  sourceName: string;
  sourceUrl: string;
  imageUrl?: string | null;
  publishedAt?: string | null;
  publishedLabel?: string;
  verification: NewsVerification;
  score?: number;
  /** True for explicitly badged Tier-1 single-source fills on large requests. */
  fallback?: boolean;
};

export type NewsSearchStats = {
  candidates: number;
  clusters: number;
  offTopicDropped: number;
  mergedDuplicates: number;
  feeds: number;
};

export type NewsResearchRun = {
  id: string;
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
  messageCount: number;
  storyCount: number;
  updatedAt: string;
};

/* ------------------------------------------------------------------ */
/* Revamp contracts                                                    */
/* ------------------------------------------------------------------ */

/**
 * Objective, visual-only scene evidence. Every prominent person's exact
 * facial appearance (age, ethnicity, hair, build, facial geometry, expression)
 * is captured, and verified public identity (name + role/team) is preserved
 * when the evidence and article context verify it so accurate likenesses are
 * rendered; nothing is invented and no third-party branding is reproduced.
 * It is the only source of facts for the vision-guided reconstruction mode.
 */
export type EditorialScene = {
  /** One dense paragraph describing only what is visibly present. */
  scene: string;
  cameraFraming: string;
  setting: string;
  lighting: string;
  subjects: string;
  action: string;
  wardrobe: string;
  weather: string;
  crowd: string;
  palette: string[];
};

/**
 * reference_edit   — the original article image was passed to the image editor
 *                    as the direct visual reference.
 * vision_fallback  — no usable reference existed, or the editor rejected it;
 *                    a vision/text scene description drove a fresh render.
 */
export type RevampImageMode = "reference_edit" | "vision_fallback";

export type RevampImageRole = "cover" | "inline";

export type RevampImage = {
  id: string;
  url: string;
  role: RevampImageRole;
  index: number;
  alt: string;
  caption?: string;
  prompt: string;
  mode: RevampImageMode;
  original?: {
    url: string;
    alt?: string;
    context?: string;
  };
  scene?: EditorialScene;
};

export type RevampBlock =
  | { type: "heading"; text: string }
  | { type: "paragraph"; text: string }
  | { type: "image"; imageId: string; caption?: string; afterParagraph: number };

export type RevampArticle = {
  id: string;
  storyId: string;
  headline: string;
  dek: string;
  byline?: string;
  originalHeadline: string;
  sourceUrl: string;
  sourceName: string;
  category: string;
  region: string;
  blocks: RevampBlock[];
  cover: RevampImage | null;
  images: RevampImage[];
  wordCount: number;
  createdAt: string;
  model: string;
  basis: "full-article" | "summary";
  imageErrors: string[];
};

/** Streamed before the generated images finish rendering. */
export type RevampArticlePreview = Omit<RevampArticle, "cover">;

export type RevampStage = {
  stage: "scrape" | "rewrite" | "vision" | "render";
  label: string;
  detail?: string;
  total?: number;
  completed?: number;
};

export type NewsChatSession = {
  id: string;
  title: string;
  messages: NewsChatMessage[];
  runs: NewsResearchRun[];
  latestStories: NewsStory[];
  revamps: RevampArticle[];
  category: string;
  region: string;
  /** Active research topic carried across turns. */
  topic?: string;
  /** Sub-queries generated for the active topic, reused on follow-ups. */
  subQueries?: string[];
  /** Source URLs already shown, excluded from follow-up results. */
  seenStoryUrls?: string[];
  createdAt: string;
  updatedAt: string;
};

export type NewsChatRequest = {
  chatId?: string;
  message?: string;
  /**
   * Set ONLY when a top UI category pill is explicitly clicked. A typed chat
   * message never carries a sticky category; typed topics always win.
   */
  categoryOverride?: string;
  region?: string;
  language?: string;
  /** Re-send from this user message: it and everything after it are replaced. */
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
  message?: string;
};

export type NewsStatusResponse = {
  engine: NewsEngineStatus;
  gemini: { configured: boolean };
  images: {
    configured: number;
    healthy: number;
    exhausted: number;
    activeLabel: string | null;
  };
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
