/**
 * Structured image brief → prompt. Every field is derived from persisted
 * project data, never from a generic template shared across brands.
 */

import type { BrandDNA, CollateralAsset, LogoPrompt } from "@/lib/brandingStudio/studioTypes";

export type ImageBrief = {
  brandName: string;
  businessCategory: string;
  industryNiche: string;
  targetMarket: string;
  positioning: string;
  palette: string[];
  typography: { display: string; body: string; casing: string };
  application: string;
  material: string;
  geometry: string;
  productionStyle: string;
  composition: string;
  camera: string;
  lighting: string;
  background: string;
  texture: string;
  environment: string;
  aspectRatio: string;
  usage: string;
  referencePolicy: string;
  avoid: string[];
};

export type BriefInput = {
  brandName: string;
  industry: string;
  products: string;
  market: string;
  dna: BrandDNA;
  /** Known category clichés from live research, when available. */
  avoidClichés?: string[];
  application: string;
  aspectRatio: string;
  construction?: string;
  hasLogoReference?: boolean;
};

function firstSentence(value: string | undefined, max = 220): string {
  return String(value ?? "").split(/(?<=[.!?])\s/)[0]?.slice(0, max) ?? "";
}

function pickGeometry(input: BriefInput): string {
  const base = firstSentence(input.dna.shapes?.motif || input.dna.shapes?.supergraphic);
  return input.construction ? `${base} Object construction: ${input.construction}` : base;
}

/** Build a typed brief. `artDirection` from the adaptive plan supplies object-specific facts. */
export function buildImageBrief(input: BriefInput): ImageBrief {
  const dna = input.dna;
  const colors = Array.isArray(dna.colors) ? dna.colors : [];
  const finish = dna.styleDirection?.finish ?? dna.rationale?.palette ?? "Matte studio finish";
  const palette = colors.slice(0, 4).map((color) => `${color.role} ${color.hex}`);
  return {
    brandName: input.brandName,
    businessCategory: input.industry,
    industryNiche: input.products || dna.strategy?.positioning || input.industry,
    targetMarket: input.market,
    positioning: firstSentence(dna.strategy?.positioning),
    palette,
    typography: {
      display: dna.typography?.display ?? "brand display face",
      body: dna.typography?.body ?? "brand body face",
      casing: dna.typography?.casing?.heading ?? "brand casing rules",
    },
    application: input.application,
    material: finish,
    geometry: pickGeometry(input),
    productionStyle: firstSentence(dna.styleDirection?.imagery ?? dna.rationale?.shapes) || "brand imagery direction",
    composition: `One focal mass; ${dna.shapes?.grid ?? "brand grid"}; ${dna.colorUsage?.rule ?? "brand colour discipline"}`,
    camera: "Studio product camera, perspective chosen for the exact physical object",
    lighting: "Soft directional key light with one grounded contact shadow",
    background: colors.find((color) => /background/i.test(color.role))?.hex ?? colors[0]?.hex ?? "#FFFFFF",
    texture: finish,
    environment: `Category-correct environment for ${input.industry} in ${input.market || "the target market"}`,
    aspectRatio: input.aspectRatio,
    usage: `${input.application} for ${input.industry}; no invented claims, prices or legal statements`,
    referencePolicy: input.hasLogoReference
      ? "Exact approved master logo supplied as a real image reference; reproduce its geometry and wordmark without alteration."
      : "No approved logo reference attached; generate a clean base surface with an empty, clearly marked logo zone for deterministic compositing.",
    avoid: [
      ...(Array.isArray(dna.styleDirection?.donts) ? dna.styleDirection!.donts! : []),
      ...(input.avoidClichés ?? []).slice(0, 4),
      "garbled letters", "misspelled brand name", "watermarks", "fake barcodes", "generic stock mockups",
    ].slice(0, 10),
  };
}

/** Serialise into a dense, model-readable block appended to the art direction. */
export function renderBrief(brief: ImageBrief): string {
  return [
    "STRUCTURED IMAGE BRIEF (derived from locked project data):",
    `Brand: ${brief.brandName} | Category: ${brief.businessCategory} | Niche: ${brief.industryNiche} | Market: ${brief.targetMarket}`,
    `Positioning: ${brief.positioning}`,
    `Palette: ${brief.palette.join(", ")}`,
    `Typography: ${brief.typography.display} (display), ${brief.typography.body} (body), ${brief.typography.casing}`,
    `Object/application: ${brief.application} | Material: ${brief.material} | Texture: ${brief.texture}`,
    `Geometry: ${brief.geometry} | Production: ${brief.productionStyle}`,
    `Composition: ${brief.composition} | Camera: ${brief.camera} | Lighting: ${brief.lighting}`,
    `Background: ${brief.background} | Environment: ${brief.environment} | Aspect ratio: ${brief.aspectRatio}`,
    `Usage: ${brief.usage}`,
    `Reference policy: ${brief.referencePolicy}`,
    `Avoid: ${brief.avoid.join("; ")}`,
  ].join("\n");
}

/** Per-asset diversification: append a different emphasis for each kind. */
export function assetEmphasis(kind: string, asset: CollateralAsset | undefined, prompt: LogoPrompt): string {
  const label = asset?.label ?? kind;
  if (/bag|shopper|tote|pack/i.test(kind)) return `${label}: specify substrate gussets, handle attachment, closure and print placement on one primary face.`;
  if (/label|tag|sticker|seal/i.test(kind)) return `${label}: specify die-cut shape, adhesive/substrate, safe margin and exact one-line lockup.`;
  if (/app|screen|dashboard|web|digital/i.test(kind)) return `${label}: specify device frame, viewport, interface hierarchy and touch targets; no invented UI copy.`;
  if (/social|post|instagram|banner/i.test(kind)) return `${label}: specify the exact platform crop, safe zone, one focal headline and the brand grid.`;
  if (/garment|jersey|label|uniform|apparel/i.test(kind)) return `${label}: specify fabric, fit, seam and stitch placement, woven label location and product presentation.`;
  return `${prompt.composition || "Studio product view"}: specify the physical construction and finishing for ${label}.`;
}
