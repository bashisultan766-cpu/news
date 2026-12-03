/**
 * Collateral Art Director — agency-grade, category-accurate physical packaging
 * art direction from the locked Brand DNA. Each deliverable runs as its own
 * isolated lane before Critic QA and Cloudflare rendering.
 */

import type { AdaptiveCollateralItem } from "@/lib/brandingStudio/types";
import type { BrandDNA, CollateralAsset, LogoCritique } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { collateralL1 } from "../contextL1";
import { loadSkills, type SkillId } from "../skillRegistry";
import { asRecord, arrSchema, normalisePrompt, objSchema, str, strSchema } from "./agentUtils";
import { buildImageBrief, renderBrief } from "./imagePromptEngineer";

const SKILLS: SkillId[] = ["collateral", "brand-color", "supergraphics", "typography-voice", "cloudflare-prompting", "modern-2026"];

const KINDS = [
  "box",
  "shopper",
  "stickers-tags",
  "stationery",
  "packaging-3d",
  "storefront",
  "executive-kit",
  "social-launch",
] as const;
type LegacyCollateralKind = (typeof KINDS)[number];
/** Adaptive Brand Bible items supply their own industry-specific kind strings. */
export type CollateralKind = LegacyCollateralKind | (string & {});

const META: Record<LegacyCollateralKind, { label: string; brief: string }> = {
  box: { label: "Product Packaging Box", brief: "A real retail carton whose dominant face owns the brand field and whose supergraphic continues around one side panel." },
  shopper: { label: "Retail Shopper Bag / Mailer", brief: "A branded carry bag or category-correct mailer with one signature module, mark in the upper third and a generous empty field." },
  "stickers-tags": { label: "Stickers, Hang Tags & Product Labels", brief: "Die-cut vinyl stickers, one hang tag and one product label in a crisp architectural flat-lay with one repeating supergraphic module." },
  stationery: { label: "Stationery & Unboxing Kit", brief: "Uncoated insert card, repeating-module seal tape and a business card in a disciplined overhead flat-lay." },
  "packaging-3d": { label: "3D Retail Packaging & Box Mockup", brief: "Studio-lit three-dimensional retail carton or category-correct packaging form built to the brand's exact industry, 60-30-10 palette and typography." },
  storefront: { label: "Flagship Storefront / Billboard Signage", brief: "Realistic architectural flagship signage or urban digital billboard carrying the identity in an authentic street or retail context." },
  "executive-kit": { label: "Executive Stationery & App Icon", brief: "Embossed matte business card beside a polished iOS/Android rounded app icon using the exact mark, palette and type system." },
  "social-launch": { label: "Social Media Launch Kit", brief: "High-impact Instagram and LinkedIn launch banners with the exact brand typography, 60-30-10 palette and one ownable supergraphic." },
};

