import { describe, expect, it } from "vitest";
import { buildTopicContext, expandQueries, planQueries, validateQuery } from "../queryPlanner";

describe("topic-preserving query planner", () => {
  const context = buildTopicContext(
    "I have birds. So I want to open a brand to sell birds in Pakistan.",
    "bird business", "Pakistan",
  );

  it("keeps the bird subject and Pakistan in every planned query", () => {
    const queries = planQueries(context, 12);
    expect(queries.length).toBeGreaterThan(3);
    for (const query of queries) {
      expect(validateQuery(query, context).valid).toBe(true);
      expect(query.toLowerCase()).toMatch(/bird/);
      expect(query.toLowerCase()).toContain("pakistan");
    }
    expect(queries.join(" ")).toMatch(/pet birds|ornamental birds|captivebred|captive-bred/i);
  });

  it("rejects the logged generic expansions", () => {
    for (const bad of [
      "business models evidence Pakistan business models",
      "market segments evidence Pakistan market segments",
      "customer segments evidence Pakistan",
      "bird market trends in India",
    ]) {
      expect(validateQuery(bad, context).valid).toBe(false);
    }
  });

  it("generates topic-specific gap queries rather than bare dimension labels", () => {
    const queries = expandQueries([
      { dimension: "business models" }, { dimension: "regulation" }, { dimension: "customer segments" },
    ], context, 6);
    expect(queries.length).toBeGreaterThan(1);
    for (const query of queries) {
      expect(query.toLowerCase()).toContain("bird");
      expect(query.toLowerCase()).toContain("pakistan");
    }
    expect(queries.join(" ")).toMatch(/permits|wildlife|customer segments|business models/i);
  });

  it("creates different plans for different industries", () => {
    const plans = [
      "fish brand in Pakistan", "pet bird brand in Pakistan", "premium sportswear company",
      "luxury bridal boutique in Qatar", "AI SaaS business", "mineral water business",
    ].map((brief) => planQueries(buildTopicContext(brief, brief, ""), 4).join("|"));
    expect(new Set(plans).size).toBe(plans.length);
    expect(plans[0]).toMatch(/fish|seafood|aquaculture/i);
    expect(plans[1]).toMatch(/bird/i);
    expect(plans[2]).toMatch(/sportswear|apparel/i);
    expect(plans[5]).toMatch(/water/i);
  });
});
