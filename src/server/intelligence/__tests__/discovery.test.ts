import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatDiscoveryReport } from "../discovery";
import type { PrincipalResult } from "../types";
import { recordExecutionTrace, recentExecutionTraces, resetExecutionTraces, traceFile } from "../trace";

let dir = "";
let previous: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "bf-trace-"));
  previous = process.env.BF_INTELLIGENCE_DATA_DIR;
  process.env.BF_INTELLIGENCE_DATA_DIR = dir;
  resetExecutionTraces();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BF_INTELLIGENCE_DATA_DIR;
  else process.env.BF_INTELLIGENCE_DATA_DIR = previous;
  resetExecutionTraces();
  await rm(dir, { recursive: true, force: true });
});

const base: PrincipalResult = {
  decision: {
    knownFacts: ["Market: Pakistan", "Fish/seafood category"],
    missingFacts: [], assumptions: ["Assume urban retail focus until evidence says otherwise."],
    plan: ["Research", "Compare", "Recommend"], toolCalls: [], researchSufficient: true, ready: true,
    reasoningSummary: "Evidence sufficient.",
  },
  synthesis: {
    industryOverview: "Marine and inland fisheries with a growing frozen segment.",
    marketSegments: ["fresh retail", "frozen"], businessModels: [], customerSegments: ["urban households"],
    competitiveLandscape: "Mixed formal/informal supply.", regionalOpportunities: ["Karachi", "Gwadar"],
    distributionAndColdChain: "Cold chain is a constraint.", packagingAndSafety: "Labelling and hygiene apply.",
    risks: ["seasonality"], positioningOptions: ["trusted provenance"],
    recommendation: "Begin with chilled/frozen retail supply in Karachi.", rationale: "Supported by official data.",
    languageConsiderations: ["Urdu", "English"], sources: ["https://www.marine-fisheries.gov.pk/stats"],
  },
  research: {
    brief: "fish in Pakistan", industry: "fish", market: "Pakistan", iterations: 2,
    queries: ["q1", "q2"], reads: ["https://www.marine-fisheries.gov.pk/stats"],
    evidence: [{
      id: "e1", claim: "Official fisheries data exists.", kind: "RESEARCHED_OBSERVATION",
      sourceTitle: "Marine Fisheries Department", url: "https://www.marine-fisheries.gov.pk/stats",
      publisher: "marine-fisheries.gov.pk", retrievedAt: "2026-11-29T00:00:00Z",
      supportingEvidence: "Statistics page.", confidence: 0.88, primary: true,
      contradictoryEvidence: [], query: "q1",
    }],
    gaps: [], contradictions: [],
    sources: [{ title: "Marine Fisheries Department", url: "https://www.marine-fisheries.gov.pk/stats", publisher: "marine-fisheries.gov.pk", retrievedAt: "2026-11-29T00:00:00Z", primary: true }],
    budgetUsed: { queries: 2, reads: 1, iterations: 2, elapsedMs: 100 },
    stoppedBecause: "no-gaps", note: "test",
  },
  trace: [], models: [{ provider: "gemini", model: "test-model", role: "principal", degraded: false, note: "test" }],
  steps: 2,
  critiques: [],
};

describe("discovery report", () => {
  it("states known facts and separates evidence from assumption", () => {
    const report = formatDiscoveryReport(base, "I want to open a brand of fish in Pakistan.");
    expect(report).toContain("Pakistan");
    expect(report).toContain("I did not ask for either again");
    for (const heading of [
      "Industry overview", "Market segments", "Available official trade data", "Business model comparison",
      "Cold-chain considerations", "Food-safety considerations", "Recommended business direction", "Source references",
    ]) expect(report).toContain(heading);
    expect(report).toContain("marine-fisheries.gov.pk");
    expect(report).toContain("Assume urban retail focus");
    expect(report).not.toMatch(/\b\d+\s*(?:million|billion)\s*(?:USD|rupees|PKR)\b/i);
  });

  it("does not invent a business-model comparison when the model returned none", () => {
    const report = formatDiscoveryReport(base, "fish brand in Pakistan");
    expect(report).toContain("did not return scored business-model options");
  });
});

describe("execution traces", () => {
  it("persists summaries without keys or chain-of-thought", async () => {
    await recordExecutionTrace({
      label: "test-run",
      entries: [{
        at: "2026-11-29T00:00:00Z", phase: "EXECUTE", agent: "Principal Brain",
        action: "research.run", detail: "key AIza123456789abcdefgh was used to read https://example.com",
        durationMs: 12, researchCalls: 1, validation: "ok",
      }],
      models: base.models, researchCalls: 1, validation: "success", durationMs: 30,
    });
    const rows = await recentExecutionTraces(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entries[0]!.detail).not.toContain("AIza123456789abcdefgh");
    expect(rows[0]!.entries[0]!.detail).toContain("[redacted-key]");
    expect(rows[0]!.models[0]!.model).toBe("test-model");
    expect(traceFile()).toContain("execution-traces.json");
  });
});
