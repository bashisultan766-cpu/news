import { describe, expect, it } from "vitest";
import { LOGO_TECHNIQUES, type BrandDNA, type LogoConceptSpec } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../../geminiClient";
import { collateralArtDirector, cleanCollateralPrompt } from "../agents/collateralArtDirector";
import { deterministicCollateralIssues } from "../agents/creativeDirectorCritic";
import { buildPromptMasterPrompt, cleanPrompt } from "../agents/promptMasterEngineer";

const PRIMARY = "#101820";
const BACKGROUND = "#F5F2EA";
const ACCENT = "#C6A15B";

const dna = {
  colors: [
    { role: "Primary", hex: PRIMARY, name: "Ink", usage: "Mark field" },
    { role: "Background", hex: BACKGROUND, name: "Paper", usage: "Studio backdrop" },
    { role: "Accent", hex: ACCENT, name: "Ochre", usage: "Punctuation" },
  ],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink owns the field." },
  shapes: { motif: "arc", geometry: "Circles", supergraphic: "Repeating arc", grid: "12-unit" },
  typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter", letteringCharacter: "One cut terminal" },
  voice: "Direct and precise.",
  strategy: { positioning: "Archival precision for professional painters.", archetype: "Creator" },
  styleDirection: {
    finish: "Matte uncoated stock", mood: "Confident, restrained", imagery: "Clean studio plinth",
    dos: ["One focal mass", "Exact hexes only"], donts: ["No gradients", "No stock icons"],
  },
} as unknown as BrandDNA;

const dossier = { id: "d_1", symbolStory: "One fused brush arc.", visualSignals: ["bold arc"] } as unknown as ResearchDossier;

function conceptFor(technique: (typeof LOGO_TECHNIQUES)[number]["id"]): LogoConceptSpec {
  const meta = LOGO_TECHNIQUES.find((item) => item.id === technique)!;
  return {
    technique, label: meta.label, conceptName: "Shared Stem", rationale: "Two stems share one spine.",
    construction: meta.constructionBrief, silhouette: "One solid silhouette.",
    negativeSpace: "One erased counter.", colorPlan: `${PRIMARY} on paper.`,
  };
}

describe("agency collateral art direction", () => {
  it("locks Brand DNA hexes, studio backdrop, category form and live research signals", async () => {
    const directs: string[] = [];
    const rawPrompt = `A heavy-duty matte corrugated equipment carton for Raw Painter wholesale sports equipment, exact ${PRIMARY} field on a matte ${BACKGROUND} studio backdrop, one ${ACCENT} accent cut, repeating arc supergraphics by blind deboss, the mark once in clean bold type, three-quarter hero on an architectural plinth, soft directional key light and grounded contact shadow, own one owned construction device, no generic swoosh cliché, no barcodes, no QR codes, no tiny body text.`;
    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        directs.push(call.prompt);
        const value =
          call.name === "collateral-craft-box"
            ? { concepts: [{
                conceptName: "Equipment Carton", rationale: "A carton built for wholesale sports equipment.",
                construction: "Heavy-duty matte corrugated board with reinforced edges and one signature field.",
                colorPlan: `${PRIMARY} on ${BACKGROUND}.`,
              }] }
            : call.name === "collateral-prompt-box"
              ? { prompts: [{ technique: "box", prompt: rawPrompt, negativePrompt: "no clutter", composition: "three-quarter hero", typography: "mark only" }] }
              : undefined;
        if (value === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
        return { value: call.parse(value), model: "test", attempts: 1 };
      },
    } as unknown as GeminiClient;

    const result = await collateralArtDirector({
      kind: "box", dna, dossier, brandName: "Raw Painter",
      industry: "wholesale sports equipment", products: "training gear", market: "Pakistan",
      differentiation: "One owned construction device", competitorCliches: ["generic swoosh"],
      competitors: ["CedarEx Sports"],
    }, { client });

    expect(result.prompt).toContain(PRIMARY);
    expect(result.prompt).toContain(BACKGROUND);
    expect(result.prompt).toContain("wholesale sports equipment");
    expect(result.prompt).toContain("no barcodes");
    expect(result.prompt).toContain("no tiny body text");
    expect(result.prompt).not.toContain("#1A1A1A");
    expect(result.prompt).not.toContain("#F9F9F9");
    // Director prompts carry the category, research and studio-lock rules.
    const combined = directs.join("\n");
    expect(combined).toContain("wholesale sports equipment");
    expect(combined).toContain("One owned construction device");
    expect(combined).toContain("generic swoosh");
    expect(combined).toContain(BACKGROUND);
    expect(combined).toContain("CedarEx Sports");
    expect(combined).toContain("no tiny body text");
  });

  it("normalises off-palette hexes and adds the studio backdrop lock", () => {
    const cleaned = cleanCollateralPrompt(
      `A rigid carton with a stray #FFB6C1 panel and ${PRIMARY} field, three-quarter hero, ${dna.colors.length} colours.`,
      dna, "Raw Painter",
    );
    expect(cleaned).not.toContain("#FFB6C1");
    expect(cleaned).toContain(PRIMARY);
    expect(cleaned).toContain(BACKGROUND);
    expect(cleaned).toMatch(/backdrop/i);
    expect(cleaned).toContain("no fake barcodes");
    expect(cleaned).toContain("no QR codes");
  });
});

describe("deterministic collateral checks", () => {
  const clean = `A matte equipment carton, exact ${PRIMARY} on a flat ${BACKGROUND} studio backdrop, blind-debossed mark, three-quarter plinth hero, soft key light, no barcodes, no tiny body text, no garbled letters.`;

  it("passes a brand-locked prompt and rejects off-palette hexes", () => {
    expect(deterministicCollateralIssues(clean, dna)).toEqual([]);
    const off = deterministicCollateralIssues(`${clean} A stray #123456 accent.`, dna);
    expect(off.some((issue) => issue.includes("Off-palette"))).toBe(true);
  });

  it("rejects affirmative barcode and pink-backdrop drift but ignores negations", () => {
    const barcode = deterministicCollateralIssues(`${clean} A printed barcode on the front.`, dna);
    expect(barcode.some((issue) => issue.includes("Barcode"))).toBe(true);
    const pink = deterministicCollateralIssues(`${clean} A pastel pink studio backdrop.`, dna);
    expect(pink.some((issue) => issue.includes("pastel"))).toBe(true);
  });
});

describe("wordmark vs icon-only prompt rules", () => {
  it("quotes the exact brand name once for wordmark lanes and strips it for icon-only", () => {
    const base = { dna, dossier, instructions: "", skills: "" };
    const wordmark = buildPromptMasterPrompt({ ...base, brandName: "ZZLUX", concepts: [conceptFor("bespoke-wordmark")] });
    expect(wordmark).toContain(`bold clean custom typography reading "ZZLUX"`);
    expect(wordmark).toContain("wide clean letter-spacing");
    expect(wordmark.toLowerCase()).toContain("zero taglines, zero subtext");

    const icon = buildPromptMasterPrompt({ ...base, brandName: "ZZLUX", concepts: [conceptFor("negative-space")] });
    expect(icon).toContain("ICON-ONLY");
    expect(icon).toContain("zero text");
    expect(icon).toContain("55-65%");

    const cleaned = cleanPrompt(`ZZLUX negative-space mark ${PRIMARY} on ${BACKGROUND}, crisp flat vector edges, no text.`, dna, conceptFor("negative-space"), "ZZLUX");
    expect(cleaned).not.toMatch(/ZZLUX/i);
  });
});