/** Category truth: the physical form must match the actual product, never a phone box. */
function physicalBrief(kind: CollateralKind, industry: string, products: string, market: string): string {
  const text = `${industry} ${products} ${market}`.toLowerCase();
  const athletic = /sport|athlet|gear|apparel|fitness|outdoor|shoe|equipment/.test(text);
  const beauty = /cosmetic|beauty|skincare|fragrance|luxury|jewel|perfume/.test(text);
  const food = /food|coffee|tea|snack|beverage|drink|grocery/.test(text);
  const tech = /tech|electronic|device|audio|gadget|software/.test(text);
  const byKind: Record<LegacyCollateralKind, string> = {
    box: athletic
      ? "Heavy-duty matte corrugated equipment carton with reinforced edges, a single signature ink field and no consumer-electronics phone-box styling."
      : beauty
        ? "Rigid board luxury carton with a matte-laminated field and blind-debossed mark."
        : food
          ? "Folded retail carton in uncoated food-safe board with one signature ink field."
          : tech
            ? "Rigid board sleeve and tray with a clean aperture, no phone-box cliché."
            : "Category-correct retail carton in uncoated board with a precise structural hierarchy.",
    shopper: athletic
      ? "Ripstop or matte-laminated athletic shopper bag / rigid gusseted poly-mailer with reinforced handles."
      : beauty
        ? "Structured matte laminated boutique carrier with rope handles and a foil-detailed mark."
        : food
          ? "Recyclable paper carrier or gusseted food-grade mailer with one signature stripe."
          : tech
            ? "Matte padded mailer with one repeating module and a clean unprinted address field."
            : "Category-correct matte carrier bag with integrated handles and one signature stripe.",
    "stickers-tags": athletic
      ? "Woven apparel/gear hang tags on braided cord plus die-cut vinyl equipment decals."
      : beauty
        ? "Embossed foil hang tags and a clean product label on a matte substrate."
        : food
          ? "Food-grade die-cut labels and a simple ingredient-free front label."
          : tech
            ? "Die-cut vinyl device decals and a minimal serial-free product label."
            : "Die-cut vinyl stickers and one aperture hang tag on matte stock.",
    stationery: athletic
      ? "Heavy uncoated 400gsm training manifest and gear-care cards."
      : beauty
        ? "Heavy cotton insert card and foil-stamped correspondence card."
        : food
          ? "Uncoated thank-you insert and a simple seal tape with one repeating module."
          : tech
            ? "Crisp uncoated quick-start card and a minimal device seal."
            : "Heavy uncoated 400gsm insert and business cards with one repeating module.",
    "packaging-3d": athletic
      ? "Three-dimensional matte corrugated equipment carton on a studio plinth with a blind-debossed mark."
      : beauty
        ? "Three-dimensional rigid board luxury carton with a matte-laminated field and foil mark."
        : food
          ? "Three-dimensional food-safe retail carton with one signature ink field."
          : tech
            ? "Three-dimensional rigid sleeve and tray with a clean aperture, no phone-box cliché."
            : "Three-dimensional category-correct retail carton with precise structural hierarchy.",
    storefront: athletic
      ? "Architectural flagship store fascia with illuminated channel letters and a street-level urban context."
      : beauty
        ? "Boutique flagship storefront with matte signage and restrained architectural lighting."
        : food
          ? "Retail storefront canopy and outdoor billboard with one signature colour field."
          : tech
            ? "Flagship experience-centre signage and a clean urban digital billboard."
            : "Realistic architectural flagship signage with an urban digital billboard in context.",
    "executive-kit": "Embossed matte 600gsm business card beside a polished rounded-square app icon on a clean studio surface.",
    "social-launch": "Instagram and LinkedIn launch banners with exact typography and a disciplined 60-30-10 field, no placeholder copy.",
  };
  const human = kind.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  const base = byKind[kind as LegacyCollateralKind] ??
    `A category-correct ${human.toLowerCase()} in the authentic physical form for ${industry || "the exact industry"}, built from the brand's real products and finishing system.`;
  return `${base} Never a generic smartphone box, a plain office folder, a cardboard presentation folder or a stock mockup.`;
}

/** Studio surface hex must come from the locked Brand DNA, never a pastel tint. */
export function backdropHex(dna: BrandDNA): string {
  return (
    dna.colors.find((color) => /background/i.test(color.role))?.hex ??
    dna.colors.find((color) => /dark/i.test(color.role))?.hex ??
    dna.colors.find((color) => /secondary/i.test(color.role))?.hex ??
    dna.colors[dna.colors.length - 1]?.hex ??
    "#FFFFFF"
  );
}

const ANTI_GARBLE =
  "no tiny body text, no spec paragraphs, no fake barcodes, no QR codes, no URLs, no ingredient lists, no crowded micro-labels, no garbled letters.";

/** Mandatory whenever the locked logo image is attached to a render. */
export const LOCKED_LOGO_MANDATE =
  "Apply the EXACT logo mark and wordmark from the attached reference image onto the physical surface (embossed, foil-stamped, printed, or embroidered as appropriate). Do NOT invent a different logo, alter the monogram, or misspell the brand name.";

const STUDIO_RULES = [
  "PALETTE / STUDIO LOCK: name ONE studio backdrop surface hex strictly from the Brand DNA Background, Secondary or Dark role, and use ONLY 2-3 exact Brand DNA hexes on the physical object. Forbid pastel pink, warm peach, beige, off-palette tints and unapproved studio backdrops.",
  "PALETTE & EDITORIAL FINISH: use only exact Brand DNA hexes on the object and one locked backdrop hex. Matte, tactile editorial product photography with softbox light, razor-sharp placement, grounded contact shadow and generous negative space. No neon, no gradient, no cluttered stock-photo look.",
  "IMAGE MODEL TEXT RULE: print ONLY the crisp geometric brand mark/supergraphic, applied by blind deboss, spot-UV, matte screenprint, foil stamp or embroidery as the physical surface demands, and at most the exact brand name printed ONCE in clean bold type. " + ANTI_GARBLE,
  "CAMERA / FINISH: box, shopper and packaging-3d use a three-quarter hero angle on a clean architectural plinth; stickers-tags, stationery and executive-kit use a crisp 90-degree overhead architectural flat-lay. Storefront uses an eye-level architectural view; social-launch uses a straight-on editorial banner frame. Match the Brand DNA finish, soft directional key light, one grounded contact shadow and clean negative space. No hands, no props, no extra products.",
  "MOCKUP REALISM: commercial product photography — softbox lighting, tactile matte/embossed retail substrates, razor-sharp accurate logo placement, realistic grounded shadows and an 85mm studio-lens aesthetic. packaging-3d and storefront must read as real commercial environments with truthful perspective; executive-kit shows one matte business card and one rounded app icon only; social-launch shows two clean banner crops, never a phone collage. Only Brand DNA hexes and the locked type system.",
].join("\n");

