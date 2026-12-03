/**
 * Sub-Agent 5 — Creative Director Critic (mandatory ECC verification gate).
 *
 * An uncompromising 2026 global design award judge. Audits every prompt before
 * the image engine receives it. Approval line: status APPROVED AND weighted
 * score >= 8.5 / 10 on the configured flagship image model's production bar.
 * A failed/unavailable judge NEVER
 * fabricates approval: it returns score 0 with an explicit issue and is rejected.
 * A rejected single lane gets exactly ONE rebuild, guided by the critic's own
 * issues and refinedPrompt — never a second, contradictory flaw-finding loop.
 */

import type { BrandDNA, LogoConceptSpec, LogoCritique, LogoPrompt, LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { collateralCriticL1, criticL1 } from "../contextL1";
import { loadSkills, type SkillId } from "../skillRegistry";
import { asRecord, arrSchema, numSchema, objSchema, str, strSchema } from "./agentUtils";
import { resolveTechnique } from "./logoCraftDirector";
import {
  affirmativeOnly,
  deterministicPromptIssues,
  logoPaletteHexes,
  setDistinctnessIssues,
} from "./promptMasterEngineer";

/** Agency-grade production bar; a rejected lane gets one fast refinement pass. */
export const APPROVAL_SCORE = 8.5;

/** Weighted rubric from 2026-modern-branding-standards.md, normalised to 10. */
export const CRITIC_WEIGHTS = {
  geometryCraft: 2.5,
  distinctness: 2.0,
  brandDnaFidelity: 2.0,
  modernRestraint: 2.0,
  modelRenderability: 1.5,
} as const;

export type SubScores = Record<keyof typeof CRITIC_WEIGHTS, number>;

const SKILLS: SkillId[] = ["modern-2026", "logo-geometry", "cloudflare-prompting", "brand-color"];

const SYSTEM = [
  "You are the Creative Director Critic inside an agency-grade branding harness.",
  "You judge like a D&AD / Brand New 2026 panel: unforgiving but fair.",
  "REJECT lazy work: a brand name typed in a colour, a stock icon, a generic swoosh, a letter in a circle with no idea.",
  "APPROVE only genuinely distinct, well-constructed, production-plausible marks.",
  "Score each of five rubric dimensions 0-10. The harness computes the weighted total.",
  `Never approve below ${APPROVAL_SCORE}. Judge a simple bold silhouette, not micro-unit math the configured image model cannot render.`,
  "Use only 2-3 locked Brand DNA hexes; reject off-palette or full-palette dumps.",
  "Return one JSON object only.",
].join(" ");

const SUB_SCORE_SCHEMA = objSchema("Five weighted critic sub-scores", {
  geometryCraft: numSchema("0-10: construction, optical precision, silhouette"),
  distinctness: numSchema("0-10: conceptual separation from sibling lanes"),
  brandDnaFidelity: numSchema("0-10: palette, type, supergraphic and strategy fidelity"),
  modernRestraint: numSchema("0-10: 2026 restraint, zero dated cliché"),
  modelRenderability: numSchema("0-10: plausible on the configured FLUX image model"),
});

const VERDICT_SCHEMA = objSchema("Critic verdicts", {
  verdicts: arrSchema("Exactly one verdict per audited item", objSchema("Verdict", {
    id: strSchema("Technique id or post id"),
    status: strSchema("APPROVED or REJECTED"),
    subScores: SUB_SCORE_SCHEMA,
    issues: arrSchema("Concrete structural fixes", strSchema("Issue")),
    refinedPrompt: strSchema("Only when rejected: a complete better prompt"),
  })),
});

type JudgeVerdict = {
  id: string;
  approved: boolean;
  score: number;
  subScores: SubScores;
  issues: string[];
  refinedPrompt: string;
};

function weightedScore(sub: SubScores): number {
  const total =
    sub.geometryCraft * CRITIC_WEIGHTS.geometryCraft +
    sub.distinctness * CRITIC_WEIGHTS.distinctness +
    sub.brandDnaFidelity * CRITIC_WEIGHTS.brandDnaFidelity +
    sub.modernRestraint * CRITIC_WEIGHTS.modernRestraint +
    sub.modelRenderability * CRITIC_WEIGHTS.modelRenderability;
  return Math.round((total / 10) * 10) / 10;
}

function parseSubScores(raw: unknown): SubScores | null {
  const row = asRecord(raw);
  if (!row) return null;
  const keys = Object.keys(CRITIC_WEIGHTS) as (keyof typeof CRITIC_WEIGHTS)[];
  const values = keys.map((key) => Number(row[key]));
  if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 10)) return null;
  const sub = {} as SubScores;
  keys.forEach((key, index) => { sub[key] = Math.round(values[index]! * 10) / 10; });
  return sub;
}

