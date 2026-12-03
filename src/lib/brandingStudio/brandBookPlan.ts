/**
 * Adaptive editorial plan for the Brand Book. Sections exist only when the
 * project contains real content for them; the document length follows scope.
 */

import type { ChatBrand } from "./studioTypes";

export type BookSectionId =
  | "cover"
  | "strategy"
  | "audience"
  | "logo"
  | "colour"
  | "toolkit"
  | "applications"
  | "social"
  | "governance";

export type BookSection = { id: BookSectionId; label: string; reason: string };

export type BrandBookPlan = {
  sections: BookSection[];
  orientation: "portrait" | "landscape";
  reasons: string[];
  validatedAssets: number;
  failedAssets: number;
  warnings: string[];
};

export function planBrandBook(brand: ChatBrand): BrandBookPlan {
  const dna = brand.dna;
  const logos = (brand.logos ?? []).filter((item) => item.status === "ok" && item.asset);
  const collateral = (brand.collateral ?? []).filter((item) => item.status === "ok" && item.asset);
  const failedAssets = (brand.collateral ?? []).filter((item) => item.status !== "ok").length +
    (brand.logos ?? []).filter((item) => item.status !== "ok").length;
  const sections: BookSection[] = [
    { id: "cover", label: "Cover", reason: "Brand name and approved master mark." },
  ];
  const reasons: string[] = [];
  if (dna.strategyBible || dna.strategy?.positioning) {
    sections.push({ id: "strategy", label: "Strategy & research", reason: "Strategic foundation and researched positioning are present." });
    reasons.push("Strategy included because research and positioning were completed.");
  }
  if (dna.strategy?.audience || dna.strategyBible?.targetAudience) {
    sections.push({ id: "audience", label: "Audience & voice", reason: "Audience and verbal identity are defined." });
  }
  if (logos.length > 0) {
    sections.push({ id: "logo", label: "Logo system", reason: `${logos.length} validated logo concepts available.` });
  }
  if (dna.colors?.length || dna.typography?.display) {
    sections.push({ id: "colour", label: "Colour & type", reason: "Locked palette and typography are available." });
  }
  if (dna.imageryDirection || dna.shapes?.pattern) {
    sections.push({ id: "toolkit", label: "Design toolkit", reason: "Imagery direction and graphic assets are defined." });
  }
  if (collateral.length > 0) {
    sections.push({ id: "applications", label: "Applications & packaging", reason: `${collateral.length} validated industry applications available.` });
    reasons.push(`Applications section sized to ${collateral.length} real deliverables — no empty category pages.`);
  }
  if (brand.socialPosts?.some((post) => post.asset && post.status === "ok")) {
    sections.push({ id: "social", label: "Social system", reason: "Validated social campaign assets are available." });
  }
  if (brand.lockedLogoId || logos.length > 0) {
    sections.push({ id: "governance", label: "Usage & governance", reason: "Approved mark requires usage rules." });
  }
  const text = `${brand.profile.industry} ${brand.profile.description} ${dna.strategy.positioning}`.toLowerCase();
  const portrait = /saas|software|health|clinic|dental|technology|app\b/.test(text);
  return {
    sections,
    orientation: portrait ? "portrait" : "landscape",
    reasons,
    validatedAssets: logos.length + collateral.length,
    failedAssets,
    warnings: failedAssets > 0
      ? [`${failedAssets} failed asset(s) are excluded from the Brand Book and remain visibly marked FAILED in the workspace.`]
      : [],
  };
}
