/**
 * Deterministic relevance gate for search results and fetched content.
 *
 * HTTP 200 is not evidence. A result must match the project's subject, stated
 * market and research intent before it may be fetched, and must pass a second
 * content-level check before it becomes evidence. Ranking never depends on the
 * temporarily unavailable Gemini model.
 */

import type { TopicContext } from "./queryPlanner";

export type RelevanceInput = {
  title: string;
  snippet?: string;
  url: string;
  content?: string;
  subtopic?: string;
  publishedAt?: string;
  context: TopicContext;
};

export type RelevanceResult = {
  accepted: boolean;
  score: number;
  reasons: string[];
  topicMatch: boolean;
  marketMatch: boolean;
  intentMatch: boolean;
  primary: boolean;
  supportingEvidence: string;
};

const UNRELATED_SIGNALS = [
  "satellite internet", "tobacco", "automobile", "car launch", "genetically modified cotton",
  "gm cotton", "cricket score", "football transfer", "stock tip",
];

function normalize(value: string): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

const STOPWORDS = new Set(["and", "the", "for", "with", "from", "into", "your", "that", "this"]);

function tokens(value: string): string[] {
  return [...new Set(normalize(value).split(" ").filter((token) => token.length > 2 && !STOPWORDS.has(token)))];
}

function subjectTokens(context: TopicContext): string[] {
  return tokens([...context.subjects, ...context.categories].join(" "));
}

function isPrimary(url: string): boolean {
  return /(^|\.)(gov(?:\.[a-z]{2})?|org|edu|int)(\/|$)|(?:^|\.)(?:fao\.org|who\.int|un\.org|gov\.pk)/i.test(url);
}

function hits(text: string, terms: readonly string[]): string[] {
  return terms.filter((term) => new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text));
}

/**
 * Score and gate one result. `stage: "search"` uses title/snippet; `stage:
 * "content"` additionally requires the fetched page to support the topic.
 */
export function evaluateRelevance(input: RelevanceInput, stage: "search" | "content" = "search"): RelevanceResult {
  const title = normalize(input.title);
  const snippet = normalize(input.snippet ?? "");
  const url = normalize(input.url);
  const content = normalize(input.content ?? "");
  const head = title + " " + snippet + " " + url;
  const all = head + " " + content;
  const topic = subjectTokens(input.context);
  // Core subject tokens carry the project identity. A generic category token
  // such as "retail" must never make a bird page look like fish evidence.
  const core = tokens(input.context.subjects.join(" "));
  const subtopic = input.subtopic ? tokens(input.subtopic) : [];
  const market = input.context.market ? normalize(input.context.market) : "";

  const topicHits = hits(head, topic);
  const coreHits = hits(head, core);
  const contentHits = hits(content, topic);
  const intentHits = hits(head, subtopic.length ? subtopic : topic);
  const primary = isPrimary(input.url);
  // Primary/authoritative domains may legitimately omit the market name in
  // body text (e.g. an FAO landing page); secondary sources must name it.
  const marketMatch = !market || all.includes(market) || (stage === "content" && primary);
  const topicMatch = topicHits.length > 0 && (core.length === 0 || coreHits.length > 0);
  const intentMatch = intentHits.length > 0;
  const unrelated = hits(all, UNRELATED_SIGNALS);

  let score = topicHits.length * 0.12 + coreHits.length * 0.16 + intentHits.length * 0.08 + (marketMatch ? 0.2 : -0.4);
  score += primary ? 0.15 : 0;
  score += input.publishedAt ? 0.05 : 0;
  if (topicHits.some((term) => title.includes(term))) score += 0.15;
  if (stage === "content") {
    score += contentHits.length * 0.1 + (content.length > 300 ? 0.1 : -0.2);
  }
  if (unrelated.length && topicHits.length < 2) score -= 0.6;
  score = Math.max(0, Math.min(1, Math.round(score * 100) / 100));

  const reasons: string[] = [];
  reasons.push(topicMatch ? `topic match: ${topicHits.slice(0, 4).join(", ")}` : "no project topic match");
  reasons.push(marketMatch ? `market ${market || "not required"} present` : `market ${market} absent`);
  reasons.push(intentMatch ? "intent match" : "no intent match");
  if (unrelated.length) reasons.push(`unrelated story signals: ${unrelated.join(", ")}`);
  if (primary) reasons.push("primary/authoritative domain");
  if (stage === "content") reasons.push(contentHits.length ? `content supports topic (${contentHits.slice(0, 4).join(", ")})` : "content does not mention the project topic");

  const accepted = topicMatch && marketMatch && (stage !== "content" || contentHits.length > 0)
    && score >= (stage === "content" ? 0.38 : 0.32)
    && !(unrelated.length > 0 && topicHits.length < 2);
  return {
    accepted, score, reasons, topicMatch, marketMatch, intentMatch, primary,
    supportingEvidence: `${input.title.slice(0, 180)} — ${input.url}${input.snippet ? ` — ${input.snippet.slice(0, 180)}` : ""}`,
  };
}

/** De-duplicate by canonical URL and near-identical title. */
export function dedupeResults<T extends { url: string; title: string }>(results: readonly T[]): T[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const kept: T[] = [];
  for (const result of results) {
    let url: string;
    try {
      const parsed = new URL(result.url);
      url = `${parsed.hostname.replace(/^www\./, "")}${parsed.pathname.replace(/\/$/, "")}`.toLowerCase();
    } catch {
      continue;
    }
    const title = normalize(result.title).slice(0, 90);
    if (seenUrls.has(url) || (title && seenTitles.has(title))) continue;
    seenUrls.add(url);
    if (title) seenTitles.add(title);
    kept.push(result);
  }
  return kept;
}
