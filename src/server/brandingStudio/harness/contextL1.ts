/**
 * L1 focused agent context (Prime Agent context-hygiene pattern).
 *
 * L2 state is durable and complete: the full Brand DNA, research dossier,
 * eight Markdown skill files and the continual-harness lessons. L1 is a tiny,
 * purpose-built projection of that state for ONE sub-agent call. Instead of
 * dumping four ~3KB skill files into every lightweight lane (which caused
 * prompt bloat, drift and truncated/incorrect JSON), each agent receives only
 * the exact fields it needs plus distilled, lane-specific rules.
 *
 * The full specifications stay available in L2 via `skillRegistry` and
 * `continualHarness`; nothing is lost, just not re-sent on every call.
 */

import type { BrandDNA, LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { LOGO_TECHNIQUES } from "@/lib/brandingStudio/studioTypes";

const clip = (value: string, max: number): string =>
  value.replace(/\s+/g, " ").trim().slice(0, max);

/** Distilled, lane-specific construction rules — the L1 projection of the
 * logo skill library. Full specs remain in L2 (skillRegistry / skills/*.md). */
const LANE_RULES: Record<LogoTechniqueId, string> = {
  interlocking:
    "Fuse the exact initials into one continuous lattice. Shared stems, ONE bridge stroke, no duplicated letter parts, no frame. " +
    "State the grid, the junction cut depth and the optical correction in concrete terms.",
  "negative-space":
    "Carve exactly ONE decisive figure inside a simple solid mass. It must read at 64px and dissolve into abstraction at 16px. " +
    "The hidden figure sits inside the positive mass, never beside it.",
  "neo-geometric":
    "Build from 2-4 primitive masses with consistent radii and one optical correction. No literal object, no decoration, no outline-only construction. " +
    "State the proportion system and the axis.",
  "bespoke-wordmark":
    "Draw the exact brand name with at least THREE authored letterform decisions (cut, spur, ligature, terminal angle). " +
    "Never a raw default font. Specify spacing and one bold silhouette.",
  pictorial:
    "One bold filled silhouette with ONE memorable cut. Survives a 16px favicon. No interior line work, no realism.",
  "modular-emblem":
    "One repeatable module plus an enclosing or implied container. Ready to crop, rotate or multiply across packaging and avatars. " +
    "No gradients or ornament.",
  kinetic:
    "One geometric module and ONE transformation rule. Freeze at the most legible instant with offset echoes. No motion blur or trails.",
  stencil:
    "Cut exactly TWO controlled bridges into heavy geometric letterforms. Counters open at 16px, all cuts on one diagonal axis.",
  "heritage-seal":
    "One clean geometric container with a single ownable interior mark, one tonal inversion, no more than two text-free bands. " +
    "No crests, ribbons or tiny detail.",
  "architectural-grid":
    "One continuous monoline path on a sixteen-unit grid with one deliberate intersection, uniform stroke weight, no fills or perspective.",
};

/* ── Compact L1 rule slices for the single-lane agents ───────────────────
 *
 * The full Markdown skills remain in L2 (skillRegistry). These slices carry
 * only the rules a SINGLE isolated lane call actually needs. Six logo lanes ×
 * up to three calls each previously re-sent four ~3 KB skill files (~14 KB per
 * call); that prompt bloat was a direct driver of 503s and timeouts. Each
 * builder below stays inside a ~1.5-2.5 KB budget and is pure text — no file
 * reads, no secrets, no runtime state.
 */
const RULES_HEADER = "COMPACT L1 RULES (the full specifications stay in L2; apply these exactly):";

/** Compact, bounded style-direction projection shared by logo and collateral lanes. */
function styleDirectionL1(dna: BrandDNA): string[] {
  const style = dna.styleDirection;
  if (!style) return [];
  return [
    `Finish: ${clip(style.finish ?? "", 120)}. Mood: ${clip(style.mood ?? "", 80)}. Imagery: ${clip(style.imagery ?? "", 160)}.`,
    style.dos?.length ? `Do: ${clip(style.dos.slice(0, 3).join(" | "), 220)}.` : "",
    style.donts?.length ? `Don't: ${clip(style.donts.slice(0, 3).join(" | "), 220)}.` : "",
  ].filter(Boolean);
}

/** FLUX prompting, geometry, hex fidelity and anti-amateur rules for one prompt lane. */
export function promptMasterL1(lessons?: string): string {
  return [
    RULES_HEADER,
    "ROLE — PROMPT MASTER ENGINEER (single logo lane):",
    "1. Write 55-95 words in ONE dense paragraph of pure physical construction. No strategy language, no 'premium/ownable/synergy', no praise.",
    "2. Describe one simple bold silhouette with shared stems, one bridge stroke and one erased cut. Do NOT specify micro-unit math (e.g. '1x1 unit placement') that the configured flagship image model cannot render.",
    "3. Use ONLY 2-3 locked Brand DNA hexes: one flat background, one primary mark, at most one accent. Never dump the full palette, never invent colours or substitute generic #1A1A1A / #F9F9F9.",
    "4. Pentagram / Swiss agency precision: flat solid VECTOR finish, razor-sharp edges, exact clean custom letterforms with zero misspelled letters, balanced negative space, mark centred on a pure solid background at roughly 60% of the frame, legible at 16px.",
    "5. Banned: gradient, 3D bevel, extrusion, neon, glow, chrome, lens flare, photorealistic scene, watermark, gibberish text, lorem ipsum, mockup, stock icon, letter in a circle.",
    "6. Icon-only techniques (interlocking, negative-space, neo-geometric, pictorial): never write the brand name or any text in the image.",
    "7. bespoke-wordmark and modular-emblem: draw only the exact brand letters with authored cuts, spurs, ligatures or terminals — never a raw default font or a separate text lockup.",
    "8. 2026 craft: one idea, one silhouette, visual wit, zero dated cliché, no interior line work, no ornament, no gradients.",
    "9. Every lane must read as if a different designer built a different object; never repeat a sibling's construction or metaphor.",
    "10. Echo the exact technique id in JSON. Obey user training rules and any revision note literally; never invent a different brand name.",
    "11. Return one JSON object only, no markdown, one prompt per requested technique, in order.",
    lessons ? `LEARNED FIELD RULES (highest priority): ${clip(lessons, 1600)}` : "",
  ].filter(Boolean).join("\n");
}

/** Adversarial flaw-finding and from-scratch rebuild rules for one refinement lane. */
export function promptRefinerL1(lessons?: string): string {
  return [
    RULES_HEADER,
    "ROLE — ADVERSARIAL FLAW-FINDER & REBUILDER (single lane):",
    "1. Attack only concrete, model-observable flaws. No vague praise, no 'make it better'. List at least one specific structural flaw.",
    "2. Hunt: strategy buzzwords FLUX ignores; amateur 'brand name typed in a coloured box' drift; clutter, interior lines, gradients, bevels, glow, watermarks.",
    "3. Hunt unrenderable typography (exact font names, long names, garbled letters), vague hex placement, weak optical balance, missing scale contract.",
    "4. Check for collision with a sibling lane's silhouette, metaphor or construction. Never redesign the sibling.",
    "5. Keep the EXACT technique id and construction discipline. Fix the Critic's listed issues; never contradict its revised reference.",
    "6. Use ONLY 2-3 locked Brand DNA hexes (background, mark, optional accent). Reject off-palette hexes and full-palette dumps; never substitute generic neutrals.",
    "7. Judge a simple bold silhouette. Do NOT add or demand micro-unit math (e.g. '1x1 unit placement') that the configured flagship image model cannot render.",
    "8. Icon-only techniques: never write the brand name or typed text. The ABSENCE of text is correct — never criticise it or 'fix' it by adding copy.",
    "9. Rebuild from scratch: 55-95 words, one dense paragraph, flat vector, 2-3 exact hexes, one focal mass, mark at ~60% of frame.",
    "10. Zero dated cliché, zero decoration, legible at 16px. A rejected prompt is never returned untouched.",
    "11. Return one JSON object only: {\"flaws\":[\"...\"],\"rebuilt\":{\"prompt\":\"...\",\"negativePrompt\":\"...\",\"composition\":\"...\",\"typography\":\"...\"}}",
    lessons ? `LEARNED FIELD RULES (highest priority): ${clip(lessons, 1200)}` : "",
  ].filter(Boolean).join("\n");
}

/** Distilled 2026 Creative Director rubric for a single-item audit. */
export function criticL1(lessons?: string): string {
  return [
    RULES_HEADER,
    "ROLE — CREATIVE DIRECTOR CRITIC (2026 award-panel standard):",
    "1. Score five dimensions 0-10: geometryCraft, distinctness, brandDnaFidelity, modernRestraint, modelRenderability. The harness computes the weighted total.",
    "2. Approval requires status APPROVED AND a weighted total of at least 8.5. Never approve below 8.5. A failed or unavailable judge (score 0) is never rubber-stamped.",
    "3. REJECT on sight: brand name typed in a colour, stock icon, generic swoosh, a letter in a circle with no idea, default-font wordmark.",
    "4. Geometry craft: one confident, bold silhouette that survives 16px. Judge the visible mark, NOT micro-unit math (e.g. '1x1 unit placement') that the configured flagship image model cannot render.",
    "5. Brand DNA fidelity: only 2-3 locked hexes (background, mark, optional accent) each with a visible job; reject off-palette hexes and full-palette dumps.",
    "6. 2026 flagship restraint: one idea, razor-sharp flat vector, zero messy gradients or clutter, no invented claims or misspelled letters.",
    "7. Model renderability: concrete physical construction, clean background, plausible on the configured flagship image model — not abstract strategy language or unrenderable detail.",
    "8. Icon-only techniques must contain no text. Never penalise the correct absence of a wordmark.",
    "9. Single-item audit: score distinctness against the brand's own cliché list, not against sibling lanes.",
    "10. Return one verdict per audited item with concrete structural issues; return one JSON object only, no markdown.",
    lessons ? `LEARNED FIELD RULES (highest priority): ${clip(lessons, 1200)}` : "",
  ].filter(Boolean).join("\n");
}

/** Distilled agency packaging audit for a single collateral item. */
export function collateralCriticL1(lessons?: string): string {
  return [
    RULES_HEADER,
    "ROLE — CREATIVE DIRECTOR, PACKAGING & COLLATERAL (single item):",
    "1. Score five dimensions 0-10: geometryCraft, distinctness, brandDnaFidelity, modernRestraint, modelRenderability. Approval requires APPROVED and >= 8.5; score 0 or a failed judge is never approved.",
    "2. CATEGORY TRUTH: the object must be the authentic physical form for the stated industry/products/market — never a generic smartphone box, plain office folder or cardboard mailer for a premium category.",
    "3. PALETTE LOCK: only 2-3 exact Brand DNA hexes on the object, plus one studio backdrop hex from Background/Secondary/Dark. REJECT off-palette hexes, pastel pink, warm peach, beige or any unapproved tint.",
    "4. TYPOGRAPHY: reject tiny body text, spec paragraphs, fake barcodes, QR codes, URLs, ingredient lists and crowded wordmarks. Accept only the crisp geometric mark/supergraphic and at most the exact brand name printed once, boldly.",
    "5. Commercial product-photography standard: softbox-lit tactile matte/embossed substrates, razor-sharp accurate logo placement, realistic grounded shadows and an 85mm studio lens aesthetic. Finish and mood must match Brand DNA styleDirection.",
    "6. Framing: three-quarter hero on an architectural plinth for box/shopper; crisp 90-degree overhead flat-lay for stickers-tags/stationery. Require clean negative space, no props, no hands, no extra products.",
    "7. Differentiate from real competitors: reject their dated clichés and reward the locked differentiation.",
    "8. Return one verdict with concrete, renderable fixes; one JSON object only, no markdown.",
    lessons ? `LEARNED FIELD RULES (highest priority): ${clip(lessons, 1000)}` : "",
  ].filter(Boolean).join("\n");
}

/** Optional extra rules learned in L2 and promoted to the active L1 slice. */
export type LaneContextInput = {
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
  /** Live market-research signals that the direction must actively beat. */
  differentiation?: string;
  competitorCliches?: string[];
  competitors?: string[];
};

/** Build the compact L1 slice used by the isolated logo lane. */
export function logoLaneL1(input: LaneContextInput): string {
  const technique = LOGO_TECHNIQUES.find((entry) => entry.id === input.technique)!;
  const palette = (input.dna.colors ?? [])
    .map((color) => `${color.role} ${color.hex}`)
    .join(", ");
  const signals = (input.dossier.visualSignals ?? []).slice(0, 5).join(" | ");
  const lines = [
    `TASK: design ONE isolated logo concept. Technique id (echo this verbatim in JSON): "${input.technique}".`,
    `Technique label: ${technique.label}.`,
    `Construction discipline: ${LANE_RULES[input.technique]}`,
    `Brand name: ${clip(input.brandName, 80)}.`,
    `Industry (lock exactly): ${clip(input.industry ?? input.dossier.profile?.industry ?? "", 140) || "not specified"}.`,
    `Products (lock exactly): ${clip(input.products ?? input.dossier.profile?.products ?? "", 140) || "not specified"}.`,
    `Market (lock exactly): ${clip(input.market ?? input.dossier.profile?.market ?? "", 100) || "not specified"}.`,
    "Never reinterpret this brand as software, SaaS or a generic tech startup.",
    `Positioning: ${clip(input.dna.strategy.positioning ?? "", 260)}.`,
    `Archetype: ${clip(input.dna.strategy.archetype ?? "", 120)}.`,
    `Metaphors: ${(input.dna.strategy.visualMetaphors ?? []).slice(0, 6).join(" | ")}.`,
    `Avoid clichés: ${(input.dna.strategy.clichesToAvoid ?? []).slice(0, 6).join(" | ")}.`,
    input.competitors?.length ? `Beat these real competitors: ${clip(input.competitors.slice(0, 4).join(" | "), 260)}.` : "",
    input.competitorCliches?.length ? `Competitor clichés to AVOID: ${clip(input.competitorCliches.slice(0, 5).join(" | "), 260)}.` : "",
    input.differentiation ? `Own this differentiation: ${clip(input.differentiation, 240)}.` : "",
    `Symbol story: ${clip(input.dossier.symbolStory ?? "", 320)}.`,
    `Visual signals: ${clip(signals, 220)}.`,
    `Exact palette: ${clip(palette, 320)}.`,
    `Type: ${clip(input.dna.typography.display ?? "", 80)} / ${clip(input.dna.typography.body ?? "", 80)}.`,
    `Supergraphic: ${clip(input.dna.shapes.supergraphic ?? "", 220)}.`,
    ...styleDirectionL1(input.dna),
    input.feedback?.length ? `ADVERSARIAL REBUILD FEEDBACK: ${input.feedback.map((item) => clip(item, 300)).join(" | ")}` : "",
    input.revisionNote ? `USER GEOMETRY REVISION: ${clip(input.revisionNote, 500)}` : "",
    input.instructions ? `USER TRAINING RULES: ${clip(input.instructions, 1200)}` : "",
    input.lessons ? `LEARNED FIELD LESSONS: ${clip(input.lessons, 1200)}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

/** Compact L1 slice for a collateral packaging lane. */
export function collateralL1(input: {
  brandName: string;
  industry: string;
  products: string;
  market: string;
  dna: BrandDNA;
  dossier: ResearchDossier;
  deliverable: string;
  brief: string;
  feedback?: string[];
  instructions?: string;
  lessons?: string;
  differentiation?: string;
  competitorCliches?: string[];
  competitors?: string[];
}): string {
  const palette = input.dna.colors.map((color) => `${color.role} ${color.hex}`).join(", ");
  return [
    `Deliverable: ${input.deliverable}. ${input.brief}`,
    `Brand: ${clip(input.brandName, 80)}.`,
    `Industry (lock exactly): ${clip(input.industry, 140) || "not specified"}.`,
    `Products (lock exactly): ${clip(input.products, 140) || "not specified"}.`,
    `Market (lock exactly): ${clip(input.market, 100) || "not specified"}.`,
    "Never reinterpret this brand as software, SaaS or a generic tech startup.",
    `Positioning: ${clip(input.dna.strategy.positioning, 220)}.`,
    `Palette: ${clip(palette, 320)}. 60-30-10: ${clip(input.dna.colorUsage.rule, 180)}.`,
    `Shape language: ${clip(input.dna.shapes.motif, 140)}; ${clip(input.dna.shapes.supergraphic, 200)}.`,
    `Type: ${clip(input.dna.typography.display, 80)} / ${clip(input.dna.typography.body, 80)}.`,
    `Visual signals: ${clip((input.dossier.visualSignals ?? []).slice(0, 5).join(" | "), 220)}.`,
    ...styleDirectionL1(input.dna),
    input.differentiation ? `Own this differentiation: ${clip(input.differentiation, 220)}.` : "",
    input.competitors?.length ? `Competitors to beat: ${clip(input.competitors.slice(0, 3).join(" | "), 200)}.` : "",
    input.competitorCliches?.length ? `Category clichés to AVOID: ${clip(input.competitorCliches.slice(0, 4).join(" | "), 220)}.` : "",
    input.feedback?.length ? `CRITIC FEEDBACK: ${input.feedback.map((item) => clip(item, 300)).join(" | ")}` : "",
    input.instructions ? `USER TRAINING RULES: ${clip(input.instructions, 1000)}` : "",
    input.lessons ? `LEARNED FIELD LESSONS: ${clip(input.lessons, 1000)}` : "",
  ].filter(Boolean).join("\n");
}
