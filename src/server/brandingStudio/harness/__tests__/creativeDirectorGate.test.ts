import { describe, expect, it, vi } from "vitest";
import { LOGO_TECHNIQUES, type BrandDNA, type LogoConceptSpec, type LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import type { GeminiClient } from "../../geminiClient";
import { APPROVAL_SCORE, approveLogoLane, approveLogoSet, creativeDirectorCritic } from "../agents/creativeDirectorCritic";
import { deterministicPromptIssues } from "../agents/promptMasterEngineer";

const HEX = "#112233";
const dna = {
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink owns the field." },
  shapes: { motif: "arc", supergraphic: "Repeating arc" },
  strategy: {
    archetype: "Creator", archetypeRationale: "Tools for makers.",
    positioning: "Precision instruments for studio painters.",
    visualMetaphors: ["loaded brush", "flat pigment"], clichesToAvoid: ["splatter"], tone: "Direct",
  },
} as unknown as BrandDNA;

const specs = LOGO_TECHNIQUES.map((technique) => ({
  technique: technique.id,
  label: technique.label,
  conceptName: technique.shortLabel,
  rationale: `${technique.description} Drawn from the studio arc.`,
  construction: technique.constructionBrief,
  silhouette: "One solid silhouette with a single cut.",
  negativeSpace: "One hidden arc.",
  colorPlan: `${HEX} on paper.`,
})) as LogoConceptSpec[];

const details = [
  "Two uppercase stems share a vertical spine and a diagonal bridge fuses the counters before the right arm is erased.",
  "A heavy rounded square hides a precisely cut brush arc inside its negative space at sixty-four pixels.",
  "Four mathematically related circles sit on a golden-ratio lattice with one optical correction on the upper tangent.",
  "Custom letterforms carry a slanted terminal, one fused ligature, a shortened crossbar and a lifted spur.",
  "A filled brush-tip silhouette reduced to one bold wedge and a single notch reads clearly at sixteen pixels.",
  "One repeatable hexagonal module nests inside an implied frame ready to crop, rotate and multiply across packaging.",
  "One module rotates around a fixed axis and freezes at its strongest angle with two quiet offset echoes, no blur and no trails.",
  "Heavy letterforms carry two precise bridge cuts on one diagonal axis, keeping every counter open at sixteen pixels.",
  "A clean contemporary seal uses one geometric container, one interior symbol and a single tonal inversion with no ornament.",
  "A single continuous monoline path follows a sixteen-unit grid with one deliberate intersection and perfectly uniform stroke weight.",
];
const prompts: LogoPrompt[] = LOGO_TECHNIQUES.map((technique, index) => ({
  technique: technique.id,
  prompt: `${technique.label}. ${details[index]} Exact ${HEX} fill on a flat paper field, crisp vector edges, mark at sixty percent scale, no text, no gradient, no watermark.`,
  negativePrompt: "no gradient, no bevel, no glow, no watermark",
  composition: "Centred",
  typography: "Custom",
  model: "test",
}));

function subScores(value: number) {
  return {
    geometryCraft: value, distinctness: value, brandDnaFidelity: value,
    modernRestraint: value, modelRenderability: value,
  };
}

function judgeClient(scoreForCall: (call: number) => number | "throw") {
  let calls = 0;
  const client = {
    json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
      if (call.name !== "creative-director-verdict") throw new Error(`Unexpected ${call.name}`);
      calls += 1;
      const score = scoreForCall(calls);
      if (score === "throw") throw new Error("Gemini unavailable");
      const verdictIds = prompts.map((prompt) => prompt.technique);
      const value = {
        verdicts: verdictIds.map((id) => ({
          id,
          status: score >= APPROVAL_SCORE ? "APPROVED" : "REJECTED",
          subScores: subScores(score),
          issues: score >= APPROVAL_SCORE ? [] : ["Construction is generic; add a shared stem and one exact optical correction."],
          refinedPrompt: score >= APPROVAL_SCORE ? "" : "One solid square with a single shared stem and no micro-unit detail.",
        })),
      };
      return { value: call.parse(value), model: "test-judge", attempts: 1 };
    },
  } as unknown as GeminiClient;
  return client;
}

