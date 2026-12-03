import { describe, expect, it } from "vitest";
import { resolveRole } from "../catalog";
import { runPrincipalBrain, type LlmFn } from "../principal";
import type { ResearchDossierV2 } from "../types";

const dossier: ResearchDossierV2 = {
  brief: "fish", industry: "fish", market: "Pakistan", iterations: 1,
  queries: ["Pakistan marine fisheries statistics"], reads: ["https://www.marine-fisheries.gov.pk/stats"],
  evidence: [{
    id: "ev1", claim: "Pakistan Marine Fisheries Department publishes fleet statistics.",
    kind: "RESEARCHED_OBSERVATION", sourceTitle: "Marine Fisheries Department",
    url: "https://www.marine-fisheries.gov.pk/stats", publisher: "marine-fisheries.gov.pk",
    retrievedAt: "2026-11-29T00:00:00.000Z", supportingEvidence: "Official statistics programme.",
    confidence: 0.88, primary: true, contradictoryEvidence: [], query: "Pakistan marine fisheries statistics",
  }],
  gaps: [], contradictions: [],
  sources: [{ title: "Marine Fisheries Department", url: "https://www.marine-fisheries.gov.pk/stats", publisher: "marine-fisheries.gov.pk", retrievedAt: "2026-11-29T00:00:00.000Z", primary: true }],
  budgetUsed: { queries: 1, reads: 1, iterations: 1, elapsedMs: 10 },
  stoppedBecause: "no-gaps", note: "test",
};

const decideWithTool = {
  knownFacts: ["Market: Pakistan", "Category: fish/seafood"], missingFacts: ["retail model"],
  assumptions: ["Assume food-service supply is viable pending evidence."],
  plan: ["Research seafood sector", "Compare models", "Recommend direction"],
  toolCalls: [{ tool: "research.run", args: { queries: ["Pakistan seafood retail"] }, reason: "Need live evidence" }],
  researchSufficient: false, ready: false, reasoningSummary: "Research first; no questionnaire.",
};
const decideReady = {
  ...decideWithTool, toolCalls: [], researchSufficient: true, ready: true,
  reasoningSummary: "Evidence is sufficient; synthesize recommendation.",
};
const synthesis = {
  industryOverview: "Evidence-backed overview.", marketSegments: ["fresh retail", "frozen export"],
  businessModels: [{
    name: "Frozen export", evidence: "Official export statistics exist.", marketEvidence: 7,
    competitivePressure: 6, startupComplexity: 8, operationalRequirements: 8, distributionRequirements: 7,
    differentiation: 5, customerDemand: 6, regulatoryRequirements: 8, recommendation: "Viable but capital intensive.",
  }],
  customerSegments: ["urban households"], competitiveLandscape: "See sources.",
  regionalOpportunities: ["Karachi"], distributionAndColdChain: "Cold chain required.",
  packagingAndSafety: "Labelling rules apply.", risks: ["cold-chain cost"],
  positioningOptions: ["trusted coastal provenance"],
  recommendation: "Start with frozen seafood supply for urban retail, subject to cold-chain verification.",
  rationale: "Grounded in official statistics.", languageConsiderations: ["Urdu", "English"],
  criticalQuestion: null, sources: ["https://www.marine-fisheries.gov.pk/stats"],
};

function llmFor(script: Record<string, unknown>, prompts: string[]): LlmFn {
  return async (call) => {
    prompts.push(call.prompt);
    const raw = script[call.label];
    if (raw === undefined) throw new Error(`Unexpected label ${call.label}`);
    const parsed = call.parse(raw);
    if (!parsed) throw new Error("Rejected test payload");
    const assignment = resolveRole(call.role);
    return { value: parsed, assignment, provider: assignment.provider, model: assignment.model, degraded: false, durationMs: 1, attempts: 1 };
  };
}

describe("Principal AI Orchestrator", () => {
  it("runs a real tool loop, inspects results and synthesizes a recommendation", async () => {
    const prompts: string[] = [];
    const events: string[] = [];
    const result = await runPrincipalBrain("I want to open a brand of fish in Pakistan.", {
      llm: llmFor({
        "principal-understand": decideWithTool,
        "principal-inspect": decideReady,
        "principal-synthesize": synthesis,
        "principal-critic": { verdict: "accept", issues: [], evidenceBasis: [], summary: "Evidence supports the proposal." },
      }, prompts),
      research: async () => dossier,
      emit: (event) => events.push(`${event.phase}:${event.detail.slice(0, 40)}`),
    });
    expect(result.trace.some((item) => item.action === "research.run")).toBe(true);
    expect(result.trace.some((item) => item.phase === "INSPECT EVIDENCE")).toBe(true);
    expect(result.research.evidence).toHaveLength(1);
    expect(result.synthesis.recommendation).toMatch(/frozen seafood/i);
    expect(prompts[1]).toContain("TOOL RESULTS FROM THIS TURN");
    expect(prompts[2]).toContain("marine-fisheries.gov.pk");
    expect(events.some((event) => event.startsWith("EXECUTE"))).toBe(true);
    expect(result.models.length).toBeGreaterThan(0);
  });

  it("suppresses a question that asks for a fact the user already gave", async () => {
    const prompts: string[] = [];
    const result = await runPrincipalBrain("I want to open a brand of fish in Pakistan.", {
      llm: llmFor({
        "principal-understand": decideWithTool,
        "principal-inspect": decideReady,
        "principal-synthesize": { ...synthesis, criticalQuestion: { question: "Which country is this for?", why: "market" } },
        "principal-critic": { verdict: "accept", issues: [], evidenceBasis: [], summary: "Evidence supports the proposal." },
      }, prompts),
      research: async () => dossier,
    });
    expect(result.synthesis.criticalQuestion).toBeUndefined();
    expect(result.trace.some((item) => item.action === "question-suppressed")).toBe(true);
  });

  it("runs one bounded revision when the critic finds evidence-based problems", async () => {
    const prompts: string[] = [];
    const result = await runPrincipalBrain("fish brand in Pakistan", {
      llm: llmFor({
        "principal-understand": decideWithTool,
        "principal-inspect": decideReady,
        "principal-synthesize": synthesis,
        "principal-synthesize-revision": { ...synthesis, recommendation: "Revised: verify cold chain before retail launch." },
        "principal-critic": { verdict: "revise", issues: ["Cold-chain claim is unsupported."], evidenceBasis: ["No cold-chain source."], summary: "Revise." },
      }, prompts),
      research: async () => dossier,
    });
    expect(result.synthesis.recommendation).toContain("Revised");
    expect(prompts.some((prompt) => prompt.includes("CRITIC FINDINGS TO ADDRESS"))).toBe(true);
    expect(result.trace.some((item) => item.action === "bounded-revision")).toBe(true);
    expect(result.critiques[0]?.independent).toBe(false);
  });

  it("labels an evidence-only output honestly when the reasoning model is unavailable", async () => {
    const result = await runPrincipalBrain("I want to launch a premium sportswear company.", {
      llm: (async () => { throw new Error("quota exceeded"); }) as LlmFn,
      research: async () => ({ ...dossier, brief: "sportswear", industry: "sportswear", market: "" }),
    });
    expect(result.synthesis.risks.join(" ")).toMatch(/model synthesis was unavailable/i);
    expect(result.models.some((item) => item.degraded)).toBe(true);
    expect(result.trace.some((item) => item.action === "model-unavailable")).toBe(true);
  });
});
