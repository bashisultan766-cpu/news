import { describe, expect, it, vi } from "vitest";

// Guarantee the real the FastAPI research engine subprocess module is never loaded in tests.
vi.mock("@/server/research/agentReach", () => ({
  exploreNicheCompetitors: vi.fn(async () => ({
    ok: false,
    niche: "",
    competitors: [],
    trends2026: { visual: [], packaging: [] },
    error: "unverified",
  })),
}));

import { exploreNicheCompetitors } from "@/server/research/agentReach";
import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { GeminiClient } from "../../geminiClient";
import { marketResearch, type ExploreCompetitors } from "../agents/marketResearchAgent";

const profile: BrandProfile = {
  name: "Shift Metric",
  industry: "Sports equipment",
  audience: "Serious athletes",
  vibe: "Bold Tech",
  colors: "#101820",
  description: "Performance sports equipment built for serious athletes.",
  products: "Training gear",
  market: "Pakistan",
};

const ANGLE_RAW = {
  competitors: [{ name: "Live Rival", positioning: "Bold athletic visual system with retro gradients." }],
  trends: ["Refined grotesk type", "Muted matte palettes"],
  cliches: ["Generic swooshes", "Neon gradients"],
  differentiation: "Own a precise geometric device.",
  audience: "Athletes",
};

function researchClient() {
  const prompts: string[] = [];
  const webSearches: boolean[] = [];
  const client = {
    json: async (call: {
      name: string;
      prompt: string;
      webSearch?: boolean;
      parse: (raw: unknown) => unknown;
    }) => {
      prompts.push(call.prompt);
      webSearches.push(Boolean(call.webSearch));
      return { value: call.parse(ANGLE_RAW), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
  return { client, prompts, webSearches };
}

function liveExploration() {
  return {
    ok: true as const,
    niche: "Sports equipment",
    competitors: Array.from({ length: 8 }, (_, index) => ({
      name: `Live Rival ${index + 1}`,
      url: `https://rival${index + 1}.example`,
      description: `${"Long positioning copy. ".repeat(40)}TAIL_${index + 1}`,
      proofUrls: [`https://rival${index + 1}.example`],
    })),
    trends2026: { visual: ["minimal", "bold"], packaging: ["refillable"] },
  };
}

describe("marketResearch live competitor grounding", () => {
  it("injects bounded live the FastAPI research engine evidence into every angle and tags it live-web", async () => {
    const explore = vi.fn(async () => liveExploration());
    const controller = new AbortController();
    const { client, prompts, webSearches } = researchClient();

    const { dossier } = await marketResearch(profile, {
      client,
      exploreCompetitors: explore as unknown as ExploreCompetitors,
      signal: controller.signal,
    });

    expect(explore).toHaveBeenCalledTimes(1);
    expect(explore).toHaveBeenCalledWith(expect.objectContaining({
      niche: "Sports equipment",
      products: "Training gear",
      market: "Pakistan",
      signal: controller.signal,
    }));

    // One ungrounded call synthesises all three angles; no Google Search tools.
    expect(prompts).toHaveLength(1);
    expect(webSearches).toEqual([false]);
    expect(prompts[0]).toContain("LIVE INTERNET RESEARCH EVIDENCE");
    expect(prompts[0]).toContain("Live Rival 1");
    expect(prompts[0]).toContain("https://rival1.example");
    expect(prompts[0]).toContain("competitors, trends and cliches");

    // Evidence is hard-bounded and never emits a later competitor's tail.
    const evidence = prompts[0]!.split("LIVE INTERNET RESEARCH EVIDENCE")[1]!;
    expect(evidence.length).toBeLessThan(2700);
    expect(prompts[0]).not.toContain("TAIL_8");

    // Real names and verifiable URLs survive in the dossier, tagged live-web.
    const firstLive = dossier.competitorLandscape.find((item) => item.name === "Live Rival 1");
    expect(firstLive).toMatchObject({
      name: "Live Rival 1",
      url: "https://rival1.example",
      source: "live-web",
    });
    expect(
      dossier.competitorLandscape.filter((item) => item.url).every((item) => item.url!.startsWith("https://")),
    ).toBe(true);
    expect(dossier.visualTrends).toContainEqual({ trend: "minimal", source: "live-web" });
    expect(dossier.caveat).toContain("Live-web findings");
  });

  it("degrades to inferred when the explorer reports unverified and live search falls back", async () => {
    const explore = vi.fn(async () => ({
      ok: false as const,
      niche: "Sports equipment",
      competitors: [],
      trends2026: { visual: [], packaging: [] },
      error: "unverified",
      source: "unverified",
    }));
    const { client, prompts } = researchClient();

    const { dossier } = await marketResearch(profile, {
      client,
      exploreCompetitors: explore as unknown as ExploreCompetitors,
    });

    expect(prompts).toHaveLength(1); // one synthesis call, no grounded retries
    expect(dossier.competitorLandscape.every((item) => item.source === "inferred")).toBe(true);
    expect(dossier.visualTrends.every((item) => item.source === "inferred")).toBe(true);
    expect(dossier.clichesToAvoid.every((item) => item.source === "inferred")).toBe(true);
    expect(dossier.competitorLandscape.some((item) => item.url)).toBe(false);
    expect(dossier.caveat).toContain("inferred");
    expect(dossier.caveat).not.toContain("Live-web findings");
  });

  it("degrades to inferred when the explorer times out or throws, without crashing", async () => {
    const explore = vi.fn(async () => {
      const error = new Error("The operation timed out") as Error & { name: string };
      error.name = "TimeoutError";
      throw error;
    });
    const { client } = researchClient();

    const { dossier } = await marketResearch(profile, {
      client,
      exploreCompetitors: explore as unknown as ExploreCompetitors,
    });

    expect(dossier.competitorLandscape).toHaveLength(1);
    expect(dossier.competitorLandscape[0]?.source).toBe("inferred");
    expect(dossier.visualTrends.every((item) => item.source === "inferred")).toBe(true);
    expect(dossier.clichesToAvoid.every((item) => item.source === "inferred")).toBe(true);
    expect(dossier.caveat).toContain("model-derived");
  });

  it("never calls the real explorer when only a mocked client is injected", async () => {
    vi.mocked(exploreNicheCompetitors).mockClear();
    const { client } = researchClient();

    await marketResearch(profile, { client });

    expect(exploreNicheCompetitors).not.toHaveBeenCalled();
  });
});
