import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOGO_TECHNIQUES, type LogoConceptSpec, type LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { HarnessEvent } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../../geminiClient";
import { resetLearningStore } from "../learningStore";
import { harnessOrchestrator } from "../orchestrator";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const HEX = "#101820";
let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "harness-learn-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  await resetLearningStore();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  await resetLearningStore();
  await rm(dir, { recursive: true, force: true });
});

const strategyRaw = {
  category: "Art supplies", archetype: "Creator", archetypeRationale: "Materials for painters.",
  positioning: "For working painters who need archival consistency, Raw Painter is the supply brand that treats pigment as an instrument, because every batch is tested.",
  audience: "Professional painters", emotionalTriggers: ["craft", "control"], clichesToAvoid: ["splatter", "palette icon"],
  visualMetaphors: ["loaded brush arc", "flat pigment", "open frame"], brandStory: "A studio-led pigment company built around repeatable behaviour and honest material truth.",
  pillars: ["Craft", "Precision", "Honesty"], tone: "Direct", audienceInsights: ["Consistency matters"], keywordThemes: ["pigment"],
  visualSignals: ["bold arc", "flat rectangle", "open frame"], competitorNames: ["Winsor & Newton"], positioningGaps: ["clinical without sterile"],
  symbolStory: "The initials and the brush arc fuse into one loaded stroke that survives a sixteen-pixel favicon and a two-metre sign.",
};
const identityRaw = {
  ...strategyRaw,
  taglines: ["Pigment with intent.", "Built for the second stroke.", "Nothing decorative.", "The studio standard.", "Colour you can trust."],
  palette: [
    { role: "Primary", hex: HEX, name: "Ink", usage: "Primary mark." },
    { role: "Secondary", hex: "#E8E2D4", name: "Ground", usage: "Secondary fields." },
    { role: "Accent", hex: "#2F7A63", name: "Emerald", usage: "Accent." },
    { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backgrounds." },
    { role: "Dark", hex: "#0A0C0F", name: "Carbon", usage: "Dark surfaces." },
    { role: "Highlight", hex: "#C6A15B", name: "Ochre", usage: "Badges only." },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "Geometric + neutral." },
  voice: "Precise, practical and quietly confident about material truth.",
  strategy: { positioning: "Archival precision for working painters.", story: "A small exacting range of studio instruments built around repeatable behaviour and honest material truth.", audience: "Professional painters and serious practitioners.", pillars: ["Craft", "Precision", "Material honesty"] },
  shapes: { motif: "Loaded brush arc", geometry: "Circles", corners: "One sharp cut", pattern: "Matte bands", usage: "Packaging and signage" },
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  typography: { displayRules: "Tight display.", bodyRules: "1.5 leading.", letteringCharacter: "One cut terminal.", tone: "Technical" },
  rationale: { palette: "Ink for permanence.", fonts: "Geometric display.", shapes: "Arc from brush.", voice: "Precision not hype." },
};

function conceptFor(technique: LogoTechniqueId): LogoConceptSpec {
  const meta = LOGO_TECHNIQUES.find((item) => item.id === technique)!;
  return {
    technique,
    label: meta.label,
    conceptName: `${meta.shortLabel} Raw`,
    rationale: `${meta.description} Drawn from the loaded brush arc.`,
    construction: meta.constructionBrief,
    silhouette: "One solid silhouette with a single erased cut.",
    negativeSpace: "One hidden arc inside the mass.",
    colorPlan: `${HEX} on paper.`,
  };
}

function promptFor(technique: LogoTechniqueId): string {
  return `${technique} for Raw Painter. Two solid masses share one stem and one bridge with a cut counter, exact ${HEX} fill on a flat paper field, crisp vector edges, mark fills sixty percent of the frame, no text, no gradient, no watermark, no bevel.`;
}

describe("lane failure isolation", () => {
  function resilientClient(options: { failCraft?: (technique: LogoTechniqueId) => boolean } = {}) {
    const calls: string[] = [];
    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        calls.push(call.name);
        if (call.name === "market-research" || call.name.startsWith("market-research-")) return { value: call.parse({
          competitors: [{ name: "Local Athletic", positioning: "Performance-led retail." }],
          trends: ["Matte performance finishes"], cliches: ["Generic swooshes"],
          differentiation: "One owned construction device.", audience: "Active professionals",
        }), model: "test", attempts: 1 };
        if (call.name.startsWith("collateral-craft-")) return { value: call.parse({ concepts: [{
          conceptName: "Studio Box", rationale: "The locked palette owns the retail field and the supergraphic wraps one side panel.",
          construction: "A matte retail box with one signature field, a continuing supergraphic and the mark at twenty percent of the primary face.",
          colorPlan: "#101820 on a paper field with one emerald accent.",
        }] }), model: "test", attempts: 1 };
        if (call.name.startsWith("collateral-prompt-")) return { value: call.parse({ prompts: [{
          technique: "modular-emblem",
          prompt: "A realistic matte retail product box for Raw Painter with a flat #101820 field, the supergraphic continuing onto one side panel and the mark centred at twenty percent scale, softbox lighting and a seamless studio backdrop, no gradient, no watermark, no gibberish text.",
          negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system",
        }] }), model: "test", attempts: 1 };
        if (call.name === "brand-strategy") return { value: call.parse(strategyRaw), model: "test", attempts: 1 };
        if (call.name === "identity-system") return { value: call.parse(identityRaw), model: "test", attempts: 1 };
        if (call.name === "logo-craft-lane") {
          const requested = call.prompt.match(/literal string "([a-z-]+)"/)?.[1] as LogoTechniqueId | undefined;
          const technique = requested ?? "interlocking";
          if (options.failCraft?.(technique)) throw new Error(`Craft lane exploded for ${technique}.`);
          return { value: call.parse(conceptFor(technique)), model: "test", attempts: 1 };
        }
        if (call.name === "logo-prompts") {
          const ids = [...new Set([...call.prompt.matchAll(/- ([a-z-]+) \(/g)].map((match) => match[1]!))] as LogoTechniqueId[];
          const target = ids[0] ?? "interlocking";
          return { value: call.parse({ prompts: [{ technique: target, prompt: promptFor(target), negativePrompt: "no gradient", composition: "Centred", typography: "Custom" }] }), model: "test", attempts: 1 };
        }
        if (call.name === "creative-director-verdict") {
          const auditSection = call.prompt.split("ITEMS TO AUDIT:")[1] ?? "";
          const matched = [...new Set([...auditSection.matchAll(/\[([a-z-]+)\]/g)].map((match) => match[1]!))];
          const ids = matched.length ? matched : ["interlocking"];
          const scores = { geometryCraft: 9.4, distinctness: 9.3, brandDnaFidelity: 9.2, modernRestraint: 9.1, modelRenderability: 9.2 };
          return { value: call.parse({ verdicts: ids.map((id) => ({ id, status: "APPROVED", subScores: scores, issues: [], refinedPrompt: "" })) }), model: "test", attempts: 1 };
        }
        if (call.name === "cross-lane-distinctness") {
          return { value: call.parse({ collisions: [] }), model: "test", attempts: 1 };
        }
        throw new Error(`Unexpected harness call: ${call.name}`);
      },
    } as unknown as GeminiClient;
    return { client, calls };
  }

  function saveFn() {
    return vi.fn(async (_bytes: Uint8Array, _mime: string, kind: string): Promise<GeneratedAsset> => ({
      id: `asset_${Math.random().toString(36).slice(2, 9)}`,
      url: "/api/branding/assets/generated",
      mime: "image/png", bytes: PNG.length, createdAt: new Date().toISOString(), kind: kind as GeneratedAsset["kind"],
    }));
  }

  function renderFn() {
    return vi.fn(async () => ({
      bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test-render",
    }));
  }

  it("returns 5 ready logos + 1 retryable failed lane and still builds collateral", async () => {
    const { client } = resilientClient({ failCraft: (technique) => technique === "negative-space" });
    const save = saveFn();
    const events: HarnessEvent[] = [];

    const result = await harnessOrchestrator.createBrand(
      { profile: { name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Luxury", colors: HEX, description: "Archival paints." } },
      { client, save, render: renderFn() as never, emit: (event) => events.push(event) },
    );

    expect(result.logos).toHaveLength(6);
    expect(result.logos.filter((logo) => logo.status === "ok")).toHaveLength(5);
    const failed = result.logos.find((logo) => logo.technique === "negative-space");
    const meta = LOGO_TECHNIQUES.find((item) => item.id === "negative-space")!;
    expect(failed).toMatchObject({
      technique: "negative-space",
      label: meta.label,
      conceptName: meta.shortLabel,
      status: "error",
      retryable: true,
    });

    const failedEvent = events.find((event) => event.type === "logo_failed");
    expect(failedEvent).toMatchObject({
      type: "logo_failed",
      brandId: result.brandId,
      technique: "negative-space",
      label: meta.label,
      conceptName: meta.shortLabel,
    });
    expect(events.filter((event) => event.type === "logo_ready")).toHaveLength(5);
    // The identity architect always derives an adaptive plan; the orchestrator
    // renders its 8-10 industry-specific objects instead of the legacy eight.
    expect(events.filter((event) => event.type === "collateral_ready")).toHaveLength(10);
    expect(result.collateral).toHaveLength(10);
    expect(result.collateral.every((item) => item.status === "ok")).toBe(true);
    expect(save.mock.calls.filter((call) => call[2] === "logo")).toHaveLength(5);
    expect(save.mock.calls.filter((call) => call[2] === "packaging")).toHaveLength(10);
  });

  it("still throws a BrandingError when all six logo lanes fail", async () => {
    const { client, calls } = resilientClient({ failCraft: () => true });
    const save = saveFn();
    const events: HarnessEvent[] = [];

    await expect(
      harnessOrchestrator.createBrand(
        { profile: { name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Luxury", colors: HEX, description: "Archival paints." } },
        { client, save, render: renderFn() as never, emit: (event) => events.push(event) },
      ),
    ).rejects.toMatchObject({ kind: "error" });

    expect(calls.filter((name) => name === "logo-craft-lane")).toHaveLength(6);
    expect(calls.some((name) => name.startsWith("collateral-"))).toBe(false);
    expect(save.mock.calls.filter((call) => call[2] === "logo")).toHaveLength(0);
    expect(events.some((event) => event.type === "collateral_ready")).toBe(false);
  });
});

describe("frontier harness brand creation", () => {
  it("runs six isolated craft → prompt → critic lanes and renders six distinct logos", async () => {
    const names: string[] = [];
    const craftCalls = new Map<LogoTechniqueId, LogoConceptSpec>();
    let craftIndex = 0;
    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        names.push(call.name);
        if (call.name === "market-research" || call.name.startsWith("market-research-")) return { value: call.parse({
          competitors: [{ name: "Local Athletic", positioning: "Performance-led retail." }],
          trends: ["Matte performance finishes"], cliches: ["Generic swooshes"],
          differentiation: "One owned construction device.", audience: "Active professionals",
        }), model: "test", attempts: 1 };
        if (call.name.startsWith("collateral-craft-")) return { value: call.parse({ concepts: [{
          conceptName: "Studio Box", rationale: "The locked palette owns the retail field and the supergraphic wraps one side panel.",
          construction: "A matte retail box with one signature field, a continuing supergraphic and the mark at twenty percent of the primary face.",
          colorPlan: "#101820 on a paper field with one emerald accent.",
        }] }), model: "test", attempts: 1 };
        if (call.name.startsWith("collateral-prompt-")) return { value: call.parse({ prompts: [{
          technique: "modular-emblem",
          prompt: "A realistic matte retail product box for Raw Painter with a flat #101820 field, the supergraphic continuing onto one side panel and the mark centred at twenty percent scale, softbox lighting and a seamless studio backdrop, no gradient, no watermark, no gibberish text.",
          negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system",
        }] }), model: "test", attempts: 1 };
        if (call.name === "brand-strategy") return { value: call.parse(strategyRaw), model: "test", attempts: 1 };
        if (call.name === "identity-system") return { value: call.parse(identityRaw), model: "test", attempts: 1 };
        if (call.name === "logo-craft-lane") {
          const technique = (LOGO_TECHNIQUES.find((item) => call.prompt.includes(item.label) && call.prompt.includes("isolated logo concept"))?.id
            ?? LOGO_TECHNIQUES[craftIndex++ % 6]!.id) as LogoTechniqueId;
          const concept = conceptFor(technique);
          craftCalls.set(technique, concept);
          return { value: call.parse({ concepts: [concept] }), model: "test", attempts: 1 };
        }
        if (call.name === "logo-prompts") {
          const ids = [...new Set([...call.prompt.matchAll(/- ([a-z-]+) \(/g)].map((match) => match[1]!))] as LogoTechniqueId[];
          const target = ids[0] ?? [...craftCalls.keys()][0]!;
          return { value: call.parse({ prompts: [{ technique: target, prompt: promptFor(target), negativePrompt: "no gradient", composition: "Centred", typography: "Custom" }] }), model: "test", attempts: 1 };
        }
        if (call.name === "creative-director-verdict") {
          const auditSection = call.prompt.split("ITEMS TO AUDIT:")[1] ?? "";
          const matched = [...new Set([...auditSection.matchAll(/\[([a-z-]+)\]/g)].map((match) => match[1]!))];
          const ids = matched.length ? [matched[0]!] : ["interlocking"];
          const scores = { geometryCraft: 9.4, distinctness: 9.3, brandDnaFidelity: 9.2, modernRestraint: 9.1, modelRenderability: 9.2 };
          return { value: call.parse({ verdicts: ids.map((id) => ({ id, status: "APPROVED", subScores: scores, issues: [], refinedPrompt: "" })) }), model: "test", attempts: 1 };
        }
        if (call.name === "cross-lane-distinctness") {
          return { value: call.parse({ collisions: [] }), model: "test", attempts: 1 };
        }
        if (call.name === "adversarial-prompt-refinement") {
          const matched = call.prompt.match(/TECHNIQUE: ([a-z-]+)/)?.[1] as LogoTechniqueId | undefined;
          const technique = matched ?? "interlocking";
          return { value: call.parse({ flaws: ["Prompt needs tighter optical construction."], rebuilt: { prompt: promptFor(technique), negativePrompt: "no gradient", composition: "Centred", typography: "Custom" } }), model: "test", attempts: 1 };
        }
        throw new Error(`Unexpected harness call: ${call.name}`);
      },
    } as unknown as GeminiClient;

    const save = vi.fn(async (_bytes: Uint8Array, _mime: string, _kind: string): Promise<GeneratedAsset> => ({
      id: `asset_${Math.random().toString(36).slice(2, 9)}`,
      url: "/api/branding/assets/generated",
      mime: "image/png", bytes: PNG.length, createdAt: new Date().toISOString(), kind: "logo",
    }));
    const render = vi.fn(async () => ({
      bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test-render",
    }));
    const events: HarnessEvent[] = [];

    const result = await harnessOrchestrator.createBrand(
      { profile: { name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Luxury", colors: HEX, description: "Archival paints." } },
      { client, save, render: render as never, emit: (event) => events.push(event) },
    );

    expect(names.filter((name) => name === "logo-craft-lane")).toHaveLength(6);
    expect(names.filter((name) => name === "logo-prompts")).toHaveLength(6);
    expect(names.filter((name) => name === "creative-director-verdict").length).toBeGreaterThanOrEqual(6);
    expect(names).toContain("cross-lane-distinctness");
    const collateralEvents = events.filter((event) => event.type === "collateral_ready");
    expect(collateralEvents).toHaveLength(10);
    expect(events.some((event) => event.type === "progress" && event.percent >= 75)).toBe(true);
    expect(result.logos).toHaveLength(6);
    expect(result.logos.map((logo) => logo.technique)).toEqual(LOGO_TECHNIQUES.slice(0, 6).map((item) => item.id));
    expect(result.logos.every((logo) => logo.status === "ok" && logo.critique.approved)).toBe(true);
    expect(new Set(result.logos.map((logo) => logo.prompt)).size).toBe(6);
    expect(events.some((event) => "stage" in event && event.stage === "Adversarial QA")).toBe(true);
    expect(save.mock.calls.filter((call) => call[2] === "logo")).toHaveLength(6);
    expect(save.mock.calls.filter((call) => call[2] === "packaging")).toHaveLength(10);
  });
});
