import { describe, expect, it, vi } from "vitest";
import type { BrandDNA, LogoConceptSpec, LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import type { GenerateArgs } from "../../gemini";
import { GeminiClient } from "../../geminiClient";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { creativeDirectorCritic } from "../agents/creativeDirectorCritic";
import { promptMasterEngineer } from "../agents/promptMasterEngineer";

const HEX = "#0B1F3A";

const dna = {
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark field" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink owns the field." },
  shapes: { motif: "wing", geometry: "Circles", supergraphic: "Repeating wing notch" },
  typography: {
    display: "Space Grotesk", heading: "Manrope", body: "Inter",
    letteringCharacter: "One cut terminal.",
  },
  strategy: { positioning: "Precision courier identity for exact deliveries." },
} as unknown as BrandDNA;

const concept: LogoConceptSpec = {
  technique: "negative-space",
  label: "Clever Negative-Space Mark",
  conceptName: "Hidden Wing",
  rationale: "A solid courier square hides one wing inside its counter.",
  construction: "Carve exactly one wing figure inside a heavy rounded square.",
  silhouette: "One solid rounded square with a single erased counter.",
  negativeSpace: "A hidden wing inside the counter.",
  colorPlan: `${HEX} on paper.`,
};

const validPrompt = `A solid rounded square hides a single wing cut inside its counter with one precise erasure, exact ${HEX} fill on a flat paper field, crisp vector edges, one confident silhouette that stays legible at sixty percent frame scale, mark centred with balanced optical weight, no text, no gradient, no watermark, no bevel.`;

const promptItem = {
  technique: "Negative Space",
  prompt: validPrompt,
  negativePrompt: "no gradient, no bevel, no glow",
  composition: "Centred",
  typography: "No type",
};

const dossier = { symbolStory: "A wing cut from a courier square." } as unknown as ResearchDossier;

describe("technique label normalization", () => {
  it("normalizes a human technique label in promptMasterEngineer", async () => {
    const client = {
      json: async (call: { parse: (raw: unknown) => unknown }) => ({
        value: call.parse({ prompts: [promptItem] }),
        model: "test",
        attempts: 1,
      }),
    } as unknown as GeminiClient;

    const result = await promptMasterEngineer(
      { dna, dossier, concepts: [concept], brandName: "Aurora Courier" },
      { client },
    );

    expect(result.prompts).toHaveLength(1);
    expect(result.prompts[0]!.technique).toBe("negative-space");
  });

  it("normalizes a human technique label in the Creative Director verdict lookup", async () => {
    const prompt: LogoPrompt = {
      technique: "negative-space",
      prompt: validPrompt,
      negativePrompt: "no gradient",
      composition: "Centred",
      typography: "No type",
      model: "test",
    };
    const client = {
      json: async (call: { parse: (raw: unknown) => unknown }) => ({
        value: call.parse({
          verdicts: [{
            id: "Negative Space",
            status: "APPROVED",
            subScores: {
              geometryCraft: 9.2, distinctness: 9.2, brandDnaFidelity: 9.2,
              modernRestraint: 9.2, modelRenderability: 9.2,
            },
            issues: [],
            refinedPrompt: "",
          }],
        }),
        model: "test",
        attempts: 1,
      }),
    } as unknown as GeminiClient;

    const result = await creativeDirectorCritic(
      { prompts: [prompt], dna, specs: [concept], requireDistinctness: false },
      { client },
    );

    expect(result.verdicts[0]).toMatchObject({ technique: "negative-space", approved: true });
  });

  it("runs the guided attempt-2 repair when the first prompt payload is invalid", async () => {
    const generate = vi.fn(async (args: GenerateArgs) => ({
      text: String(args.contents).includes("REPAIR PASS")
        ? JSON.stringify({ prompts: [promptItem] })
        : JSON.stringify({ prompts: [] }),
    }));
    const client = new GeminiClient({ generate });
    const result = await promptMasterEngineer(
      { dna, dossier, concepts: [concept], brandName: "Aurora Courier" },
      { client },
    );

    expect(generate).toHaveBeenCalledTimes(2);
    expect(String(generate.mock.calls[1]![0].contents)).toContain("REPAIR PASS");
    expect(result.prompts[0]!.technique).toBe("negative-space");
  });
});
