/**
 * Iterative, evidence-first research engine.
 *
 * Pipeline: query planning → search → structured extraction → deduplication →
 * relevance evaluation → source validation → content fetch → content relevance
 * check → evidence extraction → synthesis input. HTTP 200 from a search engine
 * is never treated as relevance, and a generic expansion never drops the
 * project topic.
 */

import { randomUUID } from "node:crypto";
import {
  DEFAULT_RESEARCH_BUDGET,
  claimKind,
  type Evidence,
  type ResearchBudget,
  type ResearchDossierV2,
  type ResearchGap,
} from "./types";
import { webRead, webSearch } from "@/server/research/agentReach";
import {
  buildTopicContext, expandQueries, planQueries, validateQuery, type TopicContext,
} from "@/server/research/queryPlanner";
import { dedupeResults, evaluateRelevance } from "@/server/research/relevance";
import { discoverSources, rankSources } from "@/server/research/sourceRanking";
import { logStep } from "@/server/observability/correlation";

export type SearchResult = {
  title: string; url: string; snippet: string;
  publisher?: string; domain?: string; query?: string;
  searchProvider?: string; retrievedAt?: string; publishedAt?: string;
};
export type ReadResult = { ok: boolean; url: string; title: string; text: string; failureClass?: string; detail?: string; error?: string };
export type ResearchEvent = {
  phase: "plan" | "search" | "reject" | "read" | "evidence" | "gap" | "stop";
  detail: string;
  iteration: number;
  counts: { queries: number; reads: number; evidence: number };
  queryId?: string;
};

export type ResearchDeps = {
  search?: (query: string, opts: { limit?: number; timeoutMs?: number; signal?: AbortSignal; region?: string }) => Promise<{ ok: boolean; results: SearchResult[]; error?: string; failureClass?: string; detail?: string }>;
  read?: (url: string, opts: { timeoutMs?: number; signal?: AbortSignal }) => Promise<ReadResult>;
  emit?: (event: ResearchEvent) => void;
  budget?: Partial<ResearchBudget>;
  signal?: AbortSignal;
  /** Principal-planned queries are topic-validated before execution. */
  plannedQueries?: string[];
  topicContext?: TopicContext;
  correlationId?: string;
};

const DIMENSIONS = [
  "industry overview", "market segments", "official trade data", "industry trends",
  "regional opportunities", "business models", "customer segments", "competitor landscape",
  "distribution", "cold chain", "packaging", "food safety", "market gaps",
  "commercial risks", "regulation", "languages and culture",
] as const;

const FALLBACK_KEYWORDS: Record<string, string[]> = {
  "industry overview": ["industry", "market", "sector"],
  "market segments": ["segment", "retail", "wholesale"],
  "official trade data": ["statistics", "trade", "exports"],
  "industry trends": ["trend", "growth", "2025", "2026"],
  "regional opportunities": ["region", "city", "coastal"],
  "business models": ["business model", "direct-to-consumer"],
  "customer segments": ["customer", "consumer", "audience"],
  "competitor landscape": ["competitor", "brand", "company"],
  distribution: ["distribution", "logistics", "supply chain"],
  "cold chain": ["cold chain", "refrigerat", "chilled"],
  packaging: ["packaging", "labelling", "label"],
  "food safety": ["food safety", "hygiene", "standard"],
  "market gaps": ["gap", "unmet", "underserved"],
  "commercial risks": ["risk", "cost", "seasonal"],
  regulation: ["regulation", "licence", "policy", "government"],
  "languages and culture": ["language", "cultural", "urdu", "english"],
};

function covered(evidence: readonly Evidence[], dimension: string, context: TopicContext): boolean {
  const specific = context.dimensions[dimension];
  const words = specific
    ? specific.split(" ").filter((word) => word.length > 3)
    : (FALLBACK_KEYWORDS[dimension] ?? [dimension]);
  return evidence.some((item) => {
    const text = `${item.claim} ${item.supportingEvidence}`.toLowerCase();
    return words.some((word) => text.includes(word));
  });
}

function findContradictions(evidence: readonly Evidence[]): string[] {
  const contradictions: string[] = [];
  const numeric = evidence.flatMap((item) => {
    const match = item.claim.match(/\b\d[\d,.]*\s*(?:tonnes?|tons?|million|billion|percent|%)\b/i);
    return match ? [{ item, value: match[0].toLowerCase() }] : [];
  });
  for (let index = 0; index < numeric.length; index += 1) {
    for (let other = index + 1; other < numeric.length; other += 1) {
      const a = numeric[index]!;
      const b = numeric[other]!;
      if (a.item.url === b.item.url || a.value === b.value) continue;
      if (a.item.claim.slice(0, 40).toLowerCase() !== b.item.claim.slice(0, 40).toLowerCase()) continue;
      const line = `Conflicting figures: ${a.value} (${a.item.url}) vs ${b.value} (${b.item.url}).`;
      if (!contradictions.includes(line)) contradictions.push(line);
      a.item.contradictoryEvidence.push(line);
      b.item.contradictoryEvidence.push(line);
    }
    if (contradictions.length >= 6) return contradictions;
  }
  return contradictions;
}

