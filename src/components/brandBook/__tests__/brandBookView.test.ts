import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrandDNA, ChatBrand } from "@/lib/brandingStudio/studioTypes";
import BrandBookView from "../BrandBookView";

const PROFILE = {
  name: "Maison Serein", industry: "Hair salon", audience: "Busy professionals", vibe: "Minimalist",
  colors: "#101820", description: "A calm precise salon.",
} as const;

const ASSET = {
  id: "asset_1", url: "/api/branding/assets/asset_1", mime: "image/png", bytes: 1024,
  createdAt: "2026-01-01T00:00:00.000Z",
} as const;

function baseDna(): BrandDNA {
  return {
    id: "dna_test",
    strategy: {
      archetype: "The Nurturer", archetypeRationale: "Care and precision.", positioning: "Exact calm for busy professionals.",
      audience: "Busy professionals", emotionalTriggers: ["Calm", "Trust"], clichesToAvoid: ["Generic salon swoosh"],
      visualMetaphors: ["Comb arc"], brandStory: "A measured salon built around exact cuts.", pillars: ["Craft", "Care"], tone: "Warm, exact.",
    },
    colors: [
      { role: "Primary", hex: "#101820", name: "Ink", usage: "Mark field" },
      { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backdrops" },
      { role: "Accent", hex: "#2F7A63", name: "Sage", usage: "Accent cuts" },
    ],
    colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "60-30-10" },
    typography: {
      display: "Space Grotesk", heading: "Manrope", body: "Inter", displayRules: "Tight", bodyRules: "1.5 leading",
      letteringCharacter: "One cut", tone: "Technical",
      casing: { display: "ALL-CAPS", heading: "Title Case", body: "sentence case", tracking: "0%" },
      weights: { display: 700, heading: 600, body: 400 }, hierarchy: "72/36/16",
    },
    shapes: {
      motif: "Notch", geometry: "Circles", corners: "Sharp", pattern: "Bands", usage: "Signage",
      supergraphic: "One repeated arc", grid: "12-unit grid",
    },
    logoConstruction: {
      shapePsychology: "Precision", clearSpace: "1x mark height",
      minimumSizes: { digital: "25 px", print: "7 mm" },
      usage: { dark: "Light mark", light: "Dark mark", monochrome: "One colour" },
    },
    voice: "Calm and exact.",
    rationale: { palette: "Ink", fonts: "Grotesk", shapes: "Notch", voice: "Exact" },
    model: "test",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

function withAgencyExtras(dna: BrandDNA): BrandDNA {
  return {
    ...dna,
    strategyBible: {
      brandStory: "A single chair and a refusal to rush.", vision: "Become the calmest salon in the city.",
      mission: "Deliver exact cuts.", purpose: "Give people an hour that feels measured.",
      manifestoQuote: "Precision is a form of kindness.",
      coreValues: [{ title: "Exact craft", description: "Every cut is measured." }],
      brandPersonality: ["Measured", "Warm"], emotionalFeeling: ["Calm", "Trust"],
      brandKeywords: ["precision cut", "calm salon"],
      targetAudience: { primary: "Busy professionals", lifestyle: ["Early starts"], needs: ["Repeatable cut"] },
      brandVoice: {
        summary: "Warm and exact.", characteristics: [{ trait: "Measured", description: "Short sentences." }],
        examples: [{ insteadOf: "Transform your look!", say: "A cut that holds its shape." }],
      },
      visualPositioning: "The quietest salon in its category.",
    },
    colorSystem: {
      swatches: [{
        name: "Ink", role: "Primary", hex: "#101820",
        rgb: { r: 16, g: 24, b: 32 }, cmyk: { c: 50, m: 25, y: 0, k: 87 }, hsb: { h: 210, s: 50, b: 13 },
        usage: ["Mark fields", "Never as a pastel"], emotionalFeel: "Grounded authority",
      }],
      ratio603010: { dominant: "#101820", secondary: "#F5F2EA", accent: "#2F7A63" },
      extendedShades: ["#2B3F52", "#475F74"],
      colorDonts: ["No gradients", "No off-palette tints"],
    },
    typographySystem: {
      primaryFont: { name: "Space Grotesk", category: "sans", rationale: "Geometric lead.", recommendedWeights: ["700"] },
      secondaryFont: { name: "Manrope", category: "sans", rationale: "Section hierarchy.", recommendedWeights: ["600"] },
      accentFont: { name: "Inter", category: "sans", rationale: "Long-form reading.", recommendedWeights: ["400"] },
      typeScale: (["H1", "H2", "H3", "H4", "H5", "H6", "Paragraph", "Small", "Caption"] as const).map((level, index) => ({
        level, font: "Space Grotesk", weight: "700", sizePx: 72 - index * 7, sizePt: Math.round((72 - index * 7) * 0.75),
      })),
      headlineTreatments: ["Display 72/0.92"],
    },
    imageryDirection: {
      categories: [{ title: "Product Photography", doGuideline: "One cut on plinth.", dontGuideline: "No stock models." }],
    },
    adaptiveCollateralPlan: [{
      kind: "cup", label: "Takeaway Cup", category: "packaging", aspectRatio: "1:1",
      artDirection: "One exact mark on a matte cup.",
    }],
  };
}

function makeBrand(dna: BrandDNA): ChatBrand {
  return {
    id: "brand_test",
    profile: PROFILE,
    dna,
    kit: { taglines: ["Calm, then exact."] } as ChatBrand["kit"],
    dossier: {} as ChatBrand["dossier"],
    logos: [{
      id: "logo_1", technique: "interlocking", label: "Interlocking", conceptName: "Measured Notch",
      asset: ASSET, status: "ok" as const, critique: { score: 9 } as ChatBrand["logos"][number]["critique"], versions: [],
    }] as unknown as ChatBrand["logos"],
    collateral: [{
      id: "col_1", kind: "cup", label: "Takeaway Cup", conceptName: "Measured Cup", asset: ASSET, status: "ok" as const, versions: [],
    }] as unknown as ChatBrand["collateral"],
    socialPosts: [],
    lockedLogoId: "logo_1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  } as unknown as ChatBrand;
}

describe("BrandBookView server render", () => {
  it("renders every spread for a full agency Brand Bible", () => {
    const markup = renderToStaticMarkup(createElement(BrandBookView, { chatId: "chat_test", brand: makeBrand(withAgencyExtras(baseDna())) }));
    for (const id of ["bb-cover", "bb-strategy", "bb-audience-voice", "bb-logo-system", "bb-colour-type", "bb-design-toolkit", "bb-applications", "bb-social-governance"]) {
      expect(markup).toContain(`id="${id}"`);
    }
    expect((markup.match(/brand-book-sheet/g) ?? []).length).toBeGreaterThanOrEqual(8);
    expect(markup).toContain("break-after-page");
    expect(markup).toContain("Precision is a form of kindness.");
    expect(markup).toContain("Instead of");
    expect(markup).toContain("Transform your look!");
    expect(markup).toContain("HSB 210° / 50% / 13%");
    expect(markup).toContain("Aa Bb Cc 0123");
    expect(markup).toContain("1.618");
    expect(markup).toContain("Print: 7mm | Digital: 25px");
    expect(markup).toContain("Stretched");
    expect(markup).toContain("seamless");
    expect(markup).toContain("Takeaway Cup");
  });

  it("renders cleanly for a legacy DNA with no optional Brand Bible fields", () => {
    const markup = renderToStaticMarkup(createElement(BrandBookView, { chatId: "chat_test", brand: makeBrand(baseDna()) }));
    expect(markup).toContain("Maison Serein");
    expect(markup).toContain("break-after-page");
    expect(markup).toContain("A measured salon built around exact cuts.");
    expect(markup).toContain("DO");
    expect(markup).not.toContain("undefined");
  });
});
