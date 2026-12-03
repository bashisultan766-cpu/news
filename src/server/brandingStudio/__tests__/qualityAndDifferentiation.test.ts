import { describe, expect, it } from "vitest";
import { createWorkflow, moveWorkflow, failWorkflow, recoverWorkflow, workflowCounts, stageProgress } from "@/lib/brandingStudio/workflow";
import type { BrandDNA, ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { compareDna, evaluateDraft, guardIdentity, proportionRule } from "../harness/agents/brandDnaGuard";
import { buildImageBrief, renderBrief, assetEmphasis } from "../harness/agents/imagePromptEngineer";
import { planBrandBook } from "@/lib/brandingStudio/brandBookPlan";
import { providerRegistry } from "../providerRegistry";
import { runLogoLane, type LaneInput } from "../harness/orchestrator";
import type { HarnessEvent } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../geminiClient";

function dna(overrides: Partial<BrandDNA> = {}): BrandDNA {
  return {
    id: "dna_test",
    strategy: { archetype: "Rebel", archetypeRationale: "", positioning: "Engineered for the Asian metropolis.", audience: "", emotionalTriggers: [], clichesToAvoid: [], visualMetaphors: [], brandStory: "", pillars: [], tone: "" },
    colors: [
      { role: "Primary", name: "Ink", hex: "#101820", usage: "", contrast: "" },
      { role: "Secondary", name: "Red", hex: "#D0021B", usage: "", contrast: "" },
      { role: "Accent", name: "Bone", hex: "#F5F2EA", usage: "", contrast: "" },
    ],
    colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "" },
    typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter", displayRules: "", bodyRules: "", letteringCharacter: "", tone: "", casing: { display: "", heading: "", body: "", tracking: "" }, weights: { display: 700, heading: 600, body: 400 }, hierarchy: "" },
    shapes: { motif: "Geometric circle", geometry: "", corners: "", pattern: "", usage: "", supergraphic: "Radial arc", grid: "" },
    logoConstruction: { shapePsychology: "", clearSpace: "", minimumSizes: { digital: "", print: "" }, usage: { dark: "", light: "", monochrome: "" } },
    voice: "", rationale: { palette: "", fonts: "", shapes: "", voice: "" },
    styleDirection: { finish: "Matte", mood: "", imagery: "", dos: [], donts: [] },
    model: "test", createdAt: new Date().toISOString(),
    ...overrides,
  } as BrandDNA;
}

function brand(overrides: Partial<ChatBrand> = {}): ChatBrand {
  return {
    id: "brand_test",
    profile: { name: "Zed", industry: "SaaS", audience: "Teams", vibe: "Modern Tech / SaaS", colors: "#101820", description: "Workflow software" },
    dna: dna(), kit: {} as never, dossier: {} as never, logos: [], collateral: [], socialPosts: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...overrides,
  } as ChatBrand;
}

describe("workflow state machine", () => {
  it("rejects jumps over approval gates and preserves failed attempts", () => {
    const wf = createWorkflow("Zed");
    expect(() => moveWorkflow(wf, "BRAND_PRODUCTION", "skip all approvals")).toThrow(/Illegal workflow transition/);
    const failed = failWorkflow(wf, "provider timeout", 1);
    expect(failed.stage).toBe("FAILED");
    expect(failed.failure?.reason).toBe("provider timeout");
    const recovered = recoverWorkflow(failed, "retry");
    expect(recovered.stage).toBe("BRAND_INTAKE");
    expect(recovered.history.some((item) => item.status === "RETRYING")).toBe(true);
  });

  it("computes progress from weighted task states, not elapsed time", () => {
    let wf = createWorkflow("Zed");
    wf = { ...wf, tasks: [
      { id: "a", brandId: "b", kind: "logo:a", label: "A", status: "success", retries: 0, maxRetries: 2, createdAt: "", updatedAt: "" },
      { id: "b", brandId: "b", kind: "logo:b", label: "B", status: "failed", retries: 1, maxRetries: 2, failureReason: "timeout", createdAt: "", updatedAt: "" },
      { id: "c", brandId: "b", kind: "logo:c", label: "C", status: "revision", retries: 0, maxRetries: 2, createdAt: "", updatedAt: "" },
    ] };
    const counts = workflowCounts(wf);
    expect(counts.total).toBe(3);
    expect(counts.completed).toBe(1);
    expect(counts.failed).toBe(1);
    expect(counts.active).toBe(1);
    expect(counts.percent).toBe(50);
    expect(stageProgress("LOGO_REVIEW")).toBeGreaterThan(stageProgress("NAME_APPROVED"));
  });
});

