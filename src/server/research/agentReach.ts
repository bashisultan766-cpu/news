/**
 * Fast research bridge for the branding harness.
 *
 * Every web lookup goes to the persistent Python FastAPI engine on
 * http://127.0.0.1:8001 (ddgs + crawl4ai). There are no child processes and no
 * binary paths. Results are cached on disk under data/cache/ so repeated name,
 * competitor and presence checks cost milliseconds, and all outbound queries
 * run with bounded concurrency rather than sequential waits.
 */

import { cached } from "./cache";
import { mapBoundedSettled } from "./concurrency";
import { researchEngineUrl } from "./config";

const SEARCH_TTL_MS = 10 * 60_000;
const READ_TTL_MS = 30 * 60_000;
const DEFAULT_TIMEOUT_MS = 12_000;

/** Structured web search result with provenance for every hit. */
export type WebSearchResult = {
  ok: boolean;
  results: Array<{
    title: string; url: string; snippet: string;
    publisher?: string; domain?: string; query?: string;
    searchProvider?: string; retrievedAt?: string; publishedAt?: string;
  }>;
  source: "live-web" | "unverified";
  query?: string;
  requestId?: string;
  error?: string;
  detail?: string;
  failureClass?: ResearchFailureClass;
};

export type ResearchFailureClass =
  | "invalid-url" | "unsupported-url" | "ssrf-rejection" | "missing-payload"
  | "invalid-max-chars" | "timeout" | "dns-failure" | "blocked-source"
  | "crawl-failure" | "http-error" | "unknown";

/** Public web read result with actionable, sanitized diagnostics. */
export type WebReadResult = {
  ok: boolean;
  url: string;
  title: string;
  text: string;
  source: "live-web" | "unverified";
  requestId?: string;
  failureClass?: ResearchFailureClass;
  detail?: string;
  error?: string;
};

export class ResearchEngineError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly failureClass: ResearchFailureClass,
    readonly detail: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = "ResearchEngineError";
  }
}

function redact(value: string): string {
  return String(value ?? "")
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .slice(0, 400);
}

function classifyResearchError(status: number, detail: string): ResearchFailureClass {
  const text = detail.toLowerCase();
  if (status === 400 || status === 422) {
    if (/ssrf|private|local address|blocked host/.test(text)) return "ssrf-rejection";
    if (/max_chars|max chars|character limit/.test(text)) return "invalid-max-chars";
    if (/url is required|source url|empty/.test(text)) return "missing-payload";
    if (/scheme|hostname|invalid url|unsupported/.test(text)) return "unsupported-url";
    if (/too short|length/.test(text)) return "invalid-url";
    return "invalid-url";
  }
  if (status === 403) return "blocked-source";
  if (status === 408 || status === 504 || /timeout|timed out/.test(text)) return "timeout";
  if (/dns|name resolution|enotfound/.test(text)) return "dns-failure";
  if (/crawl|scrape|fetch|read/.test(text)) return "crawl-failure";
  return "http-error";
}

/** Evidence hit from brand-presence verification. */
export interface EvidenceHit {
  url: string;
  title: string;
  snippet: string;
  matchStrength: "exact" | "partial";
}

/** Brand-presence verification result. */
export interface VerifyBrandPresenceResult {
  ok: boolean;
  brandName: string;
  evidence: EvidenceHit[];
  channels: {
    web: "live-web" | "unverified";
    socialDirect: "unverified";
  };
  error?: string;
}

/** Competitor summary derived from live pages. */
export interface CompetitorSummary {
  name: string;
  url: string;
  description: string;
  proofUrls: string[];
  visualTrends?: string[];
  packagingTrends?: string[];
}

/** Niche competitor exploration result. */
export interface ExploreNicheCompetitorsResult {
  ok: boolean;
  niche: string;
  competitors: CompetitorSummary[];
  trends2026: { visual: string[]; packaging: string[] };
  error?: string;
}

function stripMarkdownHeadings(value: string): string {
  return value.replace(/^\s*#{1,6}\s+.*$/gm, " ").replace(/\s+/g, " ").trim();
}

function isNoisyTrend(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 3 || (trimmed.length < 10 && /\d/.test(trimmed));
}

function signalFor(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([external, timeout]) : timeout;
}

async function postResearch<T>(
  path: string,
  body: Record<string, unknown>,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch(`${researchEngineUrl()}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: signalFor(opts.signal, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) {
    const body = redact(await response.text().catch(() => ""));
    const detail = body || `Research engine returned HTTP ${response.status}.`;
    throw new ResearchEngineError(
      `Research engine returned HTTP ${response.status}.`,
      response.status,
      classifyResearchError(response.status, detail),
      detail,
      String(response.headers.get("x-request-id") ?? "unknown"),
    );
  }
  return (await response.json()) as T;
}

/** Liveness probe for the local research engine. */
export async function isResearchEngineAvailable(timeoutMs = 4_000): Promise<boolean> {
  try {
    const response = await fetch(`${researchEngineUrl()}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!response.ok) return false;
    const health = (await response.json()) as { ok?: boolean };
    return health.ok === true;
  } catch {
    return false;
  }
}

