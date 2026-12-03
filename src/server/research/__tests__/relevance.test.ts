import { describe, expect, it } from "vitest";
import { buildTopicContext } from "../queryPlanner";
import { dedupeResults, evaluateRelevance } from "../relevance";

const birds = buildTopicContext("I have birds. So I want to open a brand to sell birds in Pakistan.", "birds", "Pakistan");
const fish = buildTopicContext("I want to open a brand of fish in Pakistan.", "fish", "Pakistan");
const tech = buildTopicContext("I want to build an AI SaaS business.", "saas", "");

describe("deterministic relevance gate", () => {
  it("accepts bird-market results and rejects the logged unrelated stories", () => {
    const good = evaluateRelevance({
      title: "Pakistan Pet Birds Health Market (2025-2031)", url: "https://www.6wresearch.com/industry-report/pakistan-pet-birds-health-market",
      snippet: "Pet birds market trends in Pakistan.", context: birds,
    });
    expect(good.accepted).toBe(true);
    expect(good.topicMatch).toBe(true);
    expect(good.marketMatch).toBe(true);

    const unrelated = [
      { title: "Satellite internet competition heats up", url: "https://example.com/satellite", snippet: "Pakistan broadband market" },
      { title: "Tobacco purchasing regulations notified", url: "https://example.com/tobacco", snippet: "Pakistan excise rules" },
      { title: "New automobile launches in Pakistan", url: "https://example.com/cars", snippet: "Car prices and specifications" },
      { title: "Genetically modified cotton approved", url: "https://example.com/cotton", snippet: "Pakistan agriculture export news" },
    ];
    for (const item of unrelated) {
      const result = evaluateRelevance({ ...item, context: birds });
      expect(result.accepted).toBe(false);
      expect(result.reasons.join(" ")).toMatch(/no project topic match|unrelated story signals/);
    }
  });

  it("does not cross-contaminate bird and fish projects", () => {
    const birdResult = {
      title: "Pakistan pet birds and ornamental bird market", url: "https://example.com/pet-birds",
      snippet: "Captive-bred birds and bird feed retail.",
    };
    expect(evaluateRelevance({ ...birdResult, context: birds }).accepted).toBe(true);
    expect(evaluateRelevance({ ...birdResult, context: fish }).accepted).toBe(false);

    const fishResult = {
      title: "Pakistan seafood exporters and fisheries value addition", url: "https://example.com/seafood",
      snippet: "Fish processing and cold chain.",
    };
    expect(evaluateRelevance({ ...fishResult, context: fish }).accepted).toBe(true);
    expect(evaluateRelevance({ ...fishResult, context: birds }).accepted).toBe(false);
  });

  it("re-checks fetched content before accepting it as evidence", () => {
    const page = {
      title: "Pet bird retail in Pakistan", url: "https://example.com/bird-shop",
      snippet: "", context: birds,
    };
    expect(evaluateRelevance({ ...page, content: "Car launches and satellite internet in Pakistan.", subtopic: "pet bird retail" }, "content").accepted).toBe(false);
    expect(evaluateRelevance({ ...page, content: "Pet bird shops in Pakistan sell captive-bred birds, feed and accessories.", subtopic: "pet bird retail" }, "content").accepted).toBe(true);
  });

  it("allows authoritative primary pages that omit the market name in body text", () => {
    const result = evaluateRelevance({
      title: "CITES bird trade guidance", url: "https://cites.org/guidance", snippet: "Captive-bred bird permits.",
      content: "Guidance on bird trade permits and aviculture.", context: birds,
    }, "content");
    expect(result.primary).toBe(true);
    expect(result.accepted).toBe(true);
  });

  it("deduplicates by URL and title", () => {
    const unique = dedupeResults([
      { title: "Bird market", url: "https://example.com/a" },
      { title: "Bird market", url: "https://example.com/a/" },
      { title: "Fish market", url: "https://example.com/b" },
    ]);
    expect(unique).toHaveLength(2);
  });

  it("accepts a genuinely software-relevant result for the SaaS context", () => {
    const result = evaluateRelevance({
      title: "AI SaaS workflow platform competitors", url: "https://example.com/saas",
      snippet: "Workflow software for teams.", context: tech,
    });
    expect(result.accepted).toBe(true);
  });
});
