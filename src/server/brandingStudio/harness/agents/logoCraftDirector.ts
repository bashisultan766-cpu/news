/**
 * Sub-Agent 3 — Logo Craft Director.
 *
 * Designs six fundamentally distinct agency-grade concepts for every brand.
 * Never six variations of a plain typed name: each technique is a different
 * construction discipline (ligature, negative space, neo-geometric symbol,
 * bespoke wordmark, pictorial icon, modular emblem).
 */

import type { BrandDNA, LogoConceptSpec, LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import { LOGO_TECHNIQUES } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { logoLaneL1 } from "../contextL1";
import { asRecord, str, arrSchema, objSchema, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["logo-geometry", "supergraphics", "modern-2026", "typography-voice"];

const SYSTEM = [
  "You are the Logo Craft Director inside an agency-grade branding harness.",
  "You design six genuinely different marks, not six versions of the same idea.",
  "Each concept must differ in silhouette, technique, construction logic and reading order.",
  "Return one JSON object only. No markdown.",
  "Never propose a default font with a coloured square. Never repeat a concept.",
  "Actively beat the real competitors: reject their dated tropes and own the locked differentiation with bold, award-grade minimalist geometry.",
  "Favour one confident silhouette, precise negative space and category truth over decoration, gradients or tiny detail.",
].join(" ");

const TECHNIQUE_IDS = LOGO_TECHNIQUES.map((technique) => technique.id);

/**
 * Resolve a technique id from an id, label, short label or a case/space variant.
 * Gemini frequently echoes the human label ("Interlocking Monogram / Ligature")
 * rather than the machine id ("interlocking"); normalising here prevents a
 * perfectly good payload from being thrown away as "invalid".
 */
export function resolveTechnique(value: unknown): LogoTechniqueId | null {
  const text = str(value, 120).toLowerCase();
  if (!text) return null;
  const direct = LOGO_TECHNIQUES.find((entry) => entry.id.toLowerCase() === text);
  if (direct) return direct.id;
  const byLabel = LOGO_TECHNIQUES.find((entry) =>
    entry.label.toLowerCase() === text || entry.shortLabel.toLowerCase() === text,
  );
  return byLabel?.id ?? null;
}

export function parseConceptSpecs(raw: unknown): LogoConceptSpec[] {
  const row = asRecord(raw);
  const list = Array.isArray(row?.concepts) ? row.concepts : [];
  const seen = new Set<LogoTechniqueId>();
  const specs: LogoConceptSpec[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    if (!entry) continue;
    const technique = resolveTechnique(entry.technique);
    if (!technique || seen.has(technique)) continue;
    const spec: LogoConceptSpec = {
      technique,
      label: LOGO_TECHNIQUES.find((entry) => entry.id === technique)!.label,
      conceptName: str(entry.conceptName, 100),
      rationale: str(entry.rationale, 500),
      construction: str(entry.construction, 600),
      silhouette: str(entry.silhouette, 300),
      negativeSpace: str(entry.negativeSpace, 300),
      colorPlan: str(entry.colorPlan, 300),
    };
    if (
      spec.conceptName.length < 3 ||
      spec.rationale.length < 30 ||
      spec.construction.length < 30 ||
      spec.silhouette.length < 10
    ) {
      continue;
    }
    seen.add(technique);
    specs.push(spec);
  }
  if (specs.length !== LOGO_TECHNIQUES.length) {
    throw new BrandingError(
      "error",
      `The Logo Craft Director returned ${specs.length} of 6 complete, distinct techniques. Nothing was fabricated.`,
      502,
    );
  }
  return specs;
}

export function buildLogoDirectorPrompt(input: {
  dna: BrandDNA;
  dossier: ResearchDossier;
  instructions: string;
  skills: string;
  differentiation?: string;
  competitorCliches?: string[];
  competitors?: string[];
}): string {
  const palette = input.dna.colors
    .map((color) => `${color.role} ${color.hex} — ${color.usage}`)
    .join("; ");
  return [
    input.skills,
    "Return ONLY JSON:",
    `{"concepts":[{"technique":"<id>","conceptName":"...","rationale":"...","construction":"...","silhouette":"...","negativeSpace":"...","colorPlan":"..."}]}`,
    `Return EXACTLY these six techniques, one each, in this order: ${TECHNIQUE_IDS.join(", ")}.`,
    "For each concept, write the exact geometric construction: which strokes share, what is erased, which counter hides the metaphor, the axis and the optical corrections.",
    "conceptName is a two-to-four word name for the direction (e.g. 'Shared Stem PA').",
    "rationale must connect the concept to the strategy, name, product truth or metaphor.",
    "silhouette must describe the one-colour black outline in concrete terms.",
    "NEGATIVE-SPACE rule: the hidden figure must be carved inside the mass and read at 64px.",
    "WORDMARK rule: at least three authored letterform decisions; never a raw font.",
    "PICTORIAL rule: one bold silhouette that survives a 16px favicon; no interior line clutter.",
    "EMBLEM rule: a repeatable module that can crop, rotate or multiply across packaging and avatars.",
    "No concept may be a letter in a circle, a coloured rectangle with the name typed in it, or a stock icon over a word.",
    `Brand: ${input.dna.strategy.positioning}`,
    `Archetype: ${input.dna.strategy.archetype}. ${input.dna.strategy.archetypeRationale}`,
    `Visual metaphors: ${input.dna.strategy.visualMetaphors.join(" | ")}.`,
    `Clichés to avoid: ${input.dna.strategy.clichesToAvoid.join(" | ")}.`,
    input.competitors?.length ? `Real competitors to beat: ${input.competitors.slice(0, 5).join(" | ")}.` : "",
    input.competitorCliches?.length ? `Their dated clichés — REJECT these: ${input.competitorCliches.slice(0, 6).join(" | ")}.` : "",
    input.differentiation ? `Own this differentiation in every mark: ${input.differentiation}.` : "",
    `Symbol story: ${input.dossier.symbolStory}`,
    `Exact palette: ${palette}.`,
    `Type system: ${input.dna.typography.display} / ${input.dna.typography.heading} / ${input.dna.typography.body}. ${input.dna.typography.letteringCharacter}`,
    `Supergraphic: ${input.dna.shapes.supergraphic} ${input.dna.shapes.grid}`,
    input.instructions
      ? `USER TRAINING RULES (persistent for this chat, obey them): ${input.instructions}`
      : "No extra training rules.",
  ].join("\n");
}

export async function logoCraftDirector(
  input: {
    dna: BrandDNA;
    dossier: ResearchDossier;
    instructions?: string;
    differentiation?: string;
    competitorCliches?: string[];
    competitors?: string[];
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ concepts: LogoConceptSpec[]; model: string }> {
  const client = deps.client ?? new GeminiClient();
  const skills = await loadSkills(SKILLS);
  const result = await client.json<unknown>({
    name: "logo-craft",
    system: SYSTEM,
    schema: CONCEPT_SCHEMA,
    prompt: buildLogoDirectorPrompt({
      dna: input.dna,
      dossier: input.dossier,
      instructions: input.instructions ?? "",
      skills,
      ...(input.differentiation ? { differentiation: input.differentiation } : {}),
      ...(input.competitorCliches ? { competitorCliches: input.competitorCliches } : {}),
      ...(input.competitors ? { competitors: input.competitors } : {}),
    }),
    temperature: 0.75,
    parse: (raw) => {
      try {
        return { concepts: parseConceptSpecs(raw) };
      } catch {
        return null;
      }
    },
  });
  const concepts = (result.value as { concepts: LogoConceptSpec[] }).concepts;
  return { concepts, model: result.model };
}

/* ── Isolated per-logo concept lane (frontier engine) ──────────────────── */

export const CONCEPT_SCHEMA = objSchema("One logo concept geometry specification", {
  concepts: arrSchema("Exactly one complete concept", objSchema("Concept", {
    technique: strSchema("The requested technique id"),
    conceptName: strSchema("Two-to-four word direction name"),
    rationale: strSchema("Connection to strategy, name, product truth or metaphor"),
    construction: strSchema("Exact geometric construction: shared strokes, erasures, cuts, axis, optical corrections"),
    silhouette: strSchema("One-colour black silhouette in concrete terms"),
    negativeSpace: strSchema("One hidden idea carved inside the mass"),
    colorPlan: strSchema("Exact hex placement on a flat field"),
  })),
});

/** Flat, single-object schema: fewer nested levels for the flash-lite model to
 * satisfy. Mirrors the TypeScript parser field-for-field, 1:1. */
export const LANE_CONCEPT_SCHEMA = objSchema("One isolated logo concept", {
  technique: strSchema(`Exact technique id: the literal string the lane asked for`),
  conceptName: strSchema("Two-to-four word direction name"),
  rationale: strSchema("Connection to strategy, name, product truth or metaphor"),
  construction: strSchema("Exact geometric construction: shared strokes, erasures, cuts, axis, optical corrections"),
  silhouette: strSchema("One-colour black silhouette in concrete terms"),
  negativeSpace: strSchema("One hidden idea carved inside the mass"),
  colorPlan: strSchema("Exact hex placement on a flat field"),
});

function conceptEntries(raw: unknown): Record<string, unknown>[] {
  const row = asRecord(raw);
  if (!row) return [];
  // New flat lane output.
  if (typeof row.conceptName === "string" || typeof row.technique === "string") return [row];
  // Backwards-compatible wrapped output (used by existing test doubles).
  const list = Array.isArray(row.concepts) ? row.concepts : [];
  return list.flatMap((item) => {
    const entry = asRecord(item);
    return entry ? [entry] : [];
  });
}

/** Exact, human-readable reason a candidate failed validation. */
export function diagnoseConceptSpec(raw: unknown, technique: LogoTechniqueId): string {
  const entries = conceptEntries(raw);
  if (!entries.length) return "No concept object was returned (expected a single flat JSON object).";
  const problems: string[] = [];
  for (const entry of entries) {
    const resolved = resolveTechnique(entry.technique);
    if (resolved && resolved !== technique) {
      problems.push(`technique was "${str(entry.technique, 80)}" but must be exactly "${technique}"`);
    }
    if (str(entry.conceptName, 100).length < 3) problems.push("conceptName is missing or too short");
    if (str(entry.rationale, 500).length < 30) problems.push("rationale must be at least 30 characters");
    if (str(entry.construction, 600).length < 30) problems.push("construction must be at least 30 characters");
    if (str(entry.silhouette, 300).length < 10) problems.push("silhouette must be at least 10 characters");
    if (problems.length === 0) return "";
  }
  return problems.join("; ");
}

/** Parse one isolated concept; throws rather than inventing a missing spec. */
export function parseConceptSpec(raw: unknown, technique: LogoTechniqueId): LogoConceptSpec {
  const entries = conceptEntries(raw);
  for (const entry of entries) {
    const resolved = resolveTechnique(entry.technique);
    // A label variant of the requested lane is valid. A different technique is
    // a real mismatch. An absent/unknown id is accepted ONLY when the model
    // returned exactly one concept — the lane asked for one specific technique.
    if (resolved && resolved !== technique) continue;
    if (!resolved && entries.length !== 1) continue;
    const meta = LOGO_TECHNIQUES.find((candidate) => candidate.id === technique)!;
    const spec: LogoConceptSpec = {
      technique,
      label: meta.label,
      conceptName: str(entry.conceptName, 100),
      rationale: str(entry.rationale, 500),
      construction: str(entry.construction, 600),
      silhouette: str(entry.silhouette, 300),
      negativeSpace: str(entry.negativeSpace, 300),
      colorPlan: str(entry.colorPlan, 300),
    };
    if (
      spec.conceptName.length >= 3 && spec.rationale.length >= 30 &&
      spec.construction.length >= 30 && spec.silhouette.length >= 10
    ) return spec;
  }
  throw new BrandingError(
    "error",
    `The isolated Logo Craft lane did not return a usable ${technique} concept. Nothing was fabricated.`,
    502,
  );
}

function buildLanePrompt(input: {
  l1: string;
  technique: LogoTechniqueId;
}): string {
  return [
    input.l1,
    `Return ONLY one flat JSON object with exactly these keys: technique, conceptName, rationale, construction, silhouette, negativeSpace, colorPlan.`,
    `Set "technique" to the literal string "${input.technique}" (the id above) — not the human label.`,
    "Do not wrap the object in an array or a wrapper key. Do not use markdown. Do not design any other technique.",
    "Write dense, concrete, physical construction detail with grid math, shared strokes, erasures and optical corrections.",
  ].join("\n");
}

/** Engine A — one fresh geometry investigation for one technique. */
export async function logoCraftLane(
  input: {
    dna: BrandDNA;
    dossier: ResearchDossier;
    technique: LogoTechniqueId;
    brandName: string;
    industry?: string;
    products?: string;
    market?: string;
    instructions?: string;
    feedback?: string[];
    revisionNote?: string;
    lessons?: string;
    differentiation?: string;
    competitorCliches?: string[];
    competitors?: string[];
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ concept: LogoConceptSpec; model: string }> {
  const client = deps.client ?? new GeminiClient();
  // L1 hygiene: a compact, lane-specific slice instead of four full skill files.
  const l1 = logoLaneL1(input);
  const result = await client.json<unknown>({
    name: "logo-craft-lane",
    system: SYSTEM,
    schema: LANE_CONCEPT_SCHEMA,
    maxOutputTokens: 4096,
    prompt: buildLanePrompt({ l1, technique: input.technique }),
    temperature: 0.8,
    parse: (raw) => {
      try {
        return { concept: parseConceptSpec(raw, input.technique) };
      } catch {
        return null;
      }
    },
    diagnose: (raw) => diagnoseConceptSpec(raw, input.technique),
  });
  return { concept: (result.value as { concept: LogoConceptSpec }).concept, model: result.model };
}