describe("independent Brand DNA", () => {
  it("detects a clone and bans reused palette, type and archetype", () => {
    const existing = { id: "brand_zovira", name: "Zovira", dna: dna() };
    const clone = dna();
    const comparison = compareDna(clone, existing);
    expect(comparison.score).toBeGreaterThan(0.45);
    expect(comparison.reasons.join(" ")).toMatch(/palette|type system|archetype/i);
    expect(evaluateDraft(clone, [existing]).conflicts).toHaveLength(1);
    const directive = guardIdentity("Koraq", [existing]).directive;
    expect(directive).toContain("#101820");
    expect(directive).toContain("60/30/10 is NOT a default");
  });

  it("never falls back to the universal 60/30/10 split", () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const rule = proportionRule(`brand-${seed}`, dna());
      expect(rule.primaryShare + rule.secondaryShare + rule.accentShare).toBe(100);
      expect([rule.primaryShare, rule.secondaryShare, rule.accentShare]).not.toEqual([60, 30, 10]);
    }
  });
});

describe("prompt intelligence", () => {
  it("builds a structured, brand-specific brief with distinct object instructions", () => {
    const input = {
      brandName: "Zed", industry: "SaaS", products: "Workflow app", market: "Pakistan",
      dna: dna({ styleDirection: { finish: "Matte", mood: "Calm", imagery: "Studio UI", dos: ["One idea"], donts: ["No gradients"] } }),
      application: "App Icon", aspectRatio: "1:1", hasLogoReference: true,
    };
    const brief = buildImageBrief(input);
    const text = renderBrief(brief);
    expect(text).toContain("Zed");
    expect(text).toContain("#101820");
    expect(text).toContain("Exact approved master logo supplied");
    expect(text).toContain("No gradients");
    const bag = assetEmphasis("shopper", undefined, { technique: "modular-emblem", prompt: "", negativePrompt: "", composition: "", typography: "", model: "" });
    const app = assetEmphasis("app-icon", undefined, { technique: "modular-emblem", prompt: "", negativePrompt: "", composition: "", typography: "", model: "" });
    expect(bag).not.toBe(app);
    expect(bag).toMatch(/gussets|handle/);
    expect(app).toMatch(/viewport|interface/);
  });
});

