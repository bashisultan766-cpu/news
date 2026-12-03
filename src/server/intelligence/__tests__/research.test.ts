import { describe, expect, it } from "vitest";
import { runIterativeResearch, type ReadResult, type ResearchEvent, type SearchResult } from "../research";

const SEARCH: SearchResult[] = [
  { title: "Pakistan Marine Fisheries Department fleet statistics", url: "https://www.marine-fisheries.gov.pk/stats", snippet: "Official marine fisheries statistics and exports programme." },
  { title: "Frozen seafood retail cold chain in Karachi", url: "https://example.com/karachi-cold-chain", snippet: "Frozen fish retail distribution and cold chain constraints." },
  { title: "Urdu and Sindhi naming for coastal consumers", url: "https://example.org/language", snippet: "Local languages and cultural fit for seafood brands." },
];

function searchStub(calls: string[]) {
  return async (query: string): Promise<{ ok: boolean; results: SearchResult[] }> => {
    calls.push(query);
    return { ok: true, results: SEARCH.map((item) => ({ ...item, snippet: `${item.snippet} Query: ${query}` })) };
  };
}

const readStub = async (url: string): Promise<ReadResult> => ({
  ok: true, url, title: `Primary source ${url}`, text: "Pakistan detailed official statistics, fisheries, seafood, distribution and cold chain information. ".repeat(6),
});

describe("iterative research engine", () => {
  it("runs multiple queries, reads primary sources and records structured evidence", async () => {
    const calls: string[] = [];
    const events: ResearchEvent[] = [];
    const dossier = await runIterativeResearch(
      { brief: "I want to open a brand of fish in Pakistan.", industry: "fish/seafood", market: "Pakistan" },
      { search: searchStub(calls), read: readStub, emit: (event) => events.push(event),
        budget: { maxIterations: 1, maxQueries: 4, maxReads: 3, maxEvidence: 12 } },
    );
    expect(calls.length).toBeGreaterThan(1);
    expect(dossier.queries.length).toBeGreaterThan(1);
    expect(dossier.evidence.length).toBeGreaterThan(0);
    expect(dossier.reads.length).toBeGreaterThan(0);
    for (const item of dossier.evidence) {
      expect(item.url).toMatch(/^https?:\/\//);
      expect(item.claim.length).toBeGreaterThan(3);
      expect(item.retrievedAt).toBeTruthy();
      expect(item.confidence).toBeGreaterThan(0);
      expect(Array.isArray(item.contradictoryEvidence)).toBe(true);
    }
    expect(dossier.evidence.some((item) => item.primary)).toBe(true);
    expect(events.some((event) => event.phase === "gap")).toBe(true);
    expect(events.some((event) => event.phase === "read")).toBe(true);
  });

  it("uses gap-driven follow-up queries rather than repeating one search", async () => {
    const calls: string[] = [];
    const narrowSearch = async (query: string): Promise<{ ok: boolean; results: SearchResult[] }> => {
      calls.push(query);
      return { ok: true, results: [{ title: "Sportswear fabric supplier", url: `https://example.com/${calls.length}`, snippet: "A single supplier listing." }] };
    };
    const dossier = await runIterativeResearch(
      { brief: "sportswear company", industry: "sportswear", market: "Europe" },
      { search: narrowSearch, read: readStub, budget: { maxIterations: 3, maxQueries: 8, maxReads: 8, maxEvidence: 20 } },
    );
    expect(dossier.iterations).toBeGreaterThan(1);
    expect(new Set(dossier.queries).size).toBeGreaterThan(2);
    expect(dossier.gaps.length).toBeGreaterThan(5);
    expect(dossier.stoppedBecause).not.toBe("error");
  });

  it("respects the resource budget and cancellation", async () => {
    const calls: string[] = [];
    const dossier = await runIterativeResearch(
      { brief: "bottled water brand", industry: "water", market: "Pakistan" },
      { search: searchStub(calls), read: readStub, budget: { maxIterations: 2, maxQueries: 2, maxReads: 1, maxEvidence: 4 } },
    );
    expect(dossier.budgetUsed.queries).toBeLessThanOrEqual(2);
    expect(dossier.budgetUsed.reads).toBeLessThanOrEqual(1);

    const controller = new AbortController();
    controller.abort();
    const cancelled = await runIterativeResearch(
      { brief: "bridal couture", industry: "bridal", market: "Qatar" },
      { search: searchStub([]), read: readStub, signal: controller.signal },
    );
    expect(cancelled.stoppedBecause).toBe("cancelled");
    expect(cancelled.evidence.length).toBe(0);
  });

  it("produces different planned search angles for different industries", async () => {
    const plans: string[][] = [];
    for (const brief of [
      "fish brand in Pakistan", "premium sportswear company", "luxury bridal boutique in Qatar",
      "AI SaaS business", "bottled drinking water business",
    ]) {
      const calls: string[] = [];
      await runIterativeResearch(
        { brief, industry: brief, market: "Pakistan" },
        { search: searchStub(calls), read: readStub, budget: { maxIterations: 1, maxQueries: 3, maxReads: 0, maxEvidence: 3 } },
      );
      plans.push([...new Set(calls)]);
    }
    for (let index = 0; index < plans.length; index += 1) {
      for (let other = index + 1; other < plans.length; other += 1) {
        expect(plans[index]!.filter((query) => plans[other]!.includes(query))).toEqual([]);
      }
    }
    expect(plans[0]!.join(" ")).toMatch(/fisheries|seafood/i);
    expect(plans[3]!.join(" ")).toMatch(/saas|software|ai/i);
  });
});
