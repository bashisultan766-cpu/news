/**
 * Sub-Agent 4 — Prompt Master Engineer.
 *
 * Translates art direction into ultra-high-craft FLUX prompts for Cloudflare
 * Workers AI. Enforces vector flatness, exact composition, stroke weight,
 * negative-space clarity, hex fidelity and anti-amateur constraints.
 */

import type { BrandDNA, LogoConceptSpec, LogoPrompt, LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import { LOGO_TECHNIQUES } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { revisionColorTerms, stripOldColors } from "@/lib/brandingStudio/revisionColors";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { promptMasterL1 } from "../contextL1";
import { loadSkills, type SkillId } from "../skillRegistry";
import { resolveTechnique } from "./logoCraftDirector";
import { normalisePrompt, asRecord, similarity, str, wordCount, objSchema, arrSchema, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["cloudflare-prompting", "logo-geometry", "modern-2026", "brand-color"];

const SYSTEM = [
  "You are the Prompt Master Engineer inside an agency-grade branding harness.",
  "You write prompts for Cloudflare Workers AI FLUX.1 that render like real agency marks.",
  "You never rely on the model to invent typography or clean text.",
  "You describe physical geometry, exact hex colours, composition and photography lighting when relevant.",
  "Return one JSON object only. No markdown.",
].join(" ");

const BANNED_POSITIVE = [
  "3d bevel", "bevel", "extrusion", "neon glow", "neon", "glow", "gradient", "photorealistic scene",
  "lens flare", "chrome", "watermark", "gibberish", "lorem ipsum", "mockup inside",
];

const PROMPT_ITEM_SCHEMA = objSchema("One model-calibrated image prompt", {
  technique: strSchema("Technique id"),
  prompt: strSchema("55-95 word dense physical-construction prompt"),
  negativePrompt: strSchema("Specific anti-artifact negatives"),
  composition: strSchema("Framing and spatial hierarchy"),
  typography: strSchema("Letterform decisions"),
});
const PROMPT_SCHEMA = objSchema("Engineered prompts", { prompts: arrSchema("One per requested technique", PROMPT_ITEM_SCHEMA) });
const REVISION_SCHEMA = objSchema("Rebuilt customisation prompt", {
  prompt: strSchema("Brand-new 55-95 word FLUX prompt"),
  negativePrompt: strSchema("Anti-artifact negatives"),
  composition: strSchema("Framing"),
  typography: strSchema("Letterform decisions"),
});

function techniqueLabel(id: LogoTechniqueId): string {
  return LOGO_TECHNIQUES.find((entry) => entry.id === id)?.label ?? id;
}

export function allowText(id: LogoTechniqueId): boolean {
  return id === "bespoke-wordmark" || id === "modular-emblem";
}

/**
 * A logo mark uses at most three locked hexes: one solid background, one
 * primary mark and one optional accent. The full Brand DNA palette is a system
 * for collateral — dumping all of it into a minimalist FLUX mark causes the
 * critic to reject the 60/30/10 rule and invisible colour roles.
 */
export function logoPaletteHexes(dna: BrandDNA): string[] {
  const colors = dna.colors ?? [];
  const primary = colors[0]?.hex;
  const background = colors.find((color) =>
    /background|paper|ground|white/i.test(`${color.role} ${color.name ?? ""} ${color.usage ?? ""}`),
  )?.hex ?? colors[1]?.hex;
  const accent = colors.find((color) =>
    /accent|highlight/i.test(`${color.role} ${color.name ?? ""} ${color.usage ?? ""}`),
  )?.hex ?? colors[2]?.hex;
  return [...new Set([primary, background, accent].filter((hex): hex is string => Boolean(hex)))].slice(0, 3);
}

function paletteLine(dna: BrandDNA): string {
  return logoPaletteHexes(dna).join(", ");
}

function hexesIn(prompt: string): string[] {
  return prompt.match(/#[0-9a-f]{6}\b/gi) ?? [];
}

function isDnaHex(hex: string, dna: BrandDNA): boolean {
  const upper = hex.toUpperCase();
  return (dna.colors ?? []).some((color) => color.hex.toUpperCase() === upper);
}

function hasAnyHex(prompt: string, dna: BrandDNA): boolean {
  return hexesIn(prompt).some((hex) => isDnaHex(hex, dna));
}

/** Replace every off-palette or surplus hex with the locked primary hex. */
export function enforceLogoPalette(prompt: string, dna: BrandDNA): string {
  const primary = dna.colors?.[0]?.hex;
  if (!primary) return prompt;
  const allowed = new Set(logoPaletteHexes(dna).map((hex) => hex.toUpperCase()));
  return prompt.replace(/#[0-9a-f]{6}\b/gi, (hex) =>
    allowed.has(hex.toUpperCase()) ? hex : primary,
  );
}

export function cleanPrompt(prompt: string, dna: BrandDNA, concept: LogoConceptSpec, brandName: string): string {
  let next = enforceLogoPalette(normalisePrompt(prompt), dna);
  if (!hasAnyHex(next, dna)) {
    const [primary, background] = logoPaletteHexes(dna);
    next = `${next} Exact logo colours: ${[primary, background].filter(Boolean).join(" mark on ")}${background ? " field" : ""}.`;
  }
  if (!/flat|vector|solid/i.test(next)) {
    next = `${next} Crisp flat vector edges, solid filled geometry.`;
  }
  if (!allowText(concept.technique)) {
    const escaped = brandName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    next = next.replace(new RegExp(`\\b${escaped}\\b`, "gi"), "").replace(/\s+/g, " ").trim();
    if (!/no extra text|no text/i.test(next)) next = `${next} No text, no letters beyond the mark itself, no watermark.`;
  }
  return normalisePrompt(next);
}

export function parseLogoPrompts(
  raw: unknown,
  dna: BrandDNA,
  concepts: LogoConceptSpec[],
  brandName: string,
  model: string,
): LogoPrompt[] {
  const row = asRecord(raw);
  const list = Array.isArray(row?.prompts) ? row.prompts : [];
  const byTechnique = new Map<LogoTechniqueId, LogoPrompt>();
  for (const item of list) {
    const entry = asRecord(item);
    if (!entry) continue;
    const technique = resolveTechnique(entry.technique);
    if (!technique) continue;
    const concept = concepts.find((candidate) => candidate.technique === technique);
    if (!concept) continue;
    const prompt = cleanPrompt(str(entry.prompt, 1800), dna, concept, brandName);
    if (wordCount(prompt) < 40) continue;
    const negative = str(entry.negativePrompt, 800) ||
      "no extra text, no garbled letters, no watermark, no gradient, no 3D bevel, no glow, no photorealistic scene, no mockup clutter";
    byTechnique.set(technique, {
      technique,
      prompt,
      negativePrompt: negative,
      composition: str(entry.composition, 400),
      typography: str(entry.typography, 400),
      model,
    });
  }
  if (byTechnique.size !== concepts.length) {
    throw new BrandingError(
      "error",
      `The Prompt Master returned ${byTechnique.size} of ${concepts.length} logo prompts. Nothing was sent to the image engine.`,
      502,
    );
  }
  return concepts.map((concept) => byTechnique.get(concept.technique)!);
}

/**
 * Exact, actionable diagnostic for a rejected logo-prompt payload. GeminiClient
 * feeds this back on attempt 2 so the repair pass fixes the real failure
 * (missing technique, short prompt) instead of repeating the first mistake.
 */
export function diagnoseLogoPrompts(raw: unknown, concepts: LogoConceptSpec[]): string {
  const row = asRecord(raw);
  const list = Array.isArray(row?.prompts) ? row.prompts : [];
  if (list.length === 0) return "The response contained no prompts array, or the prompts array was empty.";
  const issues: string[] = [];
  const seen = new Set<LogoTechniqueId>();
  for (const item of list) {
    const entry = asRecord(item);
    if (!entry) {
      issues.push("A prompt entry was not a JSON object.");
      continue;
    }
    const technique = resolveTechnique(entry.technique);
    if (!technique) {
      issues.push(`Unknown technique id "${str(entry.technique, 40)}"; use the exact machine id from the CONCEPTS list.`);
      continue;
    }
    seen.add(technique);
    const prompt = str(entry.prompt, 1800);
    const words = wordCount(prompt);
    if (words < 40) issues.push(`${technique}: the prompt has ${words} words; it needs at least 40.`);
  }
  const missing = concepts.filter((concept) => !seen.has(concept.technique));
  if (missing.length) {
    issues.push(`Missing a prompt for: ${missing.map((concept) => `${concept.technique} (${concept.label})`).join(", ")}.`);
  }
  return issues.slice(0, 6).join(" ") || "One or more prompts did not satisfy the required construction and length rules.";
}

export function buildPromptMasterPrompt(input: {
  dna: BrandDNA;
  dossier: ResearchDossier;
  concepts: LogoConceptSpec[];
  brandName: string;
  instructions: string;
  skills: string;
}): string {
  return [
    input.skills,
    "Return ONLY JSON:",
    `{"prompts":[{"technique":"<id>","prompt":"...","negativePrompt":"...","composition":"...","typography":"..."}]}`,
    "Return exactly one prompt for every technique listed below, in the same order.",
    "Each prompt: 55-95 words, ONE dense paragraph, concrete physical form. No strategy language.",
    "Each prompt must include: technique name, a simple bold silhouette, only 2-3 exact Brand DNA hexes (background, mark, optional accent) each with one visible job, a flat solid background, framing (mark fills ~60% of frame), and crisp vector edges.",
    `WORDMARK / MODULAR EMBLEM: spell the exact brand name in double quotes ONCE — bold clean custom typography reading "${input.brandName}" — with wide clean letter-spacing. Zero taglines, zero subtext, zero decorative clutter so the letters cannot garble. Never invent a different name.`,
    "ICON-ONLY (interlocking, negative-space, neo-geometric, pictorial): ultra-clean single-silhouette geometric mark on a pure flat solid Brand DNA background, mark filling 55-65% of the frame, razor-sharp flat edges, zero mockups, zero 3D, zero shadow, zero text. Never write the brand name or any letters there.",
    "NEVER use: gradient, 3D bevel, extrusion, neon, glow, chrome, lens flare, photorealistic scene, watermark, gibberish, lorem ipsum, mockup.",
    "Do not repeat a prompt. Each must read like a different designer built a different object.",
    `LOGO PALETTE — use ONLY these 2-3 exact hexes (flat background, primary mark, optional accent); never add the rest of the Brand DNA palette: ${paletteLine(input.dna)}. Signature rule: ${input.dna.colorUsage.rule}`,
    `SHAPES: ${input.dna.shapes.motif}; ${input.dna.shapes.geometry}; ${input.dna.shapes.supergraphic}`,
    `TYPE: display ${input.dna.typography.display}, heading ${input.dna.typography.heading}, body ${input.dna.typography.body}. ${input.dna.typography.letteringCharacter}`,
    `SYMBOL STORY: ${input.dossier.symbolStory}`,
    "CONCEPTS:",
    ...input.concepts.map(
      (concept) =>
        `- ${concept.technique} (${techniqueLabel(concept.technique)}): "${concept.conceptName}" — ${concept.rationale} Construction: ${concept.construction} Silhouette: ${concept.silhouette} Negative space: ${concept.negativeSpace} Colour: ${concept.colorPlan}`,
    ),
    input.instructions
      ? `USER TRAINING RULES (persistent for this chat, obey them): ${input.instructions}`
      : "No extra training rules.",
  ].join("\n");
}

export async function promptMasterEngineer(
  input: {
    dna: BrandDNA;
    dossier: ResearchDossier;
    concepts: LogoConceptSpec[];
    brandName: string;
    instructions?: string;
    feedback?: string[];
    revisionNote?: string;
    lessons?: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ prompts: LogoPrompt[]; model: string }> {
  const client = deps.client ?? new GeminiClient();
  // One concept == one isolated lane: send the compact L1 rules instead of four
  // full Markdown skills. Set-level calls keep the complete L2 specification.
  const skills = input.concepts.length === 1
    ? promptMasterL1(input.lessons)
    : [await loadSkills(SKILLS), input.lessons].filter(Boolean).join("\n");
  const feedback = input.feedback?.length
    ? `THE CREATIVE DIRECTOR REJECTED THE PREVIOUS SET. Rewrite every rejected prompt from scratch and fix: ${input.feedback.join(" | ")}`
    : "";
  const revision = input.revisionNote
    ? `GRANULAR CUSTOMISATION REQUEST (must be satisfied exactly): ${input.revisionNote}. Rebuild the geometry from scratch while preserving brand context.`
    : "";
  const result = await client.json<LogoPrompt[]>({
    name: "logo-prompts",
    system: SYSTEM,
    schema: PROMPT_SCHEMA,
    prompt: [
      buildPromptMasterPrompt({
        dna: input.dna,
        dossier: input.dossier,
        concepts: input.concepts,
        brandName: input.brandName,
        instructions: input.instructions ?? "",
        skills,
      }),
      feedback,
      revision,
    ].filter(Boolean).join("\n"),
    temperature: 0.7,
    // Validation lives inside client.json so the guided attempt-2 repair runs
    // when a prompt is too short or a technique is missing.
    parse: (raw) => {
      try {
        return parseLogoPrompts(raw, input.dna, input.concepts, input.brandName, "");
      } catch {
        return null;
      }
    },
    diagnose: (raw) => diagnoseLogoPrompts(raw, input.concepts),
  });
  const prompts = result.value.map((prompt) => ({ ...prompt, model: result.model }));
  return { prompts, model: result.model };
}

/* ── Granular customisation ─────────────────────────────────────────────── */

export function buildRevisionPrompt(input: {
  dna: BrandDNA;
  concept: LogoConceptSpec;
  currentPrompt: string;
  note: string;
  brandName: string;
  skills: string;
}): string {
  const requested = revisionColorTerms(input.note);
  const preserved = stripOldColors(input.currentPrompt, input.note).slice(0, 700);
  return [
    input.skills,
    "Return ONLY JSON:",
    `{"prompt":"...","negativePrompt":"...","composition":"...","typography":"..."}`,
    "This is a granular logo customisation. Write a brand-new 55-95 word FLUX prompt, never append to the old prompt.",
    "The user's requested geometry, letters, sharpness, material and colours override the Brand DNA palette.",
    "Preserve the concept's core structural idea while changing exactly what the user asked.",
    ...(requested.length
      ? [
          `START the prompt with these exact colour/material directions: ${requested.join("; ")}.`,
          "Strip every conflicting old colour and hex from the previous design; they must not appear.",
        ]
      : []),
    `CURRENT MARK STRUCTURE (shape language only, do not copy colours): ${preserved}`,
    `CONCEPT: ${techniqueLabel(input.concept.technique)} — ${input.concept.construction}`,
    `BRAND: ${input.brandName}. Strategy: ${input.dna.strategy.positioning}`,
    `RAW USER REQUEST: ${input.note.slice(0, 700)}`,
    "No extra text, no watermark, no gradient, no 3D bevel, no glow, no mockup clutter.",
    "Flat vector or clean studio presentation only. Keep exact brand cohesion and optical balance.",
  ].join("\n");
}

export async function promptMasterRevision(
  input: {
    dna: BrandDNA;
    concept: LogoConceptSpec;
    currentPrompt: string;
    note: string;
    brandName: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<LogoPrompt> {
  const client = deps.client ?? new GeminiClient();
  const skills = await loadSkills(SKILLS);
  const result = await client.json<unknown>({
    name: "logo-revision-prompt",
    system: SYSTEM,
    schema: REVISION_SCHEMA,
    prompt: buildRevisionPrompt({
      dna: input.dna,
      concept: input.concept,
      currentPrompt: input.currentPrompt,
      note: input.note,
      brandName: input.brandName,
      skills,
    }),
    temperature: 0.65,
    parse: (raw) => {
      const row = asRecord(raw);
      return typeof row?.prompt === "string" && row.prompt.trim().length >= 80 ? row : null;
    },
  });
  const row = asRecord(result.value)!;
  let prompt = normalisePrompt(String(row.prompt));
  const requested = revisionColorTerms(input.note);
  if (requested.length) {
    const startsCorrectly = requested.some((term) =>
      prompt.toLowerCase().startsWith(term.toLowerCase().split(" ")[0]!),
    );
    if (!startsCorrectly) prompt = `${requested.join(", ")} — ${prompt}`;
  }
  if (!allowText(input.concept.technique)) {
    const escaped = input.brandName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    prompt = prompt.replace(new RegExp(`\\b${escaped}\\b`, "gi"), "").replace(/\s+/g, " ").trim();
  }
  return {
    technique: input.concept.technique,
    prompt: normalisePrompt(prompt),
    negativePrompt: str(row.negativePrompt, 800) ||
      "no extra text, no garbled letters, no watermark, no gradient, no 3D bevel, no glow",
    composition: str(row.composition, 400),
    typography: str(row.typography, 400),
    model: result.model,
  };
}

/* ── Deterministic pre-checks shared with the critic ───────────────────── */

/**
 * Strip negated clauses before checking affirmative banned language. Covers
 * "no / never / without / avoid / zero / prohibit / -free" so a prompt that
 * correctly says "no gradients" is never flagged as requesting a gradient.
 */
export function affirmativeOnly(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(
      /\b(?:no|never|without|avoid|avoiding|forbid|forbids|forbidden|prohibit|prohibits|prohibited|zero|free\s+of|free\s+from)\s+[^.,;]+/g,
      " ",
    )
    .replace(/\b[a-z]+-free\b/g, " ");
}

export function deterministicPromptIssues(prompt: string, dna: BrandDNA, technique: LogoTechniqueId): string[] {
  const issues: string[] = [];
  const lower = prompt.toLowerCase();
  if (wordCount(prompt) < 40) issues.push("Prompt is too short to describe a finished mark.");
  if (!/flat|vector|solid/i.test(lower)) issues.push("No explicit flat vector / solid fill direction.");
  const hexes = hexesIn(prompt);
  if (!hexes.some((hex) => isDnaHex(hex, dna))) {
    issues.push("No exact Brand DNA hex value in the prompt.");
  }
  const offPalette = [...new Set(hexes.filter((hex) => !isDnaHex(hex, dna)))];
  if (offPalette.length) {
    issues.push(`Off-palette hex(es): ${offPalette.join(", ")}. Use only locked Brand DNA hexes.`);
  }
  const dnaHexCount = new Set(hexes.filter((hex) => isDnaHex(hex, dna)).map((hex) => hex.toUpperCase())).size;
  if (dnaHexCount > 3) {
    issues.push("Logo palette exceeds 3 Brand DNA hexes (background, mark, optional accent only).");
  }
  if (!allowText(technique) && /\b(text|lettering|wordmark|name printed)\b/.test(lower) && !/no text|no lettering/.test(lower)) {
    issues.push("Icon-only technique contains an affirmative text instruction.");
  }
  const affirmative = affirmativeOnly(lower);
  const banned = BANNED_POSITIVE.filter((term) => affirmative.includes(term));
  if (banned.length) issues.push(`Banned low-craft elements: ${banned.slice(0, 4).join(", ")}.`);
  if (prompt.length > 1800) issues.push("Prompt exceeds the 1800-character limit.");
  return issues;
}

export function setDistinctnessIssues(prompts: LogoPrompt[], dna: BrandDNA): string[][] {
  const issues: string[][] = prompts.map((prompt) =>
    deterministicPromptIssues(prompt.prompt, dna, prompt.technique),
  );
  for (let left = 0; left < prompts.length; left += 1) {
    for (let right = left + 1; right < prompts.length; right += 1) {
      const score = similarity(prompts[left]!.prompt, prompts[right]!.prompt);
      if (score > 0.72) {
        issues[left]!.push(`Too similar to ${prompts[right]!.technique} (${Math.round(score * 100)}%).`);
        issues[right]!.push(`Too similar to ${prompts[left]!.technique} (${Math.round(score * 100)}%).`);
      }
    }
  }
  return issues;
}
