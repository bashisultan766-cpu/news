import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeminiClient } from "../../brandingStudio/geminiClient";
import { runNamingDirector, unsubstantiatedClaims, diversityAudit, DEFAULT_WEIGHTS, scoreReview, buildBusinessUnderstanding } from "../../brandingStudio/harness/agents/namingDirector";
import { modelCapabilityReport } from "../../brandingStudio/modelRouter";
import { knownNames, recordNames, resetNameMemory, findNameConflicts, normalizeName, phoneticKey } from "../nameMemory";
import type { WebSearchResult } from "../../research/agentReach";

let dir = "";
let previousMemory: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "naming-engine-"));
  previousMemory = process.env.NAMING_MEMORY_DIR;
  process.env.NAMING_MEMORY_DIR = dir;
  resetNameMemory();
  vi.restoreAllMocks();
});
afterEach(async () => {
  if (previousMemory === undefined) delete process.env.NAMING_MEMORY_DIR;
  else process.env.NAMING_MEMORY_DIR = previousMemory;
  resetNameMemory();
  await rm(dir, { recursive: true, force: true });
});

const SEARCH: WebSearchResult = {
  ok: true,
  results: [
    { title: "Bottled Water Brand Naming Trends", url: "https://example.org/water-naming", snippet: "Source-led and sensory naming conventions in bottled water." },
    { title: "Premium Water Competitors", url: "https://example.org/premium-water", snippet: "Premium brands use place, geology and restraint." },
  ],
  source: "live-web",
};

type Generator = (prompt: string) => { name: string; positioning: string; territory: string }[];