describe("Creative Director mandatory QA gate", () => {
  it(`approves a weighted score above ${APPROVAL_SCORE} without rebuilding`, async () => {
    const regenerate = vi.fn(async () => ({ prompts, model: "test" }));
    const result = await approveLogoSet(
      { initial: prompts, dna, specs, brandName: "Aurora Instruments", regenerate },
      { client: judgeClient(() => 9.2) },
    );
    expect(result.verdicts.every((verdict) => verdict.approved)).toBe(true);
    expect(result.verdicts[0]?.score).toBe(9.2);
    expect(regenerate).not.toHaveBeenCalled();
  });

  it(`forces one rebuild when the weighted score is below ${APPROVAL_SCORE}`, async () => {
    const regenerate = vi.fn(async () => ({ prompts, model: "test" }));
    const result = await approveLogoSet(
      { initial: prompts, dna, specs, brandName: "Aurora Instruments", regenerate },
      { client: judgeClient((call) => (call === 1 ? 7.4 : 9)) },
    );
    expect(result.verdicts.every((verdict) => verdict.approved)).toBe(true);
    expect(regenerate).toHaveBeenCalledTimes(1);
  });

  it("hard-fails with score 0 when the Gemini judge is unavailable", async () => {
    const result = await creativeDirectorCritic(
      { prompts: [prompts[0]!], dna, specs: [specs[0]!] },
      { client: judgeClient(() => "throw") },
    );
    expect(result.verdicts[0]).toMatchObject({ approved: false, score: 0, issues: expect.arrayContaining([expect.stringContaining("could not be reached")]) });
  });

  it("rejects after two failed passes", async () => {
    await expect(
      approveLogoSet(
        { initial: prompts, dna, specs, brandName: "Aurora Instruments", regenerate: async () => ({ prompts, model: "test" }) },
        { client: judgeClient(() => 7.1) },
      ),
    ).rejects.toThrow(/after 2 refinement passes/);
  });

  it("single lane rebuilds exactly once from the critic's issues and its refinedPrompt", async () => {
    let calls = 0;
    const client = {
      json: async (call: { parse: (raw: unknown) => unknown }) => {
        calls += 1;
        const approved = calls === 2;
        return {
          value: call.parse({ verdicts: [{
            id: "interlocking",
            status: approved ? "APPROVED" : "REJECTED",
            subScores: subScores(approved ? 9 : 7),
            issues: approved ? [] : ["Off-palette hex in the mark."],
            refinedPrompt: approved ? "" : "Use #112233 as the only mark hex on a flat field.",
          }] }),
          model: "test-judge", attempts: 1,
        };
      },
    } as unknown as GeminiClient;
    const rebuild = vi.fn(async (feedback: string[], _iteration: number, reference?: string) => {
      expect(feedback).toContain("Off-palette hex in the mark.");
      expect(reference).toContain("#112233");
      return prompts[0]!;
    });

    const result = await approveLogoLane(
      {
        initial: prompts[0]!, dna, specs: [specs[0]!], brandName: "Aurora Instruments",
        siblings: [], rebuild,
      },
      { client },
    );

    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
    expect(result.verdicts[0]!.approved).toBe(true);
  });

  it("single lane hard-fails with score 0 when the judge is unavailable", async () => {
    const rebuild = vi.fn(async () => prompts[0]!);
    await expect(
      approveLogoLane(
        {
          initial: prompts[0]!, dna, specs: [specs[0]!], brandName: "Aurora Instruments",
          siblings: [], rebuild,
        },
        { client: judgeClient(() => "throw") },
      ),
    ).rejects.toThrow(/after 1 rebuild pass/);
    // A failed judge is never converted into an approval.
    const direct = await creativeDirectorCritic(
      { prompts: [prompts[0]!], dna, specs: [specs[0]!] },
      { client: judgeClient(() => "throw") },
    );
    expect(direct.verdicts[0]).toMatchObject({ approved: false, score: 0, source: "fallback" });
  });

  it("deterministic screen rejects off-palette and surplus hexes but accepts a 2-3 hex mark", () => {
    const base = prompts[0]!.prompt;
    expect(deterministicPromptIssues(base, dna, "interlocking")).toEqual([]);
    const off = deterministicPromptIssues(`${base} One stray #ABCDEF line appears.`, dna, "interlocking");
    expect(off.some((issue) => issue.includes("Off-palette"))).toBe(true);

    const fourColors = {
      ...dna,
      colors: [
        { role: "Primary", hex: HEX, name: "Ink", usage: "Mark" },
        { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Field" },
        { role: "Accent", hex: "#2F7A63", name: "Emerald", usage: "Cut" },
        { role: "Highlight", hex: "#C6A15B", name: "Ochre", usage: "Badge" },
      ],
    } as unknown as BrandDNA;
    const surplus = deterministicPromptIssues(
      `${base} ${fourColors.colors.map((color) => color.hex).join(" ")}`,
      fourColors,
      "interlocking",
    );
    expect(surplus.some((issue) => issue.includes("exceeds 3"))).toBe(true);
  });
});