describe("transparent critic reconstruction (screenshot defect)", () => {
  it("emits REVISION + RETRYING for structural flaws and APPROVED after correction — never a bare error", async () => {
    let verdicts = 0;
    const client = {
      json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
        const values: Record<string, unknown> = {
          "logo-craft-lane": { concepts: [{
            technique: "pictorial", conceptName: "Architectural Fold", rationale: "A folded linen plane expressing the brand's structural discipline.",
            construction: "One folded plane with a cut counter.", silhouette: "Folded plane", negativeSpace: "Counter", colorPlan: "#121212 on #F9F8F6",
          }] },
          "logo-prompts": { prompts: [{
            technique: "pictorial", prompt: "A flat vector architectural fold monolith built from one precisely measured rectangle with a single vertical cut counter, set in exact #121212 ink on a clean #F9F8F6 field, centred at sixty percent scale with generous negative space, razor-sharp edges and no gradient, no texture clutter and no extra text anywhere on the surface.",
            negativePrompt: "no gradient, no text", composition: "Centred", typography: "None", model: "test",
          }] },
          "adversarial-prompt-refinement": {
            flaws: ["Drifted into a generic botanical motif", "Contained unrenderable buzzwords", "Wrong construction axis"],
            rebuilt: {
              prompt: "A disciplined architectural fold monolith built from one rectangle in exact #121212 on a #F9F8F6 field, centred at sixty percent scale, no botanical motif, no buzzwords, no gradient.",
              negativePrompt: "no gradient", composition: "Centred", typography: "None",
            },
          },
        };
        if (call.name === "creative-director-verdict") {
          verdicts += 1;
          values[call.name] = verdicts === 1
            ? { verdicts: [{ id: "pictorial", status: "REJECTED", subScores: { geometryCraft: 4, distinctness: 5, brandDnaFidelity: 6, modernRestraint: 5, modelRenderability: 5 }, issues: ["Drifted into a generic botanical motif", "Unrenderable buzzwords"], refinedPrompt: "Use one architectural fold." }] }
            : { verdicts: [{ id: "pictorial", status: "APPROVED", subScores: { geometryCraft: 9, distinctness: 9, brandDnaFidelity: 9, modernRestraint: 9, modelRenderability: 9 }, issues: [] }] };
        }
        const value = values[call.name];
        if (value === undefined) throw new Error(`Unexpected agent ${call.name}`);
        return { value: call.parse(value), model: "test", attempts: 1 };
      },
    } as unknown as GeminiClient;
    const events: HarnessEvent[] = [];
    const input: LaneInput = {
      dna: dna(), dossier: {} as never, technique: "pictorial", brandName: "Lumira Atelier", industry: "Apparel and Fashion",
    };
    const lane = await runLogoLane(input, {
      client,
      save: async () => ({ id: "asset_x", url: "/api/branding/assets/asset_x", mime: "image/png", bytes: 10, createdAt: new Date().toISOString() }),
      emit: (event) => { events.push(event); },
    });
    expect(lane.critique.approved).toBe(true);
    const traces = events.filter((event) => event.type === "trace") as Extract<HarnessEvent, { type: "trace" }>[];
    expect(traces.some((trace) => trace.status === "revision" && /flaws found|critic requested/i.test(trace.label))).toBe(true);
    expect(traces.some((trace) => trace.status === "retrying" && /Rebuilding/i.test(trace.label))).toBe(true);
    expect(traces.some((trace) => trace.status === "approved")).toBe(true);
    expect(traces.some((trace) => trace.status === "error" || trace.status === "failed")).toBe(false);
  });
});

describe("adaptive Brand Book and provider registry", () => {
  it("selects sections from real content and orients digital brands in portrait", () => {
    const minimal = planBrandBook(brand());
    expect(minimal.sections.map((section) => section.id)).not.toContain("applications");
    expect(minimal.orientation).toBe("portrait");
    const asset = { id: "c1", kind: "app-icon", label: "App Icon", conceptName: "", rationale: "", construction: "", prompt: "", negativePrompt: "", critique: {} as never, asset: { id: "a" } as never, status: "ok" as const, versions: [], createdAt: "" };
    const full = planBrandBook(brand({ collateral: [asset] }));
    expect(full.sections.map((section) => section.id)).toContain("applications");
    expect(full.validatedAssets).toBe(1);
    const failed = planBrandBook(brand({ collateral: [{ ...asset, status: "error" }] }));
    expect(failed.warnings.join(" ")).toMatch(/excluded|failed/i);
  });

  it("publishes honest provider capabilities without credentials", () => {
    const [gemini, cloudflare] = providerRegistry() as [NonNullable<ReturnType<typeof providerRegistry>[number]>, NonNullable<ReturnType<typeof providerRegistry>[number]>];
    expect(gemini.supportsReferenceImages).toBe(true);
    expect(gemini.maxReferences).toBe(1);
    expect(cloudflare.supportsReferenceImages).toBe(false);
    expect(cloudflare.maxReferences).toBe(0);
    expect(JSON.stringify(providerRegistry())).not.toMatch(/AIza|sk-/);
  });
});