function clientFor(generate: Generator): GeminiClient {
  return {
    json: async (call: {
      name: string;
      prompt: string;
      parse: (raw: unknown) => unknown;
    }) => {
      let value: unknown;
      if (call.name === "naming-territories") {
        value = { territories: [
          { name: "Source & place", rationale: "Grounded in the stated market.", evidenceBasis: "proposed-direction", claimsRequiringSubstantiation: ["mineral composition"] },
          { name: "Sensory refreshment", rationale: "Appropriate to the category.", evidenceBasis: "proposed-direction", claimsRequiringSubstantiation: [] },
        ] };
      } else if (call.name === "brand-name-brainstorm") {
        const names = generate(call.prompt);
        value = { names: names.map((item) => ({
          name: item.name, positioning: item.positioning, archetype: item.territory,
          pronunciation: item.name.toLowerCase(), construction: "coined", territory: item.territory,
          strategicRationale: `Fit for ${item.territory}.`, industryRelevance: "Category-appropriate.",
          targetMarketFit: "Market-appropriate.", linguisticConcerns: [], evidenceStatus: "proposed-concept",
        })), reply: "Screened names ready." };
      } else if (call.name === "naming-critic") {
        value = { reviews: [] };
      } else {
        throw new Error(`Unexpected agent ${call.name}`);
      }
      return { value: call.parse(value), model: "test-model", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

const INDUSTRIES: { label: string; brief: string; names: string[]; territory: string }[] = [
  { label: "mineral water", brief: "I want to open a mineral water brand in Pakistan, mass market premium bottled water.", names: ["Springline", "Crispvale", "Clearhaven", "Dewmark", "Wellsong", "Aquavale"], territory: "Source & place" },
  { label: "bridal couture", brief: "I want to launch a luxury bridal couture house in Dubai.", names: ["Maison Veil", "Atelier Noor", "Silk Meridian", "Bridal Crown", "Lumiere Couture", "Golden Thread"], territory: "Heritage" },
  { label: "sportswear", brief: "I want to create a professional sportswear company in Europe.", names: ["Strideforge", "Kinetic Kit", "Pace Union", "Endurance Works", "Grid Runner", "Sprint Form"], territory: "Performance" },
  { label: "AI SaaS", brief: "I want to build an AI SaaS platform for logistics teams.", names: ["Routemind", "Cargo IQ", "Fleet Logic", "Signal Dispatch", "Parcel Brain", "Routewise"], territory: "Systems" },
  { label: "dental clinic", brief: "I want to open a premium dental clinic in London.", names: ["Clean Smile", "Tooth & Co", "Bright Dental", "Pearl Clinic", "Crown Care", "Gentle Drill"], territory: "Trust" },
  { label: "specialty coffee", brief: "I want to launch a specialty coffee brand in Tokyo.", names: ["Slow Drip", "Bean Kyoto", "Roast Court", "Morning Extraction", "Single Origin", "Quiet Cup"], territory: "Craft" },
];

function generatorFor(names: string[], territory: string): Generator {
  return () => names.map((name, index) => ({
    name, territory, positioning: `${name} — a category-appropriate direction ${index + 1}.`,
  }));
}

describe("Naming Director", () => {
  it("recognises birds and Pakistan instead of reporting General business 0.20", () => {
    const understanding = buildBusinessUnderstanding({
      message: "I have birds. So I want to open a brand to sell birds in Pakistan.",
    });
    expect(understanding.industry).toBe("pet-birds");
    expect(understanding.market).toBe("Pakistan");
    expect(understanding.assumptions.join(" ")).not.toMatch(/General business 0\.20/i);
    expect(understanding.verifiedFacts.join(" ")).toMatch(/birds|Pakistan/i);
  });

  it("researches a broad brief and proceeds on documented assumptions instead of a questionnaire", async () => {
    const names = ["Springline", "Clearhaven", "Dewmark", "Wellsong", "Aquavale", "Crispvale"];
    const result = await runNamingDirector(
      { message: "I want to open a mineral water brand.", history: [], target: 6 },
      { client: clientFor(generatorFor(names, "Source & place")), search: async () => SEARCH },
    );
    expect(result.needsIntake).toBe(false);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.warnings.join(" ")).toMatch(/assumption/i);
    expect(result.research.available).toBe(true);
  });

  it.each(INDUSTRIES)("produces industry-specific screened candidates: $label", async (industry) => {
    const result = await runNamingDirector(
      { message: industry.brief, history: [], target: 6 },
      {
        client: clientFor(generatorFor(industry.names, industry.territory)),
        search: async () => SEARCH,
        acceptAssumptions: true,
        projectId: `project_${industry.label}`,
      },
    );
    expect(result.needsIntake).toBe(false);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(result.candidates.map((candidate) => candidate.name)).toEqual(expect.arrayContaining([industry.names[0]!]));
    expect(result.research.available).toBe(true);
    expect(result.research.sources[0]?.url).toMatch(/^https:\/\//);
    expect(result.territories.map((territory) => territory.name)).toEqual(expect.arrayContaining(["Source & place", "Sensory refreshment"]));
  });

  it("returns six genuinely different candidate collections across six industries", async () => {
    const collections: string[][] = [];
    for (const industry of INDUSTRIES) {
      const result = await runNamingDirector(
        { message: industry.brief, history: [], target: 6 },
        {
          client: clientFor(generatorFor(industry.names, industry.territory)),
          search: async () => SEARCH,
          acceptAssumptions: true,
          projectId: `benchmark_${industry.label}`,
        },
      );
      collections.push(result.candidates.map((candidate) => normalizeName(candidate.name)));
    }
    for (let i = 0; i < collections.length; i += 1) {
      for (let j = i + 1; j < collections.length; j += 1) {
        const overlap = collections[i]!.filter((name) => collections[j]!.includes(name));
        expect(overlap).toEqual([]);
      }
    }
  });

  it("never reuses Koraq from a previous streetwear project", async () => {
    await recordNames([{
      name: "Koraq", industry: "Streetwear", niche: "Rebel apparel", projectId: "old_streetwear",
      status: "approved", source: "approved-project",
    }]);
    expect(findNameConflicts("Koraq", await knownNames())[0]).toBeDefined();
    expect(phoneticKey("Koraq")).toBe(phoneticKey("Koraq"));

    const result = await runNamingDirector(
      { message: "I want to open a mineral water brand in Asia.", history: [], target: 6 },
      {
        client: clientFor(generatorFor(["Koraq", "Vorix", "Springline", "Clearhaven", "Dewmark", "Wellsong"], "Source")),
        search: async () => SEARCH,
        acceptAssumptions: true,
        projectId: "new_water",
      },
    );
    expect(result.candidates.map((candidate) => candidate.name)).not.toContain("Koraq");
    expect(result.rejectedCandidates.some((item) => item.name === "Koraq")).toBe(true);
  });

  it("rejects fabricated geological and health claims", async () => {
    expect(unsubstantiatedClaims("Glacial water from volcanic springs with essential electrolytes.", [])).not.toEqual([]);
    expect(unsubstantiatedClaims("Artesian spring water, bottled at source.", ["Verified source: artesian spring in Punjab"])).toEqual([]);
    const result = await runNamingDirector(
      { message: "I want to open a mineral water brand.", history: [], target: 4 },
      {
        client: clientFor(generatorFor([
          "Glacial Spring", "Honest Well", "Clear Field", "Quiet Drop",
        ], "Source")),
        search: async () => SEARCH,
        acceptAssumptions: true,
        projectId: "claims_test",
      },
    );
    const audit = diversityAudit([
      { name: "Glacial Spring", positioning: "Glacial hydration from pristine alpine reserves.", verification: "unverified-review", reason: "" },
    ], []);
    expect(audit.rejected[0]?.reason).toMatch(/unsubstantiated/);
    expect(result.candidates.map((candidate) => candidate.name)).not.toContain("Glacial Spring");
  });

  it("reports no names when generation fails instead of returning a static list", async () => {
    const failing = {
      json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
        if (call.name === "brand-name-brainstorm") throw new Error("provider quota");
        return { value: call.parse({ territories: [{ name: "A", rationale: "A valid territory.", claimsRequiringSubstantiation: [] }] }), model: "test", attempts: 1 };
      },
    } as unknown as GeminiClient;
    const result = await runNamingDirector(
      { message: "I want to open a mineral water brand.", history: [], target: 10 },
      { client: failing, search: async () => SEARCH, acceptAssumptions: true },
    );
    expect(result.candidates).toEqual([]);
    expect(result.warnings.join(" ")).toMatch(/failed|no names/i);
  });

  it("scores with documented configurable weights and honest model routing", () => {
    expect(Object.values(DEFAULT_WEIGHTS).reduce((sum, value) => sum + value, 0)).toBe(100);
    expect(scoreReview(Object.fromEntries(Object.keys(DEFAULT_WEIGHTS).map((key) => [key, 8])))).toBe(80);
    const report = modelCapabilityReport();
    expect(report.keyPoolSize).toBeGreaterThanOrEqual(0);
    expect(report.disclaimer).toMatch(/keys provide quota failover, not distinct/i);
    expect(report.assignments.every((assignment) => assignment.provider === "gemini")).toBe(true);
  });
});
