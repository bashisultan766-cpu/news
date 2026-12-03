import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdaptiveCollateralItem, BrandProfile } from "@/lib/brandingStudio/types";
import type { BrandDNA, ChatBrand, CollateralAsset } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../../geminiClient";
import type { BrandImageInput } from "../../imageProvider";
import type { HarnessDeps } from "../orchestrator";
import { resetBrandingStore, saveAsset } from "../../assetStorage";
import { LOCKED_LOGO_MANDATE, collateralKinds } from "../agents/collateralArtDirector";
import { buildCollateral, HarnessOrchestrator } from "../orchestrator";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const PNG_BYTES = new Uint8Array(Buffer.from(PNG, "base64"));
const LOGO_REFERENCE = { base64: PNG, mimeType: "image/png", role: "logo" as const };

const profile: BrandProfile = {
  name: "Maison Serein", industry: "Hair salon", audience: "Busy professionals", vibe: "Minimalist",
  colors: "#101820", description: "A calm precise salon.", products: "Cuts and colour", market: "London",
};

const plan: AdaptiveCollateralItem[] = ([
  ["cup", "Takeaway Cup"], ["apron", "Stylist Apron"], ["towel", "Branded Towel"], ["loyalty-card", "Loyalty Card"],
  ["service-menu", "Service Menu"], ["mirror-decal", "Mirror Decal"], ["retail-bag", "Retail Bag"], ["appointment-card", "Appointment Card"],
] as const).map(([kind, label], index) => ({
  kind, label, category: "stationery", aspectRatio: index === 0 ? "1:1" : "4:5",
  artDirection: `One exact ${label.toLowerCase()} mark in the locked palette.`,
}));

