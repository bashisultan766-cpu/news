/**
 * LIVE benchmark — fish business in Pakistan.
 *
 * Runs only with BF_LIVE=1. Uses the real research engine at 127.0.0.1:8001 and
 * the real configured reasoning model. No network result is mocked. Provider
 * quota failures are reported, never hidden or replaced with fabricated output.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runBrandDiscovery } from "../discovery";
import { runIterativeResearch } from "../research";

const LIVE = process.env.BF_LIVE === "1";

/** Vitest does not load Next.js .env; load credentials locally without printing values. */
function loadDotEnv(): void {
  try {
    const raw = readFileSync(new URL("../../../../.env", import.meta.url), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (!match?.[1] || match[2] === undefined || process.env[match[1]]) continue;
      const value = match[2].replace(/^["']|["']$/g, "");
      process.env[match[1]] = value;
    }
  } catch {
    // No .env in CI: the test still runs and reports unavailable credentials.
  }
}

describe.skipIf(!LIVE)("LIVE: fish business in Pakistan", () => {
  it("researches the sector autonomously and produces an evidence-backed recommendation", async () => {
    loadDotEnv();
    const events: string[] = [];
    const started = Date.now();
    const discovery = await runBrandDiscovery("I want to open a brand of fish in Pakistan.", {
      emit: (event) => events.push(`${event.phase}: ${event.detail}`),
      deps: {
        research: async (input, deps) => runIterativeResearch(input, {
          ...deps,
          budget: {
            maxIterations: 2, maxQueries: 8, maxReads: 6, maxEvidence: 24,
            perCallTimeoutMs: 25_000, totalTimeoutMs: 120_000, concurrency: 3,
          },
        }),
      },
    });
    const { result, report } = discovery;
    const summary = {
      scenario: "fish business in Pakistan",
      mode: "LIVE — real research engine and real configured model",
      durationMs: Date.now() - started,
      research: {
        queries: result.research.queries,
        reads: result.research.reads,
        iterations: result.research.iterations,
        evidenceCount: result.research.evidence.length,
        primaryEvidenceCount: result.research.evidence.filter((item) => item.primary).length,
        stoppedBecause: result.research.stoppedBecause,
        gaps: result.research.gaps.filter((gap) => !gap.resolved).map((gap) => gap.dimension),
        sources: result.research.sources.map((item) => ({ title: item.title, url: item.url, primary: item.primary })),
      },
      models: result.models,
      steps: result.steps,
      events: events.slice(0, 40),
      knownFacts: result.decision.knownFacts,
      assumptions: result.decision.assumptions,
      recommendation: result.synthesis.recommendation,
      businessModels: result.synthesis.businessModels.map((item) => item.name),
      criticalQuestion: result.synthesis.criticalQuestion ?? null,
      reportLength: report.length,
    };
    console.log("[BF-LIVE-FISH]", JSON.stringify(summary, null, 2));

    expect(result.research.queries.length).toBeGreaterThan(1);
    expect(result.research.evidence.length).toBeGreaterThan(0);
    expect(result.research.sources.every((source) => /^https?:\/\//i.test(source.url))).toBe(true);
    expect(report).toContain("Recommended business direction");
    expect(report).toContain("Pakistan");
    expect(report).not.toContain("Which country?");
    expect(report).not.toContain("Which market?");
    expect(report).not.toContain("Which product?");
    expect(result.decision.knownFacts.join(" ")).toMatch(/Pakistan/i);
    expect(result.trace.length).toBeGreaterThan(1);
  }, 240_000);
});
