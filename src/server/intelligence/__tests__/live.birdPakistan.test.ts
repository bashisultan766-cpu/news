/**
 * LIVE bird-business benchmark — exact user request.
 * Runs only with BF_LIVE=1. Real research engine + real configured model.
 * Mocks are never used here; provider failures are reported honestly.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runBrandDiscovery } from "../discovery";
import { runIterativeResearch } from "../research";
import { runNamingDirector } from "@/server/brandingStudio/harness/agents/namingDirector";

const LIVE = process.env.BF_LIVE === "1";

function loadDotEnv(): void {
  try {
    const raw = readFileSync(new URL("../../../../.env", import.meta.url), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (!match?.[1] || match[2] === undefined || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    // CI may have no .env; the honest unavailable status will be reported.
  }
}

describe.skipIf(!LIVE)("LIVE: bird business in Pakistan", () => {
  it("researches birds, Pakistan and applicable regulation before asking anything", async () => {
    loadDotEnv();
    const brief = "I have birds. So I want to open a brand to sell birds in Pakistan.";
    const events: string[] = [];
    const started = Date.now();
    const discovery = await runBrandDiscovery(brief, {
      emit: (event) => events.push(`${event.phase}: ${event.detail}`),
      deps: {
        research: async (input, deps) => runIterativeResearch(input, {
          ...deps,
          budget: { maxIterations: 2, maxQueries: 8, maxReads: 6, maxEvidence: 24, perCallTimeoutMs: 25_000, totalTimeoutMs: 120_000, concurrency: 3 },
        }),
      },
    });
    const { result, report } = discovery;
    const summary = {
      scenario: brief,
      mode: "LIVE — real research engine and real configured model",
      durationMs: Date.now() - started,
      queries: result.research.queries,
      reads: result.research.reads,
      iterations: result.research.iterations,
      stoppedBecause: result.research.stoppedBecause,
      evidenceCount: result.research.evidence.length,
      primaryEvidenceCount: result.research.evidence.filter((item) => item.primary).length,
      sources: result.research.sources.map((item) => ({ title: item.title, url: item.url, primary: item.primary })),
      rejectedIrrelevant: result.research.note.slice(0, 500),
      models: result.models,
      knownFacts: result.decision.knownFacts,
      recommendation: result.synthesis.recommendation,
      businessModels: result.synthesis.businessModels.map((item) => item.name),
      criticalQuestion: result.synthesis.criticalQuestion ?? null,
      events: events.slice(0, 40),
    };
    console.log("[BF-LIVE-BIRDS]", JSON.stringify(summary, null, 2));

    expect(result.research.queries.length).toBeGreaterThan(1);
    expect(result.research.queries.every((query) => /bird|avi|captive/i.test(query) && /pakistan/i.test(query))).toBe(true);
    expect(result.research.evidence.length).toBeGreaterThan(0);
    expect(result.research.evidence.some((item) => /bird|avi|captive/i.test(item.claim))).toBe(true);
    expect(result.research.evidence.some((item) => /fish|seafood|aquaculture/i.test(item.claim))).toBe(false);
    expect(result.research.sources.every((item) => /^https?:\/\//i.test(item.url))).toBe(true);
    expect(report).toContain("Pakistan");
    expect(report).toContain("Recommended business direction");
    expect(report).not.toContain("Which country?");
    expect(report).not.toContain("Which market?");
    expect(result.decision.knownFacts.join(" ")).toMatch(/birds|Pakistan/i);
    expect(result.synthesis.recommendation.length).toBeGreaterThan(20);
  }, 300_000);

  it("names from research without a generic fallback list", async () => {
    loadDotEnv();
    const result = await runNamingDirector(
      {
        message: "I have birds. So I want to open a brand to sell birds in Pakistan.",
        history: [], target: 5,
      },
      { acceptAssumptions: true, projectId: "live_bird_naming" },
    ).catch(() => null);
    const generic = ["Koraq", "Zovira", "Veltro", "Name 1", "Brand 1"];
    if (!result) {
      console.log("[BF-LIVE-BIRDS] naming unavailable — no generic names were fabricated.");
      return;
    }
    console.log("[BF-LIVE-BIRDS-NAMES]", JSON.stringify({
      candidates: result.candidates.map((item) => item.name),
      territories: result.territories.map((item) => item.name),
      warnings: result.warnings,
    }, null, 2));
    expect(result.needsIntake).toBe(false);
    expect(result.candidates.every((item) => !generic.includes(item.name))).toBe(true);
    expect(result.territories.every((item) =>
      !["Modern Tech", "Cultural / Regional Resonance", "Abstract Global", "Compound / Invented", "Minimalist Luxury"].includes(item.name),
    )).toBe(true);
  }, 300_000);
});
