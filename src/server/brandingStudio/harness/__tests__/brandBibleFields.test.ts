import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { BrandDNA, BrandStrategy } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { StrategyBible } from "@/lib/brandingStudio/types";
import type { GeminiClient } from "../../geminiClient";
import { hexToCmyk } from "@/lib/brandingStudio/colorMath";
import { buildStrategistPrompt, parseStrategist } from "../agents/brandStrategist";
import { identityArchitect } from "../agents/identityArchitect";

const profile: BrandProfile = {
  name: "Maison Serein",
  industry: "Hair salon",
  audience: "Busy professionals",
  vibe: "Minimalist",
  colors: "#101820",
  description: "A calm, precise hair salon for busy professionals.",
  products: "Cuts, colour and styling",
  market: "London",
};

const dossier = { id: "dossier_1", visualSignals: ["arch", "arc", "notch"] } as unknown as ResearchDossier;

const strategyRaw = {
  category: "Premium hair salon",
  archetype: "The Nurturer",
  archetypeRationale: "Care and precision are the category's unmet promise.",
  positioning: "For busy professionals who need calm precision, Maison Serein is the salon that delivers exact cuts without theatre.",
  audience: "Busy professionals who value quiet expertise.",
  emotionalTriggers: ["Calm", "Trust", "Clarity", "Confidence", "Ease", "Belonging"],
  clichesToAvoid: ["Generic salon swoosh", "Stock smiling models", "Gold serif cliché"],
  visualMetaphors: ["Comb arc", "Clean parting", "Measured notch", "Folded towel"],
  brandStory: "Maison Serein began as a single chair and a refusal to rush. Every cut is measured, every product earns its shelf. The salon keeps the ritual calm and the result exact. Nothing decorative survives.",
  pillars: ["Craft", "Care", "Precision", "Calm"],
  tone: "Warm, exact, never precious.",
  audienceInsights: ["Wants a quiet appointment", "Values a repeatable result"],
  keywordThemes: ["precision cut", "calm salon", "colour craft"],
  visualSignals: ["Comb arc", "Clean parting", "Measured notch"],
  competitorNames: ["Real Rival One"],
  positioningGaps: ["Quiet expertise"],
  symbolStory: "The comb arc becomes a single measured notch that reads at every salon touchpoint and in the 64px avatar.",
};

const bible: StrategyBible = {
  brandStory: "A single chair, a refusal to rush, and a standard that survives every appointment.",
  vision: "Become the most trusted calm salon in the city.",
  mission: "Deliver exact cuts and honest care to busy professionals.",
  purpose: "Give people one hour that feels measured, not rushed.",
  manifestoQuote: "Precision is a form of kindness.",
  coreValues: [
    { title: "Exact craft", description: "Every cut is measured before it is styled." },
    { title: "Quiet care", description: "No upsell theatre in the chair." },
    { title: "Honest time", description: "Appointments start when promised." },
    { title: "Repeatable result", description: "The cut grows out cleanly." },
  ],
  brandPersonality: ["Measured", "Warm", "Precise", "Unfussy", "Assured", "Attentive"],
  emotionalFeeling: ["Calm", "Trust", "Clarity", "Ease", "Confidence"],
  brandKeywords: ["precision cut", "calm salon", "colour craft", "measured", "quiet", "trust", "craft", "care"],
  targetAudience: {
    primary: "Busy professionals",
    secondary: "Design-conscious locals",
    lifestyle: ["Early appointments", "Minimal routines"],
    needs: ["A repeatable cut", "No theatre"],
  },
  brandVoice: {
    summary: "Warm, exact and never precious.",
    characteristics: [{ trait: "Measured", description: "Short sentences, no hype." }],
    examples: [{ insteadOf: "Transform your look!", say: "A cut that holds its shape." }],
  },
  visualPositioning: "The quietest, most exact salon in its category.",
};
Object.assign(strategyRaw, { strategyBible: bible });

