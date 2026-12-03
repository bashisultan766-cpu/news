/**
 * MOCK acceptance regressions for the five required briefs.
 *
 * Every result here is produced by injected doubles — clearly MOCK, never
 * presented as live evidence. The live fish-in-Pakistan benchmark lives in
 * `live.fishPakistan.test.ts` and runs only with BF_LIVE=1.
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRole } from "../catalog";
import { runPrincipalBrain, type LlmFn } from "../principal";
import { runNamingDirector } from "@/server/brandingStudio/harness/agents/namingDirector";
import type { GeminiClient } from "@/server/brandingStudio/geminiClient";
import type { ResearchDossierV2 } from "../types";
import { resetNameMemory } from "@/server/naming/nameMemory";

const CASES = [
  { label: "A fish in Pakistan", brief: "I want to open a brand of fish in Pakistan.", plan: "research fisheries value chain", recommendation: "value-added seafood retail", names: ["Coastful", "Daily Catch", "Fresh Horizon"] },
  { label: "B sportswear", brief: "I want to launch a premium sportswear company.", plan: "research technical apparel competitors", recommendation: "performance-led apparel", names: ["Pace Union", "Kinetic Kit", "Stride Works"] },
  { label: "C bridal Qatar", brief: "I want to open a luxury bridal boutique in Qatar.", plan: "research couture expectations", recommendation: "bespoke atelier", names: ["Maison Veil", "Noor Atelier", "Silk Meridian"] },
  { label: "D AI SaaS", brief: "I want to build an AI SaaS business.", plan: "research software market segments", recommendation: "workflow AI platform", names: ["Routemind", "Signal Dispatch", "Fleet Logic"] },
  { label: "E bottled water", brief: "I want to start a bottled drinking water business.", plan: "distinguish water categories", recommendation: "purified drinking water", names: ["Clearhaven", "Dewmark", "Wellsong"] },
] as const;

let dir = "";
let previous: string | undefined;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "bf-acceptance-"));
  previous = process.env.NAMING_MEMORY_DIR;
  process.env.NAMING_MEMORY_DIR = dir;
  resetNameMemory();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.NAMING_MEMORY_DIR;
  else process.env.NAMING_MEMORY_DIR = previous;
  resetNameMemory();
  await rm(dir, { recursive: true, force: true });
});

function dossierFor(item: typeof CASES[number]): ResearchDossierV2 {
  return {
    brief: item.brief, industry: item.label, market: "", iterations: 1,
    queries: [item.plan], reads: [], evidence: [{
      id: `ev_${item.label}`, claim: `MOCK evidence: ${item.plan}`, kind: "RESEARCHED_OBSERVATION",
      sourceTitle: "Mock source", url: `https://mock.local/${encodeURIComponent(item.label)}`,
      publisher: "mock.local", retrievedAt: "2026-11-29T00:00:00Z", supportingEvidence: item.plan,
      confidence: 0.5, primary: false, contradictoryEvidence: [], query: item.plan,
    }],
    gaps: [], contradictions: [],
    sources: [{ title: "Mock source", url: `https://mock.local/${encodeURIComponent(item.label)}`, publisher: "mock.local", retrievedAt: "2026-11-29T00:00:00Z", primary: false }],
    budgetUsed: { queries: 1, reads: 0, iterations: 1, elapsedMs: 1 },
    stoppedBecause: "no-gaps", note: "MOCK — injected test double, not live evidence.",
  };
}

function llmFor(item: typeof CASES[number]): LlmFn {
  const decision = {
    knownFacts: [item.brief], missingFacts: [], assumptions: ["MOCK assumption"],
    plan: [item.plan, `compare options for ${item.label}`],
    toolCalls: [{ tool: "research.run", args: { queries: [item.plan] }, reason: "MOCK research" }],
    researchSufficient: false, ready: false, reasoningSummary: "MOCK decision",
  };
  const ready = { ...decision, toolCalls: [], researchSufficient: true, ready: true };
  const synthesis = {
    industryOverview: `MOCK overview ${item.label}`, marketSegments: [item.plan], businessModels: [],
    customerSegments: [], competitiveLandscape: "MOCK", regionalOpportunities: [],
    distributionAndColdChain: "", packagingAndSafety: "", risks: [],
    positioningOptions: [], recommendation: item.recommendation, rationale: "MOCK rationale",
    languageConsiderations: [], criticalQuestion: null, sources: [],
  };
  return async (call) => {
    const raw = call.label === "principal-understand" ? decision
      : call.label === "principal-inspect" ? ready
        : call.label === "principal-synthesize" ? synthesis
          : call.label === "principal-critic" ? { verdict: "accept", issues: [], evidenceBasis: [], summary: "MOCK critique" }
            : undefined;
    if (!raw) throw new Error("Unexpected MOCK label");
    const parsed = call.parse(raw);
    if (!parsed) throw new Error("MOCK payload rejected");
    const assignment = resolveRole(call.role);
    return { value: parsed, assignment, provider: assignment.provider, model: assignment.model, degraded: false, durationMs: 1, attempts: 1 };
  };
}

function mockNamingClient(item: typeof CASES[number]): GeminiClient {
  return {
    json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
      let value: unknown;
      if (call.name === "naming-territories") {
        value = { territories: [{ name: `${item.label} territory`, rationale: "MOCK", evidenceBasis: "proposed-direction", claimsRequiringSubstantiation: [] }] };
      } else if (call.name === "brand-name-brainstorm") {
        value = { names: item.names.map((name) => ({
          name, positioning: `MOCK ${name}`, archetype: item.label, pronunciation: name.toLowerCase(),
          construction: "MOCK", territory: item.label, strategicRationale: "MOCK", industryRelevance: "MOCK",
          targetMarketFit: "MOCK", linguisticConcerns: [], evidenceStatus: "proposed-concept",
        })), reply: "MOCK" };
      } else if (call.name === "naming-critic") {
        value = { reviews: [] };
      } else throw new Error(`Unexpected MOCK agent ${call.name}`);
      return { value: call.parse(value), model: "mock-model", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

describe("MOCK acceptance regressions — five different briefs", () => {
  it("produces different research plans and recommendations for every brief", async () => {
    const results = [];
    for (const item of CASES) {
      results.push(await runPrincipalBrain(item.brief, {
        llm: llmFor(item), research: async () => dossierFor(item),
      }));
    }
    const plans = results.map((result) => result.decision.plan.join("|"));
    const recommendations = results.map((result) => result.synthesis.recommendation);
    expect(new Set(plans).size).toBe(CASES.length);
    expect(new Set(recommendations).size).toBe(CASES.length);
    results.forEach((result) => {
      expect(result.research.evidence.length).toBeGreaterThan(0);
      expect(result.synthesis.criticalQuestion).toBeUndefined();
      expect(result.trace.some((entry) => entry.action === "research.run")).toBe(true);
    });
  });

  it("produces different candidate collections and no questionnaire", async () => {
    const collections: string[][] = [];
    for (const [index, item] of CASES.entries()) {
      const result = await runNamingDirector(
        { message: item.brief, history: [], target: 3 },
        { client: mockNamingClient(item), projectId: `mock_${index}`, acceptAssumptions: true,
          research: { available: true, queries: [item.plan], sources: [], verifiedFindings: [], assumptions: ["MOCK"], note: "MOCK" } },
      );
      expect(result.needsIntake).toBe(false);
      expect(result.candidates.length).toBeGreaterThan(0);
      collections.push(result.candidates.map((candidate) => candidate.name));
    }
    for (let first = 0; first < collections.length; first += 1) {
      for (let second = first + 1; second < collections.length; second += 1) {
        expect(collections[first]!.filter((name) => collections[second]!.includes(name))).toEqual([]);
      }
    }
  });
});