/** Search the live web through the FastAPI engine. */
export async function webSearch(
  query: string,
  opts: { limit?: number; timeoutMs?: number; signal?: AbortSignal; region?: string } = {},
): Promise<WebSearchResult> {
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 20));
  const region = opts.region?.trim() || "wt-wt";
  const key = `${query.trim().toLowerCase()}|${limit}|${region}`;

  try {
    const payload = await cached("web-search", key, SEARCH_TTL_MS, async () => {
      const raw = await postResearch<{
        results?: Array<{ title?: unknown; url?: unknown; snippet?: unknown; source?: unknown; via?: unknown; publishedAt?: unknown }>;
        resultCount?: number;
      }>("/api/research/search", { query, region, language: "en", limit }, opts);
      return { ...raw, retrievedAt: new Date().toISOString() };
    });
    const retrievedAt = typeof payload.retrievedAt === "string" ? payload.retrievedAt : new Date().toISOString();
    const results = (payload.results ?? []).flatMap((item) => {
      const title = stripMarkdownHeadings(String(item.title ?? "")).slice(0, 240);
      const url = String(item.url ?? "").trim();
      if (!title || !/^https?:\/\//i.test(url)) return [];
      let domain = "";
      try {
        domain = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        domain = "";
      }
      return [{
        title,
        url,
        snippet: stripMarkdownHeadings(String(item.snippet ?? "")).slice(0, 300),
        publisher: String(item.source ?? (domain || "unknown publisher")).slice(0, 120),
        domain,
        query,
        searchProvider: typeof item.via === "string" ? item.via : "ddgs",
        retrievedAt,
        ...(typeof item.publishedAt === "string" ? { publishedAt: item.publishedAt } : {}),
      }];
    });
    return { ok: true, results, source: "live-web", query };
  } catch (error) {
    const engineError = error instanceof ResearchEngineError ? error : undefined;
    return {
      ok: false, results: [], source: "unverified", query,
      ...(engineError ? {
        failureClass: engineError.failureClass,
        detail: `${engineError.detail} (request ${engineError.requestId})`,
        requestId: engineError.requestId,
      } : {}),
      error: engineError?.detail ?? (error instanceof Error ? redact(error.message) : "Live web search was unavailable."),
    };
  }
}