export function evidenceFromSearch(query: string, item: SearchResult, queryId?: string): Evidence {
  let domain = item.domain ?? "";
  try {
    if (!domain) domain = new URL(item.url).hostname.replace(/^www\./, "");
  } catch {
    domain = "";
  }
  const primary = /(?:^|\.)(?:gov|org|edu|int)(?:\.|$)/i.test(domain);
  return {
    id: `ev_${randomUUID()}`,
    claim: `${item.title}${item.snippet ? `: ${item.snippet.slice(0, 220)}` : ""}`,
    kind: "RESEARCHED_OBSERVATION",
    sourceTitle: item.title,
    url: item.url,
    publisher: item.publisher ?? domain ?? "unknown publisher",
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    retrievedAt: item.retrievedAt ?? new Date().toISOString(),
    supportingEvidence: item.snippet.slice(0, 400),
    confidence: primary ? 0.82 : 0.62,
    primary,
    contradictoryEvidence: [],
    query,
    ...(queryId ? { queryId } : {}),
    ...(item.searchProvider ? { searchProvider: item.searchProvider } : {}),
  };
}

export function evidenceFromRead(query: string, item: ReadResult, queryId?: string): Evidence {
  const text = item.text.replace(/\s+/g, " ").trim();
  const firstSentence = text.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ").slice(0, 260);
  return {
    id: `ev_${randomUUID()}`,
    claim: `${item.title}: ${firstSentence || "Page content retrieved; no extractable summary."}`,
    kind: "RESEARCHED_OBSERVATION",
    sourceTitle: item.title || item.url,
    url: item.url,
    publisher: (() => { try { return new URL(item.url).hostname.replace(/^www\./, ""); } catch { return "unknown publisher"; } })(),
    retrievedAt: new Date().toISOString(),
    supportingEvidence: text.slice(0, 700),
    confidence: /(?:^|\.)(?:gov|org|edu|int)(?:\.|$)/i.test(item.url) ? 0.88 : 0.68,
    primary: /(?:^|\.)(?:gov|org|edu|int)(?:\.|$)/i.test(item.url),
    contradictoryEvidence: [],
    query,
    ...(queryId ? { queryId } : {}),
  };
}

export function resolveGaps(evidence: readonly Evidence[], gaps: ResearchDossierV2["gaps"], context?: TopicContext): ResearchDossierV2["gaps"] {
  return gaps.map((gap) => ({
    ...gap,
    resolved: gap.resolved || covered(evidence, gap.dimension, context ?? buildTopicContext(gap.dimension)),
  }));
}

export function refreshSources(evidence: readonly Evidence[]): ResearchDossierV2["sources"] {
  return [...new Map(evidence.map((item) => [item.url, {
    title: item.sourceTitle, url: item.url, publisher: item.publisher,
    retrievedAt: item.retrievedAt, primary: item.primary,
  }])).values()].slice(0, 30);
}