function parseJudge(raw: unknown): JudgeVerdict[] {
  const row = asRecord(raw);
  const list = Array.isArray(row?.verdicts) ? row.verdicts : [];
  return list.flatMap((item) => {
    const entry = asRecord(item);
    if (!entry) return [];
    const rawId = str(entry.id ?? entry.technique, 80);
    if (!rawId) return [];
    // Gemini often echoes a human label ("Negative Space") instead of the
    // machine id; normalise it so a good verdict is not thrown away.
    const id = resolveTechnique(rawId) ?? rawId;
    const subScores = parseSubScores(entry.subScores);
    if (!subScores) return [];
    return [{
      id,
      approved: entry.approved === true || entry.status === "APPROVED",
      score: weightedScore(subScores),
      subScores,
      issues: Array.isArray(entry.issues)
        ? entry.issues.map((issue) => str(issue, 240)).filter(Boolean).slice(0, 6)
        : [],
      refinedPrompt: str(entry.refinedPrompt, 1800),
    }];
  });
}

function buildJudgePrompt(input: {
  prompts: { id: string; prompt: string }[];
  dna: BrandDNA;
  specs: LogoConceptSpec[];
  revisionNote?: string;
  rubric: "logo" | "social" | "collateral";
  requireDistinctness: boolean;
  ratios?: string[];
}): string {
  const palette = logoPaletteHexes(input.dna).join(", ");
  const common = [
    "Return one verdict per item with five sub-scores (0-10 each):",
    "geometryCraft, distinctness, brandDnaFidelity, modernRestraint, modelRenderability.",
    "Weights: Geometry/Craft 2.5, Distinctness 2.0, Brand DNA 2.0, 2026 Restraint 2.0, Renderability 1.5.",
    `Logo palette (use only these 2-3 DNA hexes): ${palette}. Signature rule: ${input.dna.colorUsage.rule}. Reject off-palette hexes and full-palette dumps.`,
    `Shape language: ${input.dna.shapes.motif}; ${input.dna.shapes.supergraphic}.`,
    ...(input.revisionNote ? [`USER REVISION REQUEST (must be satisfied exactly): ${input.revisionNote}`] : []),
  ];
  const logoRules = [
    "1. Is it lazy 'brand name typed in a colour'? REJECT if yes.",
    "2. Is the silhouette bold and simple with one readable construction? Do not penalise micro-unit math the configured image model cannot render.",
    "3. Is it 2026 modern craft: neo-geometric precision, visual wit, scalability?",
    "4. Does it satisfy the exact concept construction and any user revision instruction?",
    "5. Is it production-plausible on the configured image model: concrete geometry, flat vector, exact hex, clean background?",
    input.requireDistinctness
      ? "6. MANDATORY: is it conceptually distinct from every sibling lane in silhouette, metaphor and construction? REJECT collisions."
      : "6. Single-asset audit: distinctness is scored against the brand's own cliché list only.",
    "CONCEPTS:",
    ...input.specs.map((spec) => `- ${spec.technique}: ${spec.conceptName}. ${spec.construction}`),
  ];
  const socialRules = [
    "1. Does every hex come from the locked Brand DNA palette? REJECT invented colours.",
    "2. Is the brand supergraphic present and deliberately placed?",
    "3. Does the composition respect the ratio safe zones supplied below?",
    "4. Is there one focal mass, one headline hierarchy and a real scroll-stop read?",
    "5. Does the copy avoid invented prices, links, awards, statistics or claims?",
    `Ratios: ${(input.ratios ?? []).join(", ") || "not supplied"}.`,
  ];
  const collateralRules = [
    "1. Is the object the authentic physical form for the exact industry/products/market? REJECT generic phone boxes, office folders and stock mockups.",
    "2. Are only 2-3 exact Brand DNA hexes on the object plus ONE Brand DNA studio backdrop hex? REJECT off-palette, pastel pink, peach, beige and unapproved tints.",
    "3. Is the supergraphics device physically applied by deboss, spot-UV, screenprint or foil, with no tiny body text, barcodes, QR codes, URLs or garbled letters?",
    "4. Is the camera framing exact (three-quarter plinth hero for box/shopper, 90-degree flat-lay for stickers-tags/stationery) with the Brand DNA finish, directional key light and grounded contact shadow?",
    "5. Is there one crisp mark and at most one clean bold brand name, with clean negative space and no invented claims?",
  ];
  return [
    ...common,
    ...(input.rubric === "social" ? socialRules : input.rubric === "collateral" ? collateralRules : logoRules),
    "ITEMS TO AUDIT:",
    ...input.prompts.map((prompt) => `[${prompt.id}] ${prompt.prompt}`),
    "Return ONLY JSON with one verdict per item.",
    `Never approve a weighted total below ${APPROVAL_SCORE}. Be specific in issues.`,
  ].join("\n");
}