/** Read one public page as clean text through the FastAPI engine. */
export async function webRead(
  url: string,
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<WebReadResult> {
  try {
    const payload = await cached("web-read", url.trim(), READ_TTL_MS, () =>
      postResearch<{ title?: unknown; text?: unknown; finalUrl?: unknown }>(
        "/api/research/read",
        { url, max_chars: 8_000 },
        { ...opts, timeoutMs: Math.max(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS, 45_000) },
      ),
    );
    return {
      ok: true,
      url: String(payload.finalUrl ?? url),
      title: stripMarkdownHeadings(String(payload.title ?? "")),
      text: stripMarkdownHeadings(String(payload.text ?? "")).slice(0, 4000),
      source: "live-web",
    };
  } catch (error) {
    const engineError = error instanceof ResearchEngineError ? error : undefined;
    const timeout = error instanceof Error && /timeout|timed out|abort/i.test(error.message);
    return {
      ok: false, url, title: "", text: "", source: "unverified",
      ...(engineError ? {
        failureClass: engineError.failureClass,
        detail: `${engineError.detail} (request ${engineError.requestId}, url ${url.slice(0, 200)})`,
        requestId: engineError.requestId,
      } : { failureClass: timeout ? "timeout" : "crawl-failure" }),
      error: engineError?.detail ?? (error instanceof Error ? redact(error.message) : "Live page read was unavailable."),
    };
  }
}

/**
 * Music / video / lyrics pages are content matches, not commercial brand
 * conflicts. A song titled like the brand must never hard-block a name.
 */
export function isNonBrandMediaUrl(url: string): boolean {
  return /open\.spotify\.com\/track\/|volumo\.com\/track\/|music\.apple\.com\/|soundcloud\.com\/|genius\.com\/|youtube\.com\/watch|youtu\.be\/|tiktok\.com\/@[^/]+\/video\//i.test(url);
}

/** Verify brand presence with concurrent web + social-platform queries. */
export async function verifyBrandPresence(input: {
  brandName: string;
  niche?: string;
  market?: string;
  signal?: AbortSignal;
}): Promise<VerifyBrandPresenceResult> {
  const { brandName, niche, market, signal } = input;
  const queries: string[] = [`"${brandName}" official website`];
  if (niche) queries.push(`"${brandName}" ${niche}`);
  if (market) queries.push(`"${brandName}" ${market}`);
  if (niche && market) queries.push(`"${brandName}" ${niche} ${market}`);
  // Social handle presence is investigated in parallel with the open web. The
  // channel remains honesty-labelled "unverified" unless a live page is found.
  queries.push(`site:instagram.com "${brandName}"`);
  queries.push(`site:linkedin.com/company "${brandName}"`);
  queries.push(`site:x.com "${brandName}"`);

  const settled = await mapBoundedSettled(queries.slice(0, 8), 5, (query) =>
    webSearch(query, { limit: 3, signal }),
  );
  const evidence: EvidenceHit[] = [];
  let webSource: "live-web" | "unverified" = "unverified";
  const brandLower = brandName.toLowerCase();

  for (const outcome of settled) {
    if (outcome.status !== "fulfilled" || !outcome.value.ok) continue;
    webSource = "live-web";
    for (const item of outcome.value.results) {
      const titleLower = item.title.toLowerCase();
      const snippetLower = item.snippet.toLowerCase();
      const isExact = !isNonBrandMediaUrl(item.url) &&
        (titleLower.includes(brandLower) || snippetLower.includes(brandLower));
      evidence.push({ url: item.url, title: item.title, snippet: item.snippet, matchStrength: isExact ? "exact" : "partial" });
    }
  }

  const uniqueEvidence = evidence.filter(
    (hit, index, list) => list.findIndex((other) => other.url === hit.url) === index,
  );
  return {
    ok: true,
    brandName,
    evidence: uniqueEvidence.slice(0, 10),
    channels: { web: webSource, socialDirect: "unverified" },
  };
}

/** Explore niche competitors and 2026 visual/packaging signals. */
export async function exploreNicheCompetitors(input: {
  niche: string;
  products?: string;
  market?: string;
  signal?: AbortSignal;
}): Promise<ExploreNicheCompetitorsResult> {
  const { niche, products, market, signal } = input;
  const query = [niche, products, market, "competitors 2026"].filter(Boolean).join(" ");
  const search = await webSearch(query, { limit: 5, signal });
  if (!search.ok) {
    return {
      ok: false,
      niche,
      competitors: [],
      trends2026: { visual: [], packaging: [] },
      error: "Competitor search was unavailable.",
    };
  }

  const topUrls = search.results.slice(0, 3).map((result) => result.url);
  const reads = await Promise.allSettled(topUrls.map((url) => webRead(url, { signal })));
  const competitors: CompetitorSummary[] = [];
  const seenNames = new Set<string>();

  for (const read of reads) {
    if (read.status !== "fulfilled" || !read.value.ok) continue;
    const page = read.value;
    const name = stripMarkdownHeadings(page.title)
      .split("–")[0]?.split("|")[0]?.split("-")[0]?.trim() || "Unknown";
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);
    const text = stripMarkdownHeadings(page.text).toLowerCase();
    const visualKeywords = ["minimal", "bold", "gradient", "3d", "motion", "neon", "retro", "typography", "monochrome"];
    const packagingKeywords = ["sustainable", "recyclable", "refillable", "minimalist", "smart", "qr", "nfc", "biodegradable"];
    const visualTrends = visualKeywords.filter((word) => text.includes(word));
    const packagingTrends = packagingKeywords.filter((word) => text.includes(word));
    competitors.push({
      name,
      url: page.url,
      description: stripMarkdownHeadings(page.text).slice(0, 500),
      proofUrls: [page.url],
      visualTrends: visualTrends.length ? visualTrends : undefined,
      packagingTrends: packagingTrends.length ? packagingTrends : undefined,
    });
  }

  const uniqueVisual = [...new Set(competitors.flatMap((item) => item.visualTrends ?? []))]
    .filter((trend) => !isNoisyTrend(trend));
  const uniquePackaging = [...new Set(competitors.flatMap((item) => item.packagingTrends ?? []))]
    .filter((trend) => !isNoisyTrend(trend));

  return {
    ok: true,
    niche,
    competitors,
    trends2026: { visual: uniqueVisual, packaging: uniquePackaging },
  };
}