const SCHEMA = objSchema("Collateral art direction", {
  concepts: arrSchema("Exactly one collateral concept", objSchema("Concept", {
    conceptName: strSchema("Two-to-four word name for the direction"),
    rationale: strSchema("How this piece expresses the locked Brand DNA and the client's exact category"),
    construction: strSchema("Exact physical construction: authentic substrate, colour blocking, supergraphic placement, mark placement, finishing"),
    colorPlan: strSchema("Exact 2-3 HEX values on the object plus one studio backdrop HEX from Brand DNA"),
  })),
});

const PROMPT_SCHEMA = objSchema("Model-calibrated collateral prompt", {
  prompts: arrSchema("One engineered prompt", objSchema("Prompt", {
    technique: strSchema("Collateral kind"),
    prompt: strSchema("55-95 word dense physical-construction prompt"),
    negativePrompt: strSchema("Anti-artifact negatives"),
    composition: strSchema("Framing and lighting"),
    typography: strSchema("Lettering and copy rules"),
  })),
});

/** Deterministic guard parallel to cleanPrompt() for logos. */
export function cleanCollateralPrompt(prompt: string, dna: BrandDNA, brandName: string): string {
  let next = normalisePrompt(prompt);
  const allowed = new Set(dna.colors.map((color) => color.hex.toUpperCase()));
  const backdrop = backdropHex(dna);
  const primary = dna.colors[0]?.hex ?? backdrop;
  next = next.replace(/#[0-9a-f]{6}\b/gi, (hex) => (allowed.has(hex.toUpperCase()) ? hex : backdrop));
  if (!next.toUpperCase().includes(primary.toUpperCase())) {
    next = `${next} Exact Brand DNA field ${primary}.`;
  }
  if (!/backdrop|studio surface|seamless/i.test(next)) {
    next = `${next} Matte ${backdrop} studio backdrop.`;
  }
  if (!/deboss|spot-uv|screenprint|foil|matte|uncoated|laminate/i.test(next)) {
    next = `${next} Tactile matte finish with blind deboss.`;
  }
  if (!/no barcodes|no qr codes/i.test(next)) next = `${next} ${ANTI_GARBLE}`;
  if (brandName) {
    const escaped = brandName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = next.split(new RegExp(`\\b${escaped}\\b`, "gi"));
    if (parts.length > 2) next = `${parts[0]}${brandName}${parts.slice(1).join(" ")}`;
  }
  return normalisePrompt(next);
}

export async function collateralArtDirector(input: {
  kind: CollateralKind;
  dna: BrandDNA;
  dossier: ResearchDossier;
  brandName: string;
  industry: string;
  products: string;
  market: string;
  logoConstruction?: string;
  /** Industry-specific object from Brand DNA's adaptive collateral plan. */
  planItem?: AdaptiveCollateralItem;
  /** True when the locked logo bytes are attached to the render. */
  hasLockedLogoReference?: boolean;
  instructions?: string;
  feedback?: string[];
  lessons?: string;
  differentiation?: string;
  competitorCliches?: string[];
  competitors?: string[];
}, deps: { client?: GeminiClient } = {}): Promise<{ concept: CollateralAsset; prompt: string; model: string }> {
  const client = deps.client ?? new GeminiClient();
  const skills = [await loadSkills(SKILLS), input.lessons].filter(Boolean).join("\n");
  const meta = input.planItem
    ? { label: input.planItem.label, brief: `${input.planItem.artDirection} ${input.planItem.category} object, ${input.planItem.aspectRatio} crop.` }
    : META[input.kind as LegacyCollateralKind] ?? {
        label: input.kind.replace(/-/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase()),
        brief: `A category-correct ${input.kind.replace(/-/g, " ")} for the brand's exact industry.`,
      };
  const logoMandate = input.hasLockedLogoReference ? [LOCKED_LOGO_MANDATE] : [];
  const structuredBrief = renderBrief(buildImageBrief({
    brandName: input.brandName,
    industry: input.industry,
    products: input.products,
    market: input.market,
    dna: input.dna,
    application: meta.label,
    aspectRatio: input.planItem?.aspectRatio ?? (input.kind === "storefront" ? "16:9" : "4:5"),
    construction: input.planItem?.artDirection,
    hasLogoReference: input.hasLockedLogoReference,
  }));
  const context = collateralL1({
    brandName: input.brandName,
    industry: input.industry,
    products: input.products,
    market: input.market,
    dna: input.dna,
    dossier: input.dossier,
    deliverable: meta.label,
    brief: `${meta.brief} ${physicalBrief(input.kind, input.industry, input.products, input.market)} ${logoMandate.join(" ")}`.trim(),
    ...(input.feedback ? { feedback: input.feedback } : {}),
    ...(input.instructions ? { instructions: input.instructions } : {}),
    ...(input.lessons ? { lessons: input.lessons } : {}),
    ...(input.differentiation ? { differentiation: input.differentiation } : {}),
    ...(input.competitorCliches ? { competitorCliches: input.competitorCliches } : {}),
    ...(input.competitors ? { competitors: input.competitors } : {}),
  });

  const conceptResult = await client.json<unknown>({
    name: `collateral-craft-${input.kind}`,
    system: "You are a Collateral Art Director at a top agency. Choose the authentic physical form for the exact industry and products. Use only the locked Brand DNA. Return JSON only.",
    schema: SCHEMA,
    temperature: 0.65,
    prompt: [skills, STUDIO_RULES, ...logoMandate, context, "Return exactly one concept with concrete physical construction, 2-3 object hexes and one studio backdrop hex."].join("\n"),
    parse: (raw) => {
      const row = asRecord(raw);
      const list = Array.isArray(row?.concepts) ? row.concepts : [];
      const entry = asRecord(list[0]);
      if (!entry) return null;
      const conceptName = str(entry.conceptName, 100);
      const rationale = str(entry.rationale, 500);
      const construction = str(entry.construction, 600);
      return conceptName.length >= 3 && rationale.length >= 20 && construction.length >= 30 ? { concepts: [{ ...entry, conceptName, rationale, construction }] } : null;
    },
  });
  const craftRow = asRecord((conceptResult.value as { concepts: unknown[] }).concepts[0])!;
  const conceptName = str(craftRow.conceptName, 100);
  const rationale = str(craftRow.rationale, 500);
  const construction = str(craftRow.construction, 600);

  const promptResult = await client.json<unknown>({
    name: `collateral-prompt-${input.kind}`,
    system: `You write model-calibrated image prompts for real commercial packaging. One dense paragraph, exact authentic substrate, 2-3 Brand DNA object hexes, one Brand DNA studio backdrop, clean bold mark only. No strategy language. Return JSON only. ${logoMandate.join(" ")}`.trim(),
    schema: PROMPT_SCHEMA,
    temperature: 0.6,
    prompt: [
      skills,
      STUDIO_RULES,
      structuredBrief,
      ...logoMandate,
      context,
      `CONCEPT: ${conceptName}. ${rationale} Construction: ${construction}.`,
      `STUDIO BACKDROP HEX (from Brand DNA, mandatory): ${backdropHex(input.dna)}.`,
      `Write one 55-95 word prompt: the real category object, authentic substrate and finish, exact 2-3 object hexes, supergraphic placement, one crisp mark and at most one clean bold brand name, exact camera framing, directional key light and grounded contact shadow. ${ANTI_GARBLE}`,
    ].join("\n"),
    parse: (raw) => (asRecord(raw) ? raw : null),
  });
  const promptRow = asRecord((promptResult.value as { prompts: unknown[] }).prompts[0]);
  if (!promptRow) throw new BrandingError("error", "The collateral director returned no usable prompt.", 502);

  const critique: LogoCritique = {
    technique: "modular-emblem",
    approved: false,
    score: 0,
    issues: ["Awaiting Creative Director verdict."],
    model: "collateral-director",
    source: "fallback",
  };
  return {
    concept: {
      id: `col_${input.kind}`,
      kind: input.kind,
      label: meta.label,
      conceptName,
      rationale,
      construction,
      prompt: "",
      negativePrompt: "",
      critique,
      asset: null,
      status: "ok",
      versions: [],
      createdAt: new Date().toISOString(),
    },
    prompt: cleanCollateralPrompt(str(promptRow.prompt, 1800), input.dna, input.brandName),
    model: promptResult.model,
  };
}

export function collateralKinds(): CollateralKind[] {
  return [...KINDS];
}
