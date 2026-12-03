/**
 * Engine C — Adversarial Flaw-Finder & Rebuilder.
 *
 * One isolated lane at a time. It hunts concrete weaknesses in a single
 * engineered prompt, then rebuilds a stronger prompt from scratch. It never
 * appends "make it better" and never leaves a rejected prompt untouched.
 */

import type { BrandDNA, LogoConceptSpec, LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { promptRefinerL1 } from "../contextL1";
import { allowText, cleanPrompt, enforceLogoPalette, logoPaletteHexes } from "./promptMasterEngineer";
import { asRecord, arrSchema, objSchema, str, strSchema } from "./agentUtils";

const SYSTEM = [
  "You are an adversarial prompt engineer inside an agency-grade branding harness.",
  "You do not defend the prompt in front of you. You try to destroy it.",
  "List only concrete, structural, model-observable flaws — never vague praise.",
  "Then write a brand-new prompt that fixes every flaw from scratch.",
  "Return one JSON object only.",
].join(" ");

const REFINEMENT_SCHEMA = objSchema("Adversarial flaw list and rebuilt prompt", {
  flaws: arrSchema("Every concrete flaw found; at least one", strSchema("A specific structural or renderability flaw")),
  rebuilt: objSchema("Complete rebuilt prompt", {
    prompt: strSchema("55-95 word dense physical-construction prompt"),
    negativePrompt: strSchema("Specific anti-artifact negatives"),
    composition: strSchema("Framing and spatial hierarchy"),
    typography: strSchema("Letterform decisions"),
  }),
});

export type Refinement = {
  flaws: string[];
  rebuilt: LogoPrompt;
  model: string;
};

function buildRefinementPrompt(input: {
  prompt: LogoPrompt;
  concept: LogoConceptSpec;
  dna: BrandDNA;
  brandName: string;
  siblings: string[];
  criticFeedback: string[];
  criticReference?: string;
  lessons: string;
}): string {
  const iconOnly = !allowText(input.concept.technique);
  const palette = logoPaletteHexes(input.dna).join(", ");
  const techniqueRule = `EXACT TECHNIQUE (never change): ${input.concept.technique} — ${input.concept.label}. The rebuilt prompt must stay this exact technique and must not drift to another construction discipline.`;
  const textRule = iconOnly
    ? `TEXT RULE: ${input.concept.technique} is ICON-ONLY. FORBID writing the brand name "${input.brandName}", any wordmark, lettering or typed name. Do NOT criticize the absence of text — the absence is correct and must never be "fixed" by adding copy.`
    : `TEXT RULE: ${input.concept.technique} may draw the exact brand letters as part of the mark; never add a separate text lockup or unrelated copy.`;
  const colorRule = `LOGO PALETTE — use ONLY 2-3 of these locked Brand DNA hexes (flat background, primary mark, optional accent), each with one visible job. Never dump the full palette, never use off-palette or generic #1A1A1A / #F9F9F9: ${palette}.`;
  return [
    "The Creative Director REJECTED this prompt. Fix EXACTLY the issues below — do not invent a different critique.",
    "1. Strategy buzzwords FLUX ignores (ownable, premium ecosystem, synergy).",
    "2. Amateur 'brand name typed in a coloured box' drift.",
    "3. Cluttered detail, interior line work, gradients, bevels, glow, watermark.",
    "4. Unrenderable typography: exact font names, long names, garbled letters.",
    "5. Vague colour placement — every chosen hex must have one visible job.",
    "6. Overlap with a sibling lane's silhouette, metaphor or construction.",
    "7. Missing optical balance, scale contract or flat-vector finish.",
    "Judge a simple bold silhouette. Do NOT add or demand micro-unit math (e.g. '1x1 unit placement') that FLUX.1-schnell cannot render.",
    techniqueRule,
    textRule,
    colorRule,
    `CONSTRUCTION: ${input.concept.construction}.`,
    `BRAND: ${input.brandName}. ${input.dna.strategy.positioning}.`,
    `SUPERGRAPHIC: ${input.dna.shapes.supergraphic}.`,
    `SIBLING LANES (must not visually collide): ${input.siblings.join(" | ") || "none"}.`,
    input.criticFeedback.length ? `CRITIC ISSUES TO FIX: ${input.criticFeedback.join(" | ")}` : "",
    input.criticReference
      ? `CRITIC'S REVISED REFERENCE (authoritative direction for the fix, not literal output): ${input.criticReference.slice(0, 1800)}`
      : "",
    input.lessons,
    `CURRENT PROMPT: ${input.prompt.prompt}`,
    "NEGATIVES: " + input.prompt.negativePrompt,
    "Return ONLY JSON: {\"flaws\":[\"...\"],\"rebuilt\":{\"prompt\":\"...\",\"negativePrompt\":\"...\",\"composition\":\"...\",\"typography\":\"...\"}}",
    iconOnly
      ? "The rebuilt prompt must be from scratch, 55-95 words, one dense paragraph, 2-3 exact hexes, flat vector, one bold silhouette, mark at ~60% of frame. It must contain NO brand name or typed text; describing the absence of text is correct."
      : "The rebuilt prompt must be from scratch, 55-95 words, one dense paragraph, 2-3 exact hexes, flat vector, one bold silhouette, mark at ~60% of frame.",
  ].filter(Boolean).join("\n");
}

export async function promptRefiner(
  input: {
    prompt: LogoPrompt;
    concept: LogoConceptSpec;
    dna: BrandDNA;
    brandName: string;
    siblings?: string[];
    criticFeedback?: string[];
    /** The critic's own refinedPrompt from pass 0 — authoritative fix direction. */
    criticReference?: string;
    lessons?: string;
    instructions?: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<Refinement> {
  const client = deps.client ?? new GeminiClient();
  const lessons = [input.lessons, input.instructions ? `USER TRAINING RULES: ${input.instructions}` : ""]
    .filter(Boolean).join("\n");
  // Single-lane by definition — the compact L1 slice replaces four full skills.
  const skills = promptRefinerL1(lessons);
  const result = await client.json<unknown>({
    name: "adversarial-prompt-refinement",
    system: SYSTEM,
    schema: REFINEMENT_SCHEMA,
    prompt: buildRefinementPrompt({
      prompt: input.prompt,
      concept: input.concept,
      dna: input.dna,
      brandName: input.brandName,
      siblings: input.siblings ?? [],
      criticFeedback: input.criticFeedback ?? [],
      criticReference: input.criticReference,
      lessons: skills,
    }),
    temperature: 0.35,
    parse: (raw) => {
      const row = asRecord(raw);
      const flaws = Array.isArray(row?.flaws)
        ? row.flaws.map((item) => str(item, 300)).filter(Boolean).slice(0, 10)
        : [];
      const rebuiltRow = asRecord(row?.rebuilt);
      const prompt = str(rebuiltRow?.prompt, 1800);
      if (flaws.length === 0 || prompt.length < 80) return null;
      const cleaned = cleanPrompt(enforceLogoPalette(prompt, input.dna), input.dna, input.concept, input.brandName);
      return {
        flaws,
        rebuilt: {
          technique: input.concept.technique,
          prompt: cleaned,
          negativePrompt: str(rebuiltRow?.negativePrompt, 800) || input.prompt.negativePrompt,
          composition: str(rebuiltRow?.composition, 400),
          typography: str(rebuiltRow?.typography, 400),
          model: "adversarial-refiner",
        },
      };
    },
  });

  const value = result.value as Refinement;
  if (!value.flaws.length) {
    throw new BrandingError("error", "The flaw-finder returned no flaws. Nothing was rebuilt.", 502);
  }
  // Final deterministic guard: 2-3 locked hexes, flat-vector finish and the
  // icon-only no-text rule hold before the single critic re-evaluation.
  value.rebuilt.technique = input.concept.technique;
  value.rebuilt.prompt = cleanPrompt(enforceLogoPalette(value.rebuilt.prompt, input.dna), input.dna, input.concept, input.brandName);
  return { ...value, model: result.model };
}
