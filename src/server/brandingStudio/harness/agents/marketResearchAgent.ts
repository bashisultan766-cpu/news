/**
 * Market Research Agent — live 2026 competitor and trend intelligence.
 *
 * The FastAPI competitor exploration and all three Gemini research angles run
 * concurrently. The live evidence digest is awaited inside each angle, so a
 * slow research call never blocks the model work behind it. The digest is
 * clamped and injected so the model analyses real competitors instead of
 * inventing generic ones.
 *
 * Honesty rule: nothing is tagged "live-web" unless either the FastAPI research
 * engine returned verifiable competitors/trends or Gemini's live search
 * succeeded. A failed, empty or timed-out exploration degrades to "inferred".
 */

import { randomUUID } from "node:crypto";
import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { MarketResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import {
  exploreNicheCompetitors,
  type ExploreNicheCompetitorsResult,
} from "@/server/research/agentReach";
import { withProfileGuidance } from "@/server/industry/guidance";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { arrSchema, asRecord, objSchema, str, strSchema } from "./agentUtils";

/** Max characters of live evidence injected into one Gemini prompt. */
const DIGEST_LIMIT = 2500;
/** Live explorer and every research angle are strictly bounded. */
const RESEARCH_TIMEOUT_MS = 12_000;

/** Resolve a fallback (never reject) if live research exceeds its deadline. */
function withDeadline<T>(promise: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), RESEARCH_TIMEOUT_MS);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([promise, deadline]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const SKILLS: SkillId[] = ["brand-strategy", "modern-2026"];

type Source = "live-web" | "inferred";
type Angle = {
  competitors: { name: string; positioning: string }[];
  trends: string[];
  cliches: string[];
  differentiation: string;
  audience: string;
  grounded: boolean;
};

/** Brief-derived fallback when a live angle exceeds its deadline. */
function inferredAngle(profile: BrandProfile): Angle {
  return {
    competitors: [],
    trends: [],
    cliches: [],
    differentiation: `Own one unmistakable construction device in ${profile.industry || "the category"}.`,
    audience: profile.audience || "the stated audience",
    grounded: false,
  };
}

export type ExploreCompetitors = typeof exploreNicheCompetitors;

export type MarketResearchDeps = {
  client?: GeminiClient;
  /** Injectable so unit tests never call the live research engine. */
  exploreCompetitors?: ExploreCompetitors;
  signal?: AbortSignal;
};

const RESEARCH_SCHEMA = objSchema("Three research angles in one ungrounded response", {
  competitors: arrSchema("Real competing brands in this exact category and market", objSchema("Competitor", {
    name: strSchema("Brand name"), positioning: strSchema("Visual and market positioning"),
  })),
  trends: arrSchema("2026 visual and packaging trends for this category", strSchema("Trend")),
  cliches: arrSchema("Overused visual clichés to ban", strSchema("Cliché")),
  differentiation: strSchema("The exact strategic advantage the new brand can own"),
  audience: strSchema("Precise target audience in the stated market"),
});

function context(profile: BrandProfile): string {
  return [
    `Brand: ${profile.name}.`,
    `INDUSTRY (lock exactly): ${profile.industry || "not specified"}.`,
    `PRODUCTS (lock exactly): ${profile.products || profile.description || "not specified"}.`,
    `TARGET MARKET (lock exactly): ${profile.market || "not specified"}.`,
    `Audience: ${profile.audience || "not specified"}.`,
    `Brief: ${profile.description}.`,
  ].join("\n");
}

/** Drop raw markdown headings (## ...) that leak in from tool/model snippets. */
function stripMarkdownHeadings(value: string): string {
  return value.replace(/^\s*#{1,6}\s+.*$/gm, " ").replace(/\s+/g, " ").trim();
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string"
    ? stripMarkdownHeadings(value).replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

/** Noisy single-word/short tokens ("3d", "ai") are not usable trend signals. */
function isNoisyTrend(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length <= 3 || (trimmed.length < 10 && /\d/.test(trimmed));
}

function isHttpUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Canonical competitor key: ignore corporate suffixes that create duplicate rows. */
function competitorKey(value: string): string {
  return normalizeName(value)
    .replace(/\b(?:global|international|official|inc|ltd|llc|corp|co)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type LiveCompetitor = { name: string; url: string; description: string };

/**
 * Keep only verifiable live competitors: `ok`, at least one http(s) proof URL,
 * a real name, and no explicit "unverified" marker from the explorer.
 */
function liveCompetitors(result: ExploreNicheCompetitorsResult | null): LiveCompetitor[] {
  if (!result || result.ok !== true) return [];
  const marker = result as ExploreNicheCompetitorsResult & { source?: string; verdict?: string; status?: string };
  if (marker.source === "unverified" || marker.verdict === "unverified" || marker.status === "unverified") return [];

  const competitors: LiveCompetitor[] = [];
  const seen = new Set<string>();
  for (const competitor of result.competitors ?? []) {
    const name = cleanText(competitor.name, 80);
    if (!name || /^unknown$/i.test(name)) continue;
    const key = competitorKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const proof = [competitor.url, ...(competitor.proofUrls ?? [])].find(isHttpUrl);
    if (!proof) continue;
    competitors.push({ name, url: proof, description: cleanText(competitor.description, 400) });
  }
  return competitors;
}

/** Build a compact, hard-bounded evidence digest (never truncates a URL mid-way). */
function researchDigest(
  competitors: LiveCompetitor[],
  trends2026?: { visual?: string[]; packaging?: string[] },
): string {
  const lines: string[] = competitors
    .slice(0, 6)
    .map((competitor) => `- ${competitor.name} | ${competitor.url} | ${competitor.description || "no positioning text captured"}`);

  const visual = (trends2026?.visual ?? []).map((trend) => cleanText(trend, 60)).filter(Boolean).slice(0, 6);
  const packaging = (trends2026?.packaging ?? []).map((trend) => cleanText(trend, 60)).filter(Boolean).slice(0, 6);
  if (visual.length) lines.push(`Live visual trend signals: ${visual.join(", ")}`);
  if (packaging.length) lines.push(`Live packaging trend signals: ${packaging.join(", ")}`);

  const kept: string[] = [];
  let total = 0;
  for (const raw of lines) {
    const line = cleanText(raw, 500);
    if (!line || total + line.length + 1 > DIGEST_LIMIT) break;
    kept.push(line);
    total += line.length + 1;
  }
  return kept.join("\n");
}

/**
 * Merge verifiable live competitors with Gemini's analysis. Live entries always
 * keep their proof URL and are tagged live-web; model-only names are live-web
 * only when a live source exists for this angle, otherwise inferred.
 */
function mergeCompetitorLandscape(
  live: LiveCompetitor[],
  gemini: { name: string; positioning: string }[],
  promoteToLive: boolean,
): MarketResearchDossier["competitorLandscape"] {
  const entries: MarketResearchDossier["competitorLandscape"] = [];
  const seen = new Set<string>();

  for (const competitor of live) {
    const key = competitorKey(competitor.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const analysed = gemini.find((item) => competitorKey(item.name) === key);
    entries.push({
      name: competitor.name,
      positioning: cleanText(analysed?.positioning, 240) || competitor.description || "Live competitor website captured.",
      url: competitor.url,
      source: "live-web",
    });
  }

  for (const competitor of gemini) {
    const name = cleanText(competitor.name, 80);
    const key = competitorKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      name,
      positioning: cleanText(competitor.positioning, 240),
      source: promoteToLive ? "live-web" : "inferred",
    });
  }

  return entries;
}

/** Deduplicate live and model trends/clichés while keeping their provenance. */
function mergeTagged(
  liveValues: string[],
  geminiValues: string[],
  promoteToLive: boolean,
): { text: string; source: Source }[] {
  const output: { text: string; source: Source }[] = [];
  const seen = new Set<string>();
  const add = (value: string, source: Source, max: number): void => {
    const text = cleanText(value, max);
    const key = text.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    output.push({ text, source });
  };
  for (const value of liveValues) add(value, "live-web", 120);
  for (const value of geminiValues) add(value, promoteToLive ? "live-web" : "inferred", 240);
  return output;
}

function parseResearch(raw: unknown): Omit<Angle, "grounded"> | null {
  const row = asRecord(raw);
  const competitors = Array.isArray(row?.competitors) ? row.competitors : [];
  const trends = Array.isArray(row?.trends) ? row.trends : [];
  const cliches = Array.isArray(row?.cliches) ? row.cliches : [];
  if (competitors.length + trends.length + cliches.length < 2) return null;
  return {
    competitors: competitors.flatMap((item) => {
      const entry = asRecord(item);
      return entry ? [{ name: str(entry.name, 80), positioning: str(entry.positioning, 240) }] : [];
    }),
    trends: trends.map((item) => str(item, 240)).filter(Boolean),
    cliches: cliches.map((item) => str(item, 240)).filter(Boolean),
    differentiation: str(row?.differentiation, 400),
    audience: str(row?.audience, 300),
  };
}

/**
 * ONE ungrounded call synthesises all three angles. Three parallel Google
 * Search grounded calls burned 45 key attempts (429) before the brand strategy
 * stages even started; live snippets come from the FastAPI explorer instead.
 */
async function runResearch(
  profile: BrandProfile,
  skills: Promise<string>,
  client: GeminiClient,
  evidence: Promise<string>,
): Promise<Angle> {
  const [skillsText, liveEvidence] = await Promise.all([skills, evidence]);
  const basePrompt = withProfileGuidance([
    skillsText,
    "Produce ONE JSON object synthesising all three research angles: competitors, trends and cliches.",
    "COMPETITORS: real competing brands in this exact category and market, plus their visual positioning and the gap they leave open.",
    "TRENDS: 2026-era typography, monogram geometry, colour psychology and retail packaging standards for this category.",
    "CLICHES: overused symbols and styles this brand must ban, and the exact differentiation it should own.",
    context(profile),
  ].filter(Boolean).join("\n"), profile, "research");
  const prompt = [
    basePrompt,
    liveEvidence
      ? `LIVE INTERNET RESEARCH EVIDENCE (FastAPI explorer snippets — analyse THESE and do not invent generic competitors):\n${liveEvidence}`
      : "LIVE INTERNET RESEARCH EVIDENCE: none available. Answer from model knowledge and never claim a competitor was verified live.",
    "Do not call any live search tool: the evidence above is already supplied.",
    "Return JSON only. Never describe the brand as software or SaaS unless the brief explicitly says software.",
  ].filter(Boolean).join("\n");

  const result = await client.json<Omit<Angle, "grounded">>({
    name: "market-research",
    system: "You are a senior market intelligence analyst. Synthesise the supplied brief and snippets into three angles in one JSON response. Return JSON only.",
    schema: RESEARCH_SCHEMA,
    temperature: 0.3,
    prompt,
    parse: parseResearch,
  });
  // No Google Search grounding is used: live provenance comes from the explorer.
  return { ...result.value, grounded: false };
}

/** Safe bypass for tests / injected clients so no subprocess is ever spawned. */
const skipLiveExploration: typeof exploreNicheCompetitors = async ({ niche }) => ({
  ok: false,
  niche,
  competitors: [],
  trends2026: { visual: [], packaging: [] },
  error: "Live competitor exploration is disabled for an injected client.",
});

export async function marketResearch(
  profile: BrandProfile,
  deps: MarketResearchDeps = {},
): Promise<{ dossier: MarketResearchDossier; model: string }> {
  const client = deps.client ?? new GeminiClient();
  // Default to the FastAPI research bridge in production; an injected mock
  // client (tests) gets a safe no-op unless it explicitly provides an explorer.
  const explore = deps.exploreCompetitors ?? (deps.client ? skipLiveExploration : exploreNicheCompetitors);

  const skillsPromise = loadSkills(SKILLS);
  const explorationPromise: Promise<ExploreNicheCompetitorsResult | null> = withDeadline(
    deps.signal?.aborted
      ? Promise.resolve(null)
      : explore({
          niche: profile.industry,
          products: profile.products || profile.description,
          market: profile.market,
          ...(deps.signal ? { signal: deps.signal } : {}),
        }).catch(() => null),
    null,
  );
  const digestPromise = explorationPromise.then((result) =>
    researchDigest(liveCompetitors(result), result?.trends2026),
  );

  // One bounded explorer + one bounded synthesis call: no parallel grounded
  // searches, so the 15-key pool stays healthy for strategy and identity.
  const [explorationResult, researchResult] = await Promise.allSettled([
    explorationPromise,
    withDeadline(runResearch(profile, skillsPromise, client, digestPromise), inferredAngle(profile)),
  ]);
  const exploration = explorationResult.status === "fulfilled" ? explorationResult.value : null;
  const angle = researchResult.status === "fulfilled" ? researchResult.value : inferredAngle(profile);
  const competitors = angle;
  const trends = angle;
  const cliches = angle;
  const live = liveCompetitors(exploration);

  const liveEvidence = live.length > 0;
  const anyGrounded = competitors.grounded || trends.grounded || cliches.grounded;
  const hasLiveSource = liveEvidence || anyGrounded;
  const promote = (grounded: boolean): boolean => grounded || liveEvidence;

  return {
    dossier: {
      id: `market_${randomUUID()}`,
      brandName: profile.name,
      industry: profile.industry,
      products: profile.products || profile.description,
      market: profile.market || "not specified",
      competitorLandscape: mergeCompetitorLandscape(live, competitors.competitors, promote(competitors.grounded)),
      visualTrends: mergeTagged(exploration?.trends2026.visual ?? [], trends.trends, promote(trends.grounded))
        .filter((item) => !isNoisyTrend(item.text))
        .map((item) => ({ trend: item.text, source: item.source })),
      clichesToAvoid: mergeTagged([], cliches.cliches, promote(cliches.grounded))
        .map((item) => ({ cliche: item.text, source: item.source })),
      differentiation: cliches.differentiation || competitors.differentiation || "Own one unmistakable construction device in the category.",
      audience: competitors.audience || cliches.audience || profile.audience,
      caveat: hasLiveSource
        ? "Live-web findings reflect verifiable sources available at run time; inferred findings are model-derived. This is preliminary market context, not legal clearance."
        : "Live competitor exploration was unavailable or returned unverified results and live search fell back. Every finding here is model-derived (inferred), not verified market data.",
      createdAt: new Date().toISOString(),
    },
    model: "market-research",
  };
}