function unverifiableVerdicts(ids: string[], reason: string): LogoCritique[] {
  return ids.map((id) => ({
    technique: id as LogoCritique["technique"],
    approved: false,
    score: 0,
    issues: [reason],
    model: "critic-unavailable",
    source: "fallback" as const,
  }));
}

/** A definitive verdict only: no fallback, no zero score, no empty set. */
function approvedVerdicts(verdicts: LogoCritique[]): boolean {
  return verdicts.length > 0 && verdicts.every((verdict) =>
    verdict.approved && verdict.source !== "fallback" && verdict.score > 0,
  );
}

/**
 * Pre-filter for packaging prompts. Previously collateral ran with zero
 * deterministic checks, so off-palette and barcode/garble drift reached FLUX.
 */
export function deterministicCollateralIssues(prompt: string, dna: BrandDNA): string[] {
  const issues: string[] = [];
  const lower = prompt.toLowerCase();
  const hexes = prompt.match(/#[0-9a-f]{6}\b/gi) ?? [];
  const dnaHexes = new Set(dna.colors.map((color) => color.hex.toUpperCase()));
  const offPalette = [...new Set(hexes.filter((hex) => !dnaHexes.has(hex.toUpperCase())))];
  if (offPalette.length) {
    issues.push(`Off-palette hex(es): ${offPalette.join(", ")}. Use only locked Brand DNA hexes.`);
  }
  if (!hexes.some((hex) => dnaHexes.has(hex.toUpperCase()))) {
    issues.push("No Brand DNA hex on the collateral piece or studio backdrop.");
  }
  // Strip negated clauses before checking affirmative drift, as with logo checks.
  const affirmative = affirmativeOnly(lower);
  if (/barcodes?|qr[ -]?codes?/.test(affirmative)) issues.push("Barcode or QR code drift in collateral prompt.");
  if (/pink|peach|beige|pastel/.test(affirmative)) issues.push("Unapproved pastel/peach/beige backdrop drift.");
  if (/ingredient list|spec paragraph|nutrition panel|small print|body copy/.test(affirmative)) {
    issues.push("Tiny body text or paragraph copy drift.");
  }
  if (/smartphone box|phone box|office folder/.test(affirmative)) {
    issues.push("Off-category object: generic phone box or office folder.");
  }
  if (!/backdrop|studio surface|seamless|plinth|flat-lay|overhead/i.test(lower)) {
    issues.push("No studio backdrop or camera framing direction.");
  }
  return issues;
}

export function deterministicCritique(
  prompts: LogoPrompt[],
  dna: BrandDNA,
  specs: LogoConceptSpec[],
  requireDistinctness = true,
): LogoCritique[] {
  const issues = requireDistinctness
    ? setDistinctnessIssues(prompts, dna)
    : prompts.map((prompt) => deterministicPromptIssues(prompt.prompt, dna, prompt.technique));
  return prompts.map((prompt, index) => {
    const found = issues[index] ?? [];
    return {
      technique: prompt.technique,
      // A deterministic screen is a pre-filter, not an approval authority.
      approved: false,
      score: 0,
      issues: found.length ? found : ["Deterministic screen passed; awaiting Gemini critic verdict."],
      model: "deterministic-prefilter",
      source: "deterministic",
    };
  });
}

export type CriticInput = {
  prompts: LogoPrompt[];
  dna: BrandDNA;
  specs: LogoConceptSpec[];
  revisionNote?: string;
  requireDistinctness?: boolean;
  rubric?: "logo" | "social" | "collateral";
  ratios?: string[];
  lessons?: string;
};

export async function creativeDirectorCritic(
  input: CriticInput,
  deps: { client?: GeminiClient } = {},
): Promise<{ verdicts: LogoCritique[]; model: string }> {
  const requireDistinctness = input.requireDistinctness ?? true;
  const localIssues = input.rubric === "collateral"
    ? input.prompts.map((prompt) => deterministicCollateralIssues(prompt.prompt, input.dna))
    : input.rubric === "logo" || input.rubric === undefined
      ? setDistinctnessIssues(input.prompts, input.dna)
      : [];
  const ids = input.prompts.map((prompt) => prompt.technique);
  const client = deps.client ?? new GeminiClient();
  // Single-item lane audits use the matching compact rubric slice; full set
  // audits keep the complete L2 skills.
  const skills = input.prompts.length === 1
    ? input.rubric === "collateral" ? collateralCriticL1(input.lessons) : criticL1(input.lessons)
    : [await loadSkills(SKILLS), input.lessons].filter(Boolean).join("\n");

  try {
    const result = await client.json<unknown>({
      name: "creative-director-verdict",
      system: SYSTEM,
      schema: VERDICT_SCHEMA,
      prompt: `${skills}\n\n${buildJudgePrompt({
        prompts: input.prompts.map((prompt) => ({ id: prompt.technique, prompt: prompt.prompt })),
        dna: input.dna,
        specs: input.specs,
        revisionNote: input.revisionNote,
        rubric: input.rubric ?? "logo",
        requireDistinctness,
        ratios: input.ratios,
      })}`,
      temperature: 0.2,
      parse: (raw) => {
        const judged = parseJudge(raw);
        return judged.length === ids.length ? judged : null;
      },
    });
    const judged = result.value as JudgeVerdict[];
    const byId = new Map(judged.map((verdict) => [verdict.id, verdict]));
    const verdicts = input.prompts.map((prompt, index) => {
      const judge = byId.get(resolveTechnique(prompt.technique) ?? prompt.technique);
      if (!judge) return unverifiableVerdicts([prompt.technique], "The critic returned no verdict for this item.")[0]!;
      const deterministic = localIssues[index] ?? [];
      const issues = [...deterministic, ...judge.issues];
      const approved = judge.approved && judge.score >= APPROVAL_SCORE && judge.score > 0 && deterministic.length === 0;
      return {
        technique: prompt.technique,
        approved,
        score: approved ? judge.score : Math.min(judge.score, APPROVAL_SCORE - 0.1),
        issues,
        ...(judge.refinedPrompt ? { refinedPrompt: judge.refinedPrompt } : {}),
        model: result.model,
        source: "gemini" as const,
      };
    });
    return { verdicts, model: result.model };
  } catch (error) {
    const reason = error instanceof Error && error.message
      ? `The Gemini critic could not be reached or returned invalid JSON: ${error.message}`
      : "The Gemini critic could not be reached or returned invalid JSON. No approval was fabricated.";
    return { verdicts: unverifiableVerdicts(ids, reason), model: "critic-unavailable" };
  }
}

export type RefinementResult = { prompts: LogoPrompt[]; verdicts: LogoCritique[] };

/**
 * Enforce the gate across up to two refinement iterations. If the judge is
 * unavailable, every verdict is score 0 / rejected and the run hard-fails.
 */
export async function approveLogoSet(
  input: {
    initial: LogoPrompt[];
    dna: BrandDNA;
    specs: LogoConceptSpec[];
    brandName: string;
    instructions?: string;
    requireDistinctness?: boolean;
    regenerate: (feedback: string[], iteration: number) => Promise<{ prompts: LogoPrompt[]; model: string }>;
    onIteration?: (iteration: number, verdicts: LogoCritique[]) => void;
  },
  deps: { client?: GeminiClient } = {},
): Promise<RefinementResult> {
  let prompts = input.initial;
  let verdicts: LogoCritique[] = [];
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const result = await creativeDirectorCritic(
      {
        prompts,
        dna: input.dna,
        specs: input.specs,
        revisionNote: input.instructions,
        requireDistinctness: input.requireDistinctness ?? true,
      },
      deps,
    );
    verdicts = result.verdicts;
    input.onIteration?.(iteration, verdicts);
    if (approvedVerdicts(verdicts)) return { prompts, verdicts };
    const feedback = verdicts.flatMap((verdict) =>
      verdict.approved ? [] : verdict.issues.map((issue) => `${verdict.technique}: ${issue}`),
    );
    if (iteration === 0) prompts = (await input.regenerate(feedback, iteration)).prompts;
  }
  const rejected = verdicts.filter((verdict) => !verdict.approved);
  throw new BrandingError(
    "error",
    `Creative Director rejected the set after 2 refinement passes (${rejected
      .map((verdict) => `${verdict.technique} ${verdict.score}/10`).join(", ")}). Nothing was sent to the image engine.`,
    502,
  );
}