export async function runIterativeResearch(
  input: { brief: string; industry: string; market: string; topicContext?: TopicContext },
  deps: ResearchDeps = {},
): Promise<ResearchDossierV2> {
  const started = Date.now();
  const jobId = `research_${randomUUID()}`;
  const budget: ResearchBudget = { ...DEFAULT_RESEARCH_BUDGET, ...deps.budget };
  const totalSignal = AbortSignal.timeout(budget.totalTimeoutMs);
  const signal = deps.signal ? AbortSignal.any([deps.signal, totalSignal]) : totalSignal;
  const search = deps.search ?? ((query, opts) => webSearch(query, opts));
  const read = deps.read ?? ((url, opts) => webRead(url, opts));
  const context = input.topicContext ?? buildTopicContext(input.brief, input.industry, input.market);
  const queries: string[] = [];
  const reads: string[] = [];
  const evidence: Evidence[] = [];
  const rejectedResults: string[] = [];
  const gaps: ResearchGap[] = DIMENSIONS.map((dimension) => ({
    dimension, whyItMatters: `Sufficient ${dimension} evidence is needed for a defensible recommendation.`,
    attemptedQueries: [], resolved: false,
  }));
  let queriesUsed = 0;
  let readsUsed = 0;
  let iteration = 0;
  let stoppedBecause: ResearchDossierV2["stoppedBecause"] = "budget-exhausted";
  let note = "";

  const emit = (phase: ResearchEvent["phase"], detail: string, queryId?: string): void => {
    deps.emit?.({ phase, detail, iteration, counts: { queries: queriesUsed, reads: readsUsed, evidence: evidence.length }, ...(queryId ? { queryId } : {}) });
  };
  logStep("research.plan", "start", `${jobId}: ${context.label} in ${context.market || "unspecified market"}.`);

  const supplied = deps.plannedQueries ?? planQueries(context, budget.maxQueries);
  const queue: string[] = [];
  for (const query of supplied) {
    if (validateQuery(query, context).valid) queue.push(query);
    else {
      const reason = validateQuery(query, context).reason;
      note = `${note} Rejected topic-losing query "${query.slice(0, 100)}": ${reason}.`.trim();
      emit("reject", `Rejected query that lost project context: ${query.slice(0, 120)}`);
    }
  }

  while (iteration < budget.maxIterations && !signal.aborted) {
    iteration += 1;
    emit("plan", `Iteration ${iteration}: ${queue.length} topic-validated queries for ${context.label}${context.market ? ` in ${context.market}` : ""}.`);
    const batchSize = Math.min(4, budget.concurrency * 2, Math.max(0, budget.maxQueries - queriesUsed));
    const batch = queue.splice(0, batchSize);
    if (batch.length === 0) break;

    for (let offset = 0; offset < batch.length; offset += budget.concurrency) {
      if (signal.aborted || queriesUsed >= budget.maxQueries) break;
      const group = batch.slice(offset, offset + budget.concurrency);
      const settled = await Promise.allSettled(group.map(async (query) => {
        if (queriesUsed >= budget.maxQueries || signal.aborted) return;
        queriesUsed += 1;
        const queryId = `query_${randomUUID()}`;
        if (!queries.includes(query)) queries.push(query);
        gaps.find((gap) => !gap.resolved)?.attemptedQueries.push(query);
        emit("search", `Searching: ${query}`, queryId);
        logStep("research.search", "search", `${queryId}: ${query}`);
        const result = await search(query, { limit: 6, timeoutMs: budget.perCallTimeoutMs, signal, region: "wt-wt" });
        if (!result.ok || !result.results.length) {
          note = `${note} Search failed for "${query.slice(0, 80)}": ${result.failureClass ?? "unavailable"}${result.detail ? ` — ${result.detail}` : ""}.`.trim();
          logStep("research.search", "unavailable", `${queryId}: ${result.failureClass ?? "unavailable"}`, result.failureClass);
          return;
        }
        const unique = dedupeResults(result.results).slice(0, 6);
        for (const item of unique) {
          const relevance = evaluateRelevance({ ...item, context, subtopic: context.dimensions[gaps.find((gap) => gap.attemptedQueries.includes(query))?.dimension ?? ""] });
          if (!relevance.accepted) {
            rejectedResults.push(`${item.url}: ${relevance.reasons.join("; ")}`);
            logStep("research.relevance", "reject", `${queryId}: ${item.url.slice(0, 160)} — ${relevance.reasons.join("; ")}`);
            continue;
          }
          if (evidence.length >= Math.max(3, Math.floor(budget.maxEvidence * 0.6))) break;
          const added = evidenceFromSearch(query, item, queryId);
          if (!evidence.some((existing) => existing.url === added.url && existing.claim === added.claim)) evidence.push(added);
        }
        emit("evidence", `${unique.length} result(s) returned, ${evidence.length} relevant evidence record(s) so far.`, queryId);
      }));
      for (const outcome of settled) {
        if (outcome.status === "rejected") note = `${note} A research query failed.`.trim();
      }
    }

    // Discover authoritative sources only through real search results.
    if (iteration === 1) {
      const discovered = await discoverSources(context, (query, opts) => search(query, { ...opts, signal }) as never, Math.min(12_000, budget.perCallTimeoutMs));
      for (const source of rankSources(discovered.map((item) => ({ ...item, relevanceScore: evaluateRelevance({ ...item, context }).score })), context)) {
        if (readsUsed >= budget.maxReads || signal.aborted) break;
        const relevance = evaluateRelevance({ ...source, context });
        if (!relevance.accepted) continue;
        await fetchAndEvaluate(source.url, "authority-discovery", `query_${randomUUID()}`);
      }
    }

    const candidates = rankSources(
      [...new Map(evidence.map((item) => [item.url, {
        url: item.url, title: item.sourceTitle, relevanceScore: 0.6,
        primary: item.primary, query: item.query, queryId: item.queryId,
      }])).values()].filter((item) => !reads.includes(item.url)),
      context,
    ).slice(0, Math.min(4, Math.max(0, budget.maxReads - readsUsed)));

    for (const candidate of candidates) {
      if (signal.aborted || readsUsed >= budget.maxReads || evidence.length >= budget.maxEvidence) break;
      await fetchAndEvaluate(candidate.url, candidate.query ?? "", candidate.queryId);
    }

    async function fetchAndEvaluate(url: string, query: string, queryId?: string): Promise<void> {
      if (readsUsed >= budget.maxReads || reads.includes(url) || signal.aborted) return;
      readsUsed += 1;
      reads.push(url);
      emit("read", `Reading source: ${url}`, queryId);
      logStep("research.read", "fetch", `${queryId ?? "unknown"}: ${url.slice(0, 200)}`);
      try {
        const page = await read(url, { timeoutMs: budget.perCallTimeoutMs, signal });
        if (!page.ok) {
          note = `${note} Read failed for ${url.slice(0, 120)}: ${page.failureClass ?? "crawl-failure"} ${page.detail ?? page.error ?? ""}.`.trim();
          logStep("research.read", "failed", `${url.slice(0, 160)}: ${page.failureClass ?? "crawl-failure"}`, page.failureClass);
          return;
        }
        const relevance = evaluateRelevance(
          { title: page.title, snippet: "", url, content: page.text, context, subtopic: query },
          "content",
        );
        if (!relevance.accepted || page.text.length < 80) {
          rejectedResults.push(`${url}: content rejected — ${relevance.reasons.join("; ")}`);
          logStep("research.content", "reject", `${url.slice(0, 160)}: ${relevance.reasons.join("; ")}`);
          return;
        }
        const record = evidenceFromRead(query, page, queryId);
        evidence.push(record);
        emit("evidence", `Captured ${record.primary ? "primary" : "secondary"} evidence from ${record.publisher} (${url}).`, queryId);
        logStep("research.evidence", "accept", `${url.slice(0, 160)} — score ${relevance.score.toFixed(2)}`);
      } catch (error) {
        note = `${note} Page read failed for ${url.slice(0, 120)}.`.trim();
        logStep("research.read", "failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
      }
    }

    for (const gap of gaps) gap.resolved = covered(evidence, gap.dimension, context);
    const openGaps = gaps.filter((gap) => !gap.resolved);
    emit("gap", `${gaps.length - openGaps.length}/${gaps.length} evidence dimensions covered; ${openGaps.length} gap(s) open.`);
    if (openGaps.length === 0) {
      stoppedBecause = "no-gaps";
      break;
    }
    if (iteration >= budget.maxIterations || queriesUsed >= budget.maxQueries || evidence.length >= budget.maxEvidence) {
      stoppedBecause = "budget-exhausted";
      break;
    }
    const followUps = expandQueries(openGaps, context, 6).filter((query) => validateQuery(query, context).valid);
    queue.push(...followUps.filter((query) => !queries.includes(query)));
  }

  if (signal.aborted) stoppedBecause = "cancelled";
  if (evidence.length === 0 && stoppedBecause !== "cancelled") stoppedBecause = "insufficient-coverage";
  const contradictions = findContradictions(evidence);
  emit("stop", `Research stopped: ${stoppedBecause} after ${iteration} iteration(s), ${evidence.length} relevant evidence record(s).`);
  logStep("research.stop", stoppedBecause, `${jobId}: ${evidence.length} evidence record(s), ${rejectedResults.length} rejected result(s).`);

  return {
    jobId,
    brief: input.brief,
    industry: input.industry,
    market: context.market,
    iterations: iteration,
    queries,
    reads,
    evidence: evidence.slice(0, budget.maxEvidence),
    gaps: gaps.map((gap) => ({ ...gap, attemptedQueries: [...new Set(gap.attemptedQueries)] })),
    contradictions,
    sources: refreshSources(evidence),
    budgetUsed: { queries: queriesUsed, reads: readsUsed, iterations: iteration, elapsedMs: Date.now() - started },
    stoppedBecause,
    note: `${note} Subject: ${context.label}. Rejected ${rejectedResults.length} irrelevant result(s). ${rejectedResults.slice(0, 3).join(" | ")}`.trim(),
  };
}

/** Compact, key-free digest for model prompts. Never presents inference as fact. */
export function evidenceDigest(dossier: ResearchDossierV2, limit = 6000): string {
  const lines = dossier.evidence.slice(0, 30).map((item) =>
    `[${claimKind(item.kind)}${item.queryId ? ` ${item.queryId}` : ""}] ${item.claim} — ${item.sourceTitle} (${item.publisher}, ${item.url}, ${item.primary ? "primary" : "secondary"}, confidence ${item.confidence.toFixed(2)})`,
  );
  const gapLines = dossier.gaps.filter((gap) => !gap.resolved).map((gap) => `OPEN GAP: ${gap.dimension}`);
  const conflictLines = dossier.contradictions.map((item) => `CONTRADICTION: ${item}`);
  return [...lines, ...conflictLines, ...gapLines].join("\n").slice(0, limit);
}
