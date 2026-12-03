/**
 * Task-adaptive source ranking.
 *
 * No universal domain list: authority patterns depend on the research subject.
 * Candidate authoritative domains are *discovered* through search and only
 * become sources after retrieval and relevance checks in `research.ts`.
 */

import type { TopicContext } from "./queryPlanner";

export type DiscoveredSource = { title: string; url: string; domain: string; via: string };

const AUTHORITY_PATTERNS: Record<string, RegExp> = {
  "pet-birds": /(wildlife|cites|livestock|animal|veterinar|forest|environment|customs|legislation|gov\.pk|fao|oie|who)/i,
  "fish-seafood": /(fisheries|maritime|aquaculture|seafood|trade|tdap|pbs\.gov|fao|marine)/i,
  sportswear: /(textile|apparel|sportswear|standards|oeko|iso|trade)/i,
  "bridal-couture": /(fashion|textile|customs|trade|apparel|luxury|vogue|businessoffashion)/i,
  "ai-saas": /(software|data|privacy|standards|regulat|developer|cloud|iso|gdpr)/i,
  "bottled-water": /(water|who|fao|food|drinking|standards|quality|environment)/i,
  general: /(gov|edu|org|int|standards|statistics)/i,
};

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function authorityPattern(context: TopicContext): RegExp {
  return AUTHORITY_PATTERNS[context.label] ?? AUTHORITY_PATTERNS.general!;
}

export function isAuthority(url: string, context: TopicContext): boolean {
  return authorityPattern(context).test(domainOf(url));
}

/** Discover candidate primary sources from actual search results. */
export async function discoverSources(
  context: TopicContext,
  search: (query: string, opts: { limit?: number; timeoutMs?: number }) => Promise<{
    ok: boolean;
    results: { title: string; url: string; snippet: string }[];
  }>,
  timeoutMs = 20_000,
): Promise<DiscoveredSource[]> {
  const found: DiscoveredSource[] = [];
  for (const query of context.authorityQueries.slice(0, 4)) {
    try {
      const response = await search(query, { limit: 4, timeoutMs });
      if (!response.ok) continue;
      for (const result of response.results) {
        const domain = domainOf(result.url);
        if (!domain || !isAuthority(result.url, context)) continue;
        if (found.some((item) => item.domain === domain)) continue;
        found.push({ title: result.title, url: result.url, domain, via: "authority-discovery" });
      }
    } catch {
      // A failed discovery query is not a source; continue with other queries.
    }
  }
  return found.slice(0, 8);
}

/** Rank by authority, primary-domain status and explicit relevance score. */
export function rankSources<T extends { url: string; relevanceScore?: number; primary?: boolean }>(
  sources: readonly T[],
  context: TopicContext,
): T[] {
  return [...sources].sort((a, b) => {
    const authority = Number(isAuthority(b.url, context)) - Number(isAuthority(a.url, context));
    if (authority) return authority;
    const primary = Number(Boolean(b.primary)) - Number(Boolean(a.primary));
    if (primary) return primary;
    return (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0);
  });
}
