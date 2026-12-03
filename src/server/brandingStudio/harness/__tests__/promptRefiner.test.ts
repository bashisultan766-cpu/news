import { describe, expect, it } from "vitest";
import type { BrandDNA, LogoConceptSpec, LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import type { GeminiClient } from "../../geminiClient";
import { deterministicPromptIssues } from "../agents/promptMasterEngineer";
import { promptRefiner } from "../agents/promptRefiner";

const PRIMARY = "#0B1F3A";
const SECONDARY = "#E4572E";
const ACCENT = "#F3E9DC";
const OFF_PALETTE = "#123456";

const dna = {
  colors: [
    { role: "Primary", hex: PRIMARY, name: "Ink", usage: "Mark field" },
    { role: "Secondary", hex: SECONDARY, name: "Ember", usage: "One accent cut" },
    { role: "Accent", hex: ACCENT, name: "Paper", usage: "Background" },
  ],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink owns the field." },
  shapes: { motif: "wing", geometry: "Circles", supergraphic: "Repeating wing notch" },
  strategy: { positioning: "Precision courier identity for fast, exact deliveries." },
} as unknown as BrandDNA;

const concept: LogoConceptSpec = {
  technique: "negative-space",
  label: "Clever Negative-Space Mark",
  conceptName: "Hidden Wing",
  rationale: "A solid courier square hides one wing inside its counter.",
  construction: "Carve exactly one wing figure inside a heavy rounded square.",
  silhouette: "One solid rounded square with a single erased counter.",
  negativeSpace: "A hidden wing inside the counter.",
  colorPlan: `${PRIMARY} on paper.`,
};

const current: LogoPrompt = {
  technique: "negative-space",
  prompt: `A solid rounded square for the Koda Verse mark with one precise eraser cut that hides a wing inside the counter, exact ${PRIMARY} fill on a flat field, crisp vector edges, mark fills sixty percent of the frame, no text, no gradient, no watermark.`,
  negativePrompt: "no gradient, no bevel, no glow, no watermark",
  composition: "Centred",
  typography: "No type",
  model: "test",
};

// Two locked DNA hexes plus one off-palette stray. The refiner must scrub the
// stray without dumping the rest of the Brand DNA palette into the mark.
const rebuiltRaw = `A heavy solid square with one precise counter cut that forms a hidden wing, filled with ${PRIMARY} on a flat ${ACCENT} field, one ${SECONDARY} accent along the cut, a stray ${OFF_PALETTE} line, crisp vector edges, balanced optical weight, mark at sixty percent of the frame, one confident silhouette that reads at sixteen pixels.`;

function hexesIn(text: string): string[] {
  return text.match(/#[0-9a-f]{6}\b/gi) ?? [];
}

describe("promptRefiner 2-3 hex logo contract", () => {
  it("keeps 2-3 DNA hexes, scrubs off-palette hexes and stays icon-only text-free", async () => {
    const prompts: string[] = [];
    const client = {
      json: async (call: { prompt: string; parse: (raw: unknown) => unknown }) => {
        prompts.push(call.prompt);
        return {
          value: call.parse({
            flaws: ["The rebuilt prompt drifted to a stray off-palette hex and typed the brand name."],
            rebuilt: {
              prompt: rebuiltRaw,
              negativePrompt: "no gradient, no bevel, no glow",
              composition: "Centred",
              typography: "No type",
            },
          }),
          model: "test",
          attempts: 1,
        };
      },
    } as unknown as GeminiClient;

    const result = await promptRefiner(
      {
        prompt: current,
        concept,
        dna,
        brandName: "Koda Verse",
        criticFeedback: ["Keep the hidden wing inside the counter."],
        criticReference: "Use a single thick square with the wing cut fully inside.",
      },
      { client },
    );

    // Same FLUX.1-schnell rules as the critic and prompt master.
    expect(prompts[0]).toContain("TEXT RULE");
    expect(prompts[0]).toContain("FORBID writing the brand name \"Koda Verse\"");
    expect(prompts[0]).toContain("Do NOT criticize the absence of text");
    expect(prompts[0]).toContain("EXACT TECHNIQUE (never change): negative-space");
    expect(prompts[0]).toContain("CRITIC'S REVISED REFERENCE");
    expect(prompts[0]).toContain("CRITIC ISSUES TO FIX");
    expect(prompts[0]).not.toContain("every Brand DNA hex must appear");

    const hexes = hexesIn(result.rebuilt.prompt);
    const allowed = new Set([PRIMARY, SECONDARY, ACCENT].map((hex) => hex.toUpperCase()));
    expect(hexes.length).toBeGreaterThanOrEqual(1);
    expect(new Set(hexes.map((hex) => hex.toUpperCase())).size).toBeLessThanOrEqual(3);
    expect(hexes.every((hex) => allowed.has(hex.toUpperCase()))).toBe(true);
    expect(result.rebuilt.prompt).not.toContain(OFF_PALETTE);
    expect(result.rebuilt.prompt).not.toMatch(/Koda Verse/i);
    expect(result.rebuilt.technique).toBe("negative-space");
    expect(deterministicPromptIssues(result.rebuilt.prompt, dna, "negative-space")).toEqual([]);
  });
});