/**
 * Single-item gate: at most ONE rebuild (two evaluations total). Pass 0's
 * concrete issues and its refinedPrompt go straight into the rebuild, so the
 * rebuild fixes exactly what the critic flagged instead of fighting it with a
 * second, contradictory flaw-finding loop.
 */
export async function approveLogoLane(
  input: {
    initial: LogoPrompt;
    dna: BrandDNA;
    specs: LogoConceptSpec[];
    brandName: string;
    requireDistinctness?: boolean;
    revisionNote?: string;
    siblings: string[];
    lessons?: string;
    rubric?: "logo" | "social" | "collateral";
    rebuild: (feedback: string[], iteration: number, reference?: string) => Promise<LogoPrompt>;
    /** Direct-inbox hook: publish each verdict to the collaboration bus. */
    onIteration?: (iteration: number, verdicts: LogoCritique[]) => void;
  },
  deps: { client?: GeminiClient } = {},
): Promise<RefinementResult> {
  let prompt = input.initial;
  const evaluate = () => creativeDirectorCritic(
    {
      prompts: [prompt],
      dna: input.dna,
      specs: input.specs,
      revisionNote: input.revisionNote,
      requireDistinctness: input.rubric ? false : (input.requireDistinctness ?? false),
      rubric: input.rubric,
      lessons: input.lessons,
    },
    deps,
  );

  const first = await evaluate();
  let verdicts = first.verdicts;
  input.onIteration?.(0, verdicts);
  if (approvedVerdicts(verdicts)) return { prompts: [prompt], verdicts };

  const feedback = verdicts.flatMap((verdict) => verdict.issues);
  const reference = verdicts.find((verdict) => verdict.refinedPrompt)?.refinedPrompt;
  prompt = await input.rebuild(feedback, 0, reference);

  const second = await evaluate();
  verdicts = second.verdicts;
  input.onIteration?.(1, verdicts);
  if (approvedVerdicts(verdicts)) return { prompts: [prompt], verdicts };

  throw new BrandingError(
    "error",
    `Creative Director rejected ${prompt.technique} after 1 rebuild pass (2 evaluations): ${verdicts[0]?.issues.join("; ") ?? "no verdict"}`,
    502,
  );
}

/** Social campaign critic using the dedicated Social Art-Direction rubric. */
export async function socialCampaignCritic(
  input: {
    posts: { id: string; prompt: string }[];
    dna: BrandDNA;
    ratios: string[];
    lessons?: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ verdicts: LogoCritique[]; model: string }> {
  return creativeDirectorCritic(
    {
      prompts: input.posts.map((post) => ({
        technique: post.id as LogoTechniqueId,
        prompt: post.prompt,
        negativePrompt: "",
        composition: "",
        typography: "",
        model: "social-director",
      })),
      dna: input.dna,
      specs: [],
      rubric: "social",
      ratios: input.ratios,
      lessons: input.lessons,
      requireDistinctness: false,
    },
    deps,
  );
}
