import { describe, expect, it } from "vitest";
import { buildTopicContext, planQueries } from "@/server/research/queryPlanner";
import { runIterativeResearch, type SearchResult } from "../research";

const CASES = [
  "I want to open a brand of fish in Pakistan.",
  "I have birds. So I want to open a brand to sell birds in Pakistan.",
  "I want to launch a premium sportswear company.",
  "I want to open a luxury bridal boutique in Qatar.",
  "I want to build an AI SaaS business.",
  "I want to start a bottled drinking water business.",
];

function searchFor(query: string): { ok: boolean; results: SearchResult[] } {
  const market = /pakistan/i.test(query) ? "Pakistan" : /qatar/i.test(query) ? "Qatar" : "";
  const relevant: SearchResult = {
    title: `${query.slice(0, 70)} — market briefing`,
    url: `https://example.org/${encodeURIComponent(query.slice(0, 40))}`,
    snippet: `${market} industry briefing for ${query.slice(0, 60)}.`,
    domain: "example.org",
    publisher: "example.org",
  };
  const irrelevant: SearchResult = {
    title: "Satellite internet competition and tobacco regulations",
    url: "https://example.com/unrelated-news",
    snippet: "Automobile launches and genetically modified cotton exports.",
    domain: "example.com",
    publisher: "example.com",
  };
  return { ok: true, results: [relevant, irrelevant] };
}

describe("cross-industry research isolation", () => {
  it("creates distinct, topic-preserving plans for six industries", () => {
    const plans = CASES.map((brief) => {
      const context = buildTopicContext(brief, brief, "");
      return context;
    });
    const queries = plans.map((context) => planQueries(context, 4).join("|"));
    expect(new Set(queries).size).toBe(CASES.length);
    expect(queries[0]).toMatch(/fish|seafood|aquaculture/i);
    expect(queries[1]).toMatch(/bird/i);
    expect(queries[4]).toMatch(/saas|software|ai/i);
  });

  it("keeps bird and fish evidence isolated and rejects irrelevant pages", async () => {
    const bird = await runIterativeResearch(
      { brief: CASES[1]!, industry: "birds", market: "Pakistan" },
      { search: async (query) => searchFor(query), read: async (url) => ({ ok: false, url, title: "", text: "", failureClass: "crawl-failure" as const }),
        budget: { maxIterations: 1, maxQueries: 4, maxReads: 0, maxEvidence: 8 }, correlationId: "bird-chat" },
    );
    const fish = await runIterativeResearch(
      { brief: CASES[0]!, industry: "fish", market: "Pakistan" },
      { search: async (query) => searchFor(query), read: async (url) => ({ ok: false, url, title: "", text: "", failureClass: "crawl-failure" as const }),
        budget: { maxIterations: 1, maxQueries: 4, maxReads: 0, maxEvidence: 8 }, correlationId: "fish-chat" },
    );
    expect(bird.evidence.length).toBeGreaterThan(0);
    expect(fish.evidence.length).toBeGreaterThan(0);
    expect(bird.jobId).not.toBe(fish.jobId);
    expect(bird.evidence.some((item) => /fish|seafood|aquaculture/i.test(item.claim))).toBe(false);
    expect(fish.evidence.some((item) => /pet birds|ornamental birds|bird shops/i.test(item.claim))).toBe(false);
    expect(bird.evidence.every((item) => !item.url.includes("unrelated-news"))).toBe(true);
    expect(bird.note).toMatch(/Rejected \d+ irrelevant result/);
  });

  it("does not give a technology project food-industry evidence", async () => {
    const saas = await runIterativeResearch(
      { brief: CASES[4]!, industry: "saas", market: "" },
      { search: async (query) => searchFor(query), read: async (url) => ({ ok: false, url, title: "", text: "" }),
        budget: { maxIterations: 1, maxQueries: 3, maxReads: 0, maxEvidence: 6 }, correlationId: "saas-chat" },
    );
    expect(saas.evidence.some((item) => /fish|bird|water|bridal/i.test(item.claim))).toBe(false);
    expect(saas.evidence.every((item) => item.queryId !== undefined)).toBe(true);
  });
});