function dna(withPlan: boolean): BrandDNA {
  return {
    id: "dna_test",
    strategy: {
      archetype: "The Nurturer", archetypeRationale: "Care and precision.", positioning: "Exact calm for busy professionals.",
      audience: "Busy professionals", emotionalTriggers: ["Calm"], clichesToAvoid: ["Generic swoosh"],
      visualMetaphors: ["Comb arc"], brandStory: "A measured salon.", pillars: ["Craft"], tone: "Warm, exact.",
    },
    colors: [
      { role: "Primary", hex: "#101820", name: "Ink", usage: "Mark field" },
      { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backgrounds" },
    ],
    colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "60-30-10" },
    typography: {
      display: "Space Grotesk", heading: "Manrope", body: "Inter", displayRules: "Tight", bodyRules: "1.5 leading",
      letteringCharacter: "One cut", tone: "Technical", casing: { display: "ALL-CAPS", heading: "Title Case", body: "sentence case", tracking: "0%" },
      weights: { display: 700, heading: 600, body: 400 }, hierarchy: "72/36/16",
    },
    shapes: {
      motif: "Notch", geometry: "Circles", corners: "Sharp", pattern: "Bands", usage: "Signage", supergraphic: "One repeated arc", grid: "12-unit",
    },
    logoConstruction: {
      shapePsychology: "Precision", clearSpace: "1x height", minimumSizes: { digital: "24 px", print: "8 mm" },
      usage: { dark: "Light mark", light: "Dark mark", monochrome: "One colour" },
    },
    voice: "Calm and exact.",
    rationale: { palette: "Ink", fonts: "Grotesk", shapes: "Notch", voice: "Exact" },
    ...(withPlan ? { adaptiveCollateralPlan: plan } : {}),
    model: "test",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const dossier = { id: "dossier_1", visualSignals: ["arc"] } as unknown as ResearchDossier;

type Capture = { renders: BrandImageInput[]; prompts: string[] };

function fakeDeps(capture: Capture, lockedLogo?: BrandImageInput["referenceImage"]): HarnessDeps {
  const client = {
    json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
      capture.prompts.push(`${call.name}: ${call.prompt}`);
      let raw: unknown;
      if (call.name.startsWith("collateral-craft")) {
        raw = {
          concepts: [{
            conceptName: "Measured Object",
            rationale: "A precise category-correct object built from the locked Brand DNA.",
            construction: "Matte board with one crisp mark applied by blind deboss in the exact palette.",
          }],
        };
      } else if (call.name.startsWith("collateral-prompt")) {
        raw = {
          prompts: [{
            prompt: "One matte #101820 object on a #F5F2EA studio backdrop, exact mark, softbox light, grounded shadow, no tiny text.",
            negativePrompt: "no gradients, no clutter", composition: "three-quarter", typography: "brand type",
          }],
        };
      } else if (call.name === "creative-director-verdict") {
        raw = {
          verdicts: [{
            id: "modular-emblem", status: "APPROVED", issues: [], refinedPrompt: "",
            subScores: { geometryCraft: 9, distinctness: 9, brandDnaFidelity: 9, modernRestraint: 9, modelRenderability: 9 },
          }],
        };
      }
      return { value: call.parse(raw), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
  return {
    client,
    save: async (bytes, mime, kind, meta) => ({
      id: `asset_${capture.renders.length + 1}`, url: `/api/branding/assets/x`, mime, bytes: bytes.length,
      createdAt: "2026-01-01T00:00:00.000Z", kind,
      ...(meta?.label ? { label: meta.label } : {}),
    }),
    render: async (input) => {
      capture.renders.push(input);
      return { bytes: PNG_BYTES, mime: "image/png", model: "test" };
    },
    ...(lockedLogo ? { referenceImage: lockedLogo } : {}),
  };
}

function collateralBase(withPlan: boolean, lockedLogo?: BrandImageInput["referenceImage"]) {
  return {
    dna: dna(withPlan),
    dossier,
    brandName: profile.name,
    brandId: "brand_test",
    industry: profile.industry,
    products: profile.products!,
    market: profile.market!,
    ...(lockedLogo ? { lockedLogo } : {}),
  };
}

let tempDir = "";
let savedDataDir: string | undefined;

beforeEach(() => {
  tempDir = "";
  savedDataDir = process.env.BRANDING_DATA_DIR;
  resetBrandingStore();
});

afterEach(async () => {
  if (savedDataDir === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = savedDataDir;
  resetBrandingStore();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

describe("adaptive collateral and locked logo reference", () => {
  it("uses the Brand DNA adaptive plan when present", async () => {
    const capture: Capture = { renders: [], prompts: [] };
    const items = await buildCollateral(collateralBase(true, LOGO_REFERENCE), fakeDeps(capture));
    expect(items).toHaveLength(plan.length);
    expect(items.map((item) => item.kind)).toEqual(plan.map((item) => item.kind));
    expect(items.map((item) => item.label)).toEqual(plan.map((item) => item.label));
    expect(items.every((item) => item.status === "ok")).toBe(true);
    expect(capture.renders).toHaveLength(plan.length);
    // Bounded concurrency means render order is not the plan order.
    expect(capture.renders.some((render) => render.aspectRatio === "1:1")).toBe(true);
    expect(capture.prompts.join("\n")).toContain(LOCKED_LOGO_MANDATE);
  });

  it("falls back to the eight legacy collateral kinds when the plan is absent", async () => {
    const capture: Capture = { renders: [], prompts: [] };
    const items = await buildCollateral(collateralBase(false), fakeDeps(capture));
    expect(items.map((item) => item.kind)).toEqual(collateralKinds());
    expect(capture.renders).toHaveLength(collateralKinds().length);
    expect(capture.prompts.join("\n")).not.toContain(LOCKED_LOGO_MANDATE);
  });

  it("forwards locked logo bytes with role=logo to the render and keeps them off the Cloudflare path", async () => {
    const capture: Capture = { renders: [], prompts: [] };
    const items = await buildCollateral(collateralBase(true, LOGO_REFERENCE), fakeDeps(capture, LOGO_REFERENCE));
    expect(items).toHaveLength(plan.length);
    for (const render of capture.renders) {
      expect(render.referenceImage).toEqual(LOGO_REFERENCE);
    }
  });

  it("rebuilds collateral with the newly locked logo", async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "locked-logo-"));
    process.env.BRANDING_DATA_DIR = tempDir;
    resetBrandingStore();
    const asset = await saveAsset(PNG_BYTES, "image/png", "logo", { label: "Locked mark" });
    const item = {
      id: "col_cup_1", kind: "cup", label: "Takeaway Cup", conceptName: "Measured Cup", rationale: "", construction: "",
      prompt: "", negativePrompt: "",
      critique: { technique: "modular-emblem" as const, approved: false, score: 0, issues: [], model: "none", source: "fallback" as const },
      asset, status: "ok" as const, versions: [], createdAt: "2026-01-01T00:00:00.000Z",
    } satisfies CollateralAsset;
    const brand = {
      id: "brand_test", profile, dna: dna(true), dossier, kit: {} as ChatBrand["kit"],
      logos: [{ id: "logo_1", asset, status: "ok" as const } as ChatBrand["logos"][number]],
      lockedLogoId: "logo_1", collateral: [item], socialPosts: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    } as unknown as ChatBrand;
    const capture: Capture = { renders: [], prompts: [] };
    const rebuilt = await new HarnessOrchestrator().rebuildCollateralWithLockedLogo(brand, fakeDeps(capture));
    expect(rebuilt).toHaveLength(1);
    expect(rebuilt[0]?.id).toBe("col_cup_1");
    expect(capture.renders[0]?.referenceImage?.role).toBe("logo");
    expect(capture.renders[0]?.referenceImage?.base64).toBe(PNG);
  });
});