const identityRaw = {
  taglines: ["Measured by design.", "Calm, then exact.", "Nothing decorative.", "Craft you can repeat.", "A quiet standard."],
  palette: [
    { role: "Primary", hex: "#101820", name: "Ink", usage: "Primary mark field." },
    { role: "Secondary", hex: "#E8E2D4", name: "Stone", usage: "Secondary fields." },
    { role: "Accent", hex: "#2F7A63", name: "Sage", usage: "Accent cuts only." },
    { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backgrounds." },
    { role: "Dark", hex: "#0A0C0F", name: "Carbon", usage: "Deep surfaces." },
    { role: "Highlight", hex: "#C6A15B", name: "Ochre", usage: "Ephemeral badges." },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "Geometric display with neutral body." },
  voice: "Precise, practical and quietly confident about material truth.",
  strategy: { positioning: "Exact calm.", story: "A measured salon.", audience: "Busy professionals.", pillars: ["Craft", "Care", "Precision"] },
  shapes: {
    motif: "Measured notch", geometry: "Circles", corners: "One sharp cut", pattern: "Matte bands",
    usage: "Signage and stationery",
    supergraphic: "One 12-unit comb arc repeats across the mirror decal and crops into a corner notch in the 64px avatar.",
    grid: "12-unit arc grid; 48 pt macro module.",
  },
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  typography: { displayRules: "Tight display.", bodyRules: "1.5 leading.", letteringCharacter: "One cut terminal.", tone: "Technical" },
  rationale: { palette: "Ink for permanence.", fonts: "Geometric display.", shapes: "Notch from the comb.", voice: "Precision not hype." },
};

const extraIdentityRaw = {
  ...identityRaw,
  colorSystem: {
    swatches: identityRaw.palette.map((swatch) => ({
      name: swatch.name, role: swatch.role, hex: swatch.hex,
      usage: [swatch.usage, `Never use ${swatch.name} as a full-page field.`],
      emotionalFeel: "Measured calm",
    })),
    colorDonts: ["No gradients", "No off-palette tints", "No accent fields", "No near-black substitutions"],
  },
  typographySystem: {
    primaryFont: { name: "Space Grotesk", category: "sans", rationale: "Leads with geometric clarity.", recommendedWeights: ["500", "700"] },
    secondaryFont: { name: "Manrope", category: "sans", rationale: "Structures sections.", recommendedWeights: ["400", "600"] },
    accentFont: { name: "Inter", category: "sans", rationale: "Sustains reading.", recommendedWeights: ["400", "500"] },
    typeScale: (["H1", "H2", "H3", "H4", "H5", "H6", "Paragraph", "Small", "Caption"] as const).map((level, index) => ({
      level, font: "Space Grotesk", weight: "600", sizePx: 72 - index * 7, sizePt: Math.round((72 - index * 7) * 0.75),
    })),
    headlineTreatments: ["Display 72/0.92, tight tracking."],
  },
  imageryDirection: {
    categories: [
      { title: "Portrait / Subject", doGuideline: "One stylist at work.", dontGuideline: "No stock smiles." },
      { title: "Product Photography", doGuideline: "Exact bottles on plinth.", dontGuideline: "No invented packaging." },
      { title: "Interior / Environment", doGuideline: "Calm salon interior.", dontGuideline: "No generic office." },
      { title: "Social Media Aesthetic", doGuideline: "One focal cut.", dontGuideline: "No trend templates." },
      { title: "Texture & Material", doGuideline: "Matte stone close crop.", dontGuideline: "No gradients." },
    ],
  },
  adaptiveCollateralPlan: [
    ["cup", "Takeaway Cup"], ["apron", "Stylist Apron"], ["towel", "Branded Towel"], ["loyalty-card", "Loyalty Card"],
    ["service-menu", "Service Menu"], ["mirror-decal", "Mirror Decal"], ["retail-bag", "Retail Bag"], ["appointment-card", "Appointment Card"],
  ].map(([kind, label]) => ({
    kind, label, category: "stationery", aspectRatio: "1:1", artDirection: "One mark in exact palette hexes.",
  })),
};

function fakeClient(raw: unknown): GeminiClient {
  return {
    json: async (call: { parse: (value: unknown) => unknown }) => ({
      value: call.parse(raw), model: "test", attempts: 1,
    }),
  } as unknown as GeminiClient;
}

const strategy: BrandStrategy = {
  archetype: "The Nurturer",
  archetypeRationale: "Care and precision are the promise.",
  positioning: "Exact calm for busy professionals.",
  audience: "Busy professionals who value quiet expertise.",
  emotionalTriggers: ["Calm", "Trust", "Clarity"],
  clichesToAvoid: ["Generic salon swoosh"],
  visualMetaphors: ["Comb arc", "Measured notch"],
  brandStory: "A measured salon with a quiet standard.",
  pillars: ["Craft", "Care", "Precision"],
  tone: "Warm, exact, never precious.",
};

describe("agency-grade Brand Bible fields", () => {
  it("parses a complete strategy bible and asks the model for one", () => {
    const result = parseStrategist(strategyRaw, profile, "test");
    expect(result.strategyBible).toEqual(bible);
    expect(buildStrategistPrompt({ profile, instructions: "", skills: "" })).toContain("strategyBible");
  });

  it("derives a coherent strategy bible from model-authored strategy when absent", () => {
    const result = parseStrategist({ ...strategyRaw, strategyBible: undefined }, profile, "test");
    const derived = result.strategyBible;
    expect(derived.brandStory).toBe(strategyRaw.brandStory);
    expect(derived.coreValues.length).toBeGreaterThanOrEqual(4);
    expect(derived.brandVoice.examples[0]?.insteadOf).toBe("Generic salon swoosh");
    expect(derived.brandKeywords.length).toBeGreaterThanOrEqual(8);
  });

  it("keeps all new fields in Brand DNA and computes swatch numbers from hex", async () => {
    const result = await identityArchitect(
      { profile, dossier, strategy, strategyBible: bible },
      { client: fakeClient(extraIdentityRaw) },
    );
    const dna = result.dna as BrandDNA;
    expect(dna.strategyBible).toBe(bible);
    expect(dna.colorSystem?.swatches).toHaveLength(6);
    expect(dna.colorSystem?.swatches[0]?.cmyk).toEqual(hexToCmyk("#101820"));
    expect(dna.colorSystem?.swatches[0]?.hsb.b).toBe(13);
    expect(dna.colorSystem?.extendedShades.length).toBeGreaterThanOrEqual(6);
    expect(dna.typographySystem?.typeScale.map((entry) => entry.level)).toEqual([
      "H1", "H2", "H3", "H4", "H5", "H6", "Paragraph", "Small", "Caption",
    ]);
    expect(dna.imageryDirection?.categories).toHaveLength(5);
    expect(dna.adaptiveCollateralPlan).toHaveLength(8);
    expect(dna.adaptiveCollateralPlan?.some((item) => item.kind === "apron")).toBe(true);
  });

  it("derives Brand Bible extensions when the model omits them", async () => {
    const cafe: BrandProfile = { ...profile, name: "Rue Cafe", industry: "Cafe", products: "Coffee and pastry" };
    const result = await identityArchitect(
      { profile: cafe, dossier, strategy },
      { client: fakeClient(identityRaw) },
    );
    const dna = result.dna as BrandDNA;
    expect(dna.colorSystem?.swatches).toHaveLength(identityRaw.palette.length);
    expect(dna.typographySystem?.typeScale).toHaveLength(9);
    expect(dna.imageryDirection?.categories.length).toBeGreaterThanOrEqual(4);
    const kinds = dna.adaptiveCollateralPlan?.map((item) => item.kind) ?? [];
    expect(kinds).toEqual(expect.arrayContaining(["cup", "sleeve", "pastry-box", "menu"]));
    expect(dna.strategyBible?.brandStory).toBe(strategy.brandStory);
  });

  it("accepts legacy Brand DNA with none of the optional fields", () => {
    const legacy: BrandDNA = {
      id: "dna_legacy",
      strategy,
      colors: [],
      colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "60-30-10" },
      typography: {} as BrandDNA["typography"],
      shapes: {} as BrandDNA["shapes"],
      logoConstruction: {} as BrandDNA["logoConstruction"],
      voice: "Calm and exact.",
      rationale: { palette: "Ink.", fonts: "Grotesk.", shapes: "Notch.", voice: "Exact." },
      model: "old-model",
      createdAt: "2025-01-01T00:00:00.000Z",
    };
    const parsed = JSON.parse(JSON.stringify(legacy)) as BrandDNA;
    expect(parsed.id).toBe("dna_legacy");
    expect(parsed).not.toHaveProperty("strategyBible");
    expect(parsed).not.toHaveProperty("colorSystem");
  });

  it("hands the strategy bible to the architect and emits the full DNA on brand_dna", async () => {
    const source = await readFile(
      path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "orchestrator.ts"),
      "utf8",
    );
    expect(source).toContain("strategyBible: strategist.strategyBible");
    expect(source).toContain('deps.emit?.({ type: "brand_dna", brand: liveBrand })');
  });
});
