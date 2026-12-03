import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandDNA, ChatBrand, ChatLogo } from "@/lib/brandingStudio/studioTypes";
import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { GeminiClient } from "../../geminiClient";
import { resetLearningStore } from "../learningStore";
import { harnessOrchestrator } from "../orchestrator";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const HEX = "#112233";
let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "harness-custom-"));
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

const dna = {
  id: "dna_test",
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  shapes: { motif: "arc", supergraphic: "Repeating arc", grid: "8pt" },
  strategy: {
    archetype: "Creator", archetypeRationale: "Tools for makers.",
    positioning: "Precision instruments for studio painters who value quiet confidence.",
    visualMetaphors: ["loaded brush"], clichesToAvoid: ["splatter"], tone: "Direct",
  },
  typography: { display: "Syne", heading: "Manrope", body: "Inter" },
} as unknown as BrandDNA;

const concept = {
  technique: "interlocking",
  label: "Interlocking Monogram / Ligature",
  conceptName: "Shared Stem PA",
  rationale: "The initials fuse into one geometry derived from the arc supergraphic.",
  construction: "Fuse P and A on a shared vertical stem, erase the right counter and bridge the remaining arm.",
  silhouette: "One solid continuous mass with a single erased counter.",
  negativeSpace: "The erased counter reveals a small brush arc.",
  colorPlan: `${HEX} on warm paper.`,
} as const;

function makeLogo(): ChatLogo {
  return {
    id: "logo_test", technique: "interlocking", label: concept.label, conceptName: concept.conceptName,
    rationale: concept.rationale, concept: concept as never,
    prompt: "Original plain shared stem with no optical correction.", negativePrompt: "no gradient",
    critique: { technique: "interlocking", approved: true, score: 9, issues: [], model: "test", source: "gemini" },
    asset: { id: "asset_old", url: "/api/branding/assets/asset_old", mime: "image/png", bytes: 10, createdAt: new Date().toISOString() },
    status: "ok", versions: [], createdAt: new Date().toISOString(),
  };
}

function makeBrand(logo: ChatLogo): ChatBrand {
  return {
    id: "brand_test",
    profile: { name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Luxury", colors: HEX, description: "Archival paints." },
    dna, kit: {} as ChatBrand["kit"], dossier: {} as ChatBrand["dossier"],
    logos: [logo], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  } as ChatBrand;
}

const rebuiltPrompt = `Matte emerald interlocking monogram for Raw Painter: erase parts of both alphabets and merge P and A inside each other with a shared stem, then make every corner sharper. Flat vector with exact ${HEX} on a warm paper field, sixty percent of frame, no text, no gradient, no watermark, no bevel, crisp optical balance.`;

describe("frontier customisation pipeline", () => {
  it("runs fresh craft → prompt → adversarial rebuild and saves the winning pattern", async () => {
    const logo = makeLogo();
    const brand = makeBrand(logo);
    const calls: { name: string; prompt: string }[] = [];
    let verdictCalls = 0;
    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        calls.push({ name: call.name, prompt: call.prompt });
        if (call.name === "logo-craft-lane") {
          return { value: call.parse({ concepts: [{ ...concept, conceptName: "Erased Sharp PA", construction: `${concept.construction} Erase parts of R and P and interlock them into one sharp monogram.` }] }), model: "test", attempts: 1 };
        }
        if (call.name === "logo-prompts") {
          return { value: call.parse({ prompts: [{ technique: "interlocking", prompt: rebuiltPrompt, negativePrompt: "no gradient", composition: "Centred", typography: "Custom" }] }), model: "test", attempts: 1 };
        }
        if (call.name === "adversarial-prompt-refinement") {
          return { value: call.parse({ flaws: ["The monogram still reads as two letters side by side."], rebuilt: { prompt: rebuiltPrompt, negativePrompt: "no gradient", composition: "Centred", typography: "Custom" } }), model: "test", attempts: 1 };
        }
        if (call.name === "creative-director-verdict") {
          verdictCalls += 1;
          const score = verdictCalls === 1 ? 7.2 : 9.3;
          const sub = { geometryCraft: score, distinctness: score, brandDnaFidelity: score, modernRestraint: score, modelRenderability: score };
          return { value: call.parse({ verdicts: [{ id: "interlocking", status: score >= 8.5 ? "APPROVED" : "REJECTED", subScores: sub, issues: score >= 8.5 ? [] : ["The letters do not actually interlock."], refinedPrompt: "" }] }), model: "test", attempts: 1 };
        }
        throw new Error(`Unexpected harness call: ${call.name}`);
      },
    } as unknown as GeminiClient;

    const save = vi.fn(async (): Promise<GeneratedAsset> => ({
      id: "asset_new", url: "/api/branding/assets/asset_new", mime: "image/png",
      bytes: PNG.length, createdAt: new Date().toISOString(), kind: "logo",
    }));
    const render = vi.fn(async () => ({
      bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test-render",
    }));

    const next = await harnessOrchestrator.customizeLogo(
      brand, logo,
      "Erase parts of R and P and interlock them into one sharp geometric monogram.",
      { client, save, render: render as never },
    );

    const craft = calls.find((call) => call.name === "logo-craft-lane");
    expect(craft?.prompt).toContain(brand.profile.name);
    expect(craft?.prompt).toContain(brand.dna.strategy.positioning);
    expect(craft?.prompt).toContain("Erase parts of R and P");
    expect(calls.some((call) => call.name === "adversarial-prompt-refinement")).toBe(true);
    expect(verdictCalls).toBe(2);
    expect(next.prompt).toContain("merge P and A inside each other");
    expect(next.versions).toHaveLength(1);
    const raw = await readFile(path.join(dir, "skill-evolution.json"), "utf8");
    const learned = JSON.parse(raw) as { rejections: unknown[]; wins: unknown[] };
    expect(learned.rejections.length).toBeGreaterThan(0);
    expect(learned.wins.length).toBeGreaterThan(0);
    expect(raw).not.toContain("API_TOKEN");
  });
});
