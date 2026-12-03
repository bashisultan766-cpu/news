/**
 * Turn a deterministic industry classification into bounded prompt guidance.
 *
 * The guidance is appended to existing agent prompts: it never replaces the
 * harness, never claims live research it did not perform, and never forces a
 * universal palette or logo style.
 */

import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { MarketResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import {
  classifyIndustry,
  type IndustryClassification,
  type IndustryInput,
} from "./classify";

export type GuidanceStage = "research" | "strategy" | "identity" | "naming" | "logo";

const STAGE_LINE: Record<GuidanceStage, string> = {
  research: "INDUSTRY RESEARCH PLAN: use these queries with live sources when available; tag unverified findings as hypotheses.",
  strategy: "INDUSTRY STRATEGY GUARDRAILS: every strategic claim must fit this niche and its market.",
  identity: "INDUSTRY DESIGN GUARDRAILS: do not copy these clichés; follow the visual and type guidance where it fits the brief.",
  naming: "INDUSTRY NAMING TERRITORIES: explore these associations without producing ten minor variants of one name.",
  logo: "INDUSTRY LOGO GUARDRAILS: explore relevant symbol territory and avoid the listed clichés.",
};

export function industryInputFromProfile(profile: BrandProfile): IndustryInput {
  return {
    industry: profile.industry,
    description: profile.description,
    products: profile.products,
    audience: profile.audience,
    market: profile.market,
  };
}

export function classifyFromProfile(profile: BrandProfile): IndustryClassification {
  return classifyIndustry(industryInputFromProfile(profile));
}

export function buildIndustryBlock(
  classification: IndustryClassification,
  stage: GuidanceStage,
  maxChars = 2200,
): string {
  const { profile, confidence, evidence, needsConfirmation, clarifyingQuestion } = classification;
  const lines = [
    STAGE_LINE[stage],
    `INFERRED INDUSTRY: ${profile.label} (${profile.parent} / ${profile.niche}).`,
    `CLASSIFICATION CONFIDENCE: ${confidence.toFixed(2)}. ${evidence.join(" ")}`,
    `SUBCATEGORIES TO DISTINGUISH: ${profile.subcategories.slice(0, 8).join(" | ") || "unspecified"}.`,
    `BUSINESS MODELS: ${profile.businessModels.slice(0, 5).join(" | ") || "unspecified"}.`,
    `CUSTOMER MOTIVATIONS: ${profile.audienceMotivations.slice(0, 6).join(" | ")}.`,
    `VISUAL CODES: ${profile.visualCodes.slice(0, 6).join(" | ")}.`,
    `BAN THESE CLICHÉS: ${profile.clichesToAvoid.slice(0, 6).join(" | ")}.`,
    `COLOUR GUIDANCE: ${profile.paletteGuidance}`,
    `TYPOGRAPHY GUIDANCE: ${profile.typographyGuidance}`,
    `REGULATORY / CLAIM LIMITS: ${profile.regulatoryNotes.slice(0, 4).join(" | ") || "none identified"}.`,
  ];
  if (stage === "research") {
    lines.push(`LIVE RESEARCH QUERIES: ${profile.researchQueries.slice(0, 6).join(" | ")}.`);
  }
  if (stage === "strategy") {
    lines.push(`RELEVANT APPLICATIONS: ${profile.applications.slice(0, 8).join(" | ")}.`);
    lines.push("Distinguish verified company facts from proposed strategy; never claim trademark or legal clearance.");
  }
  if (stage === "naming") {
    lines.push(`NAMING TERRITORIES: ${profile.namingTerritories.slice(0, 6).join(" | ")}.`);
  }
  if (stage === "identity" || stage === "logo") {
    lines.push(`RELEVANT APPLICATIONS: ${profile.applications.slice(0, 10).join(" | ")}.`);
  }
  if (needsConfirmation && clarifyingQuestion) {
    lines.push(`LOW-CONFIDENCE INDUSTRY — keep this assumption explicit: ${clarifyingQuestion}`);
  }
  return lines.join("\n").slice(0, maxChars);
}

/**
 * Turn live market research into a bounded design brief. Verified findings are
 * labelled separately from model-derived assumptions so the architect never
 * presents a hypothesis as a competitor fact.
 */
export function buildIndustryIntel(dossier: MarketResearchDossier | undefined, profile: BrandProfile): string {
  const classification = classifyFromProfile(profile);
  if (!dossier) return `${buildIndustryBlock(classification, "identity")}\nVERIFIED FINDINGS: none available — treat all direction as provisional.`;
  const verified = dossier.competitorLandscape.filter((item) => item.source === "live-web");
  const inferred = dossier.competitorLandscape.filter((item) => item.source !== "live-web");
  const lines = [
    `INFERRED INDUSTRY: ${classification.profile.label} / ${classification.profile.niche}.`,
    `PRIMARY INDUSTRY: ${dossier.industry}. SUBCATEGORY: ${classification.profile.subcategories.slice(0, 5).join(" | ") || "unspecified"}.`,
    `COMMERCIAL NICHE: ${dossier.products || profile.products || "not specified"}.`,
    `BUSINESS MODEL: ${classification.profile.businessModels.slice(0, 4).join(" | ") || "unspecified"}.`,
    `CUSTOMER TYPE: ${dossier.audience || profile.audience || "unspecified"}.`,
    `TARGET MARKET: ${dossier.market || profile.market || "unspecified"}.`,
    `VERIFIED COMPETITORS (live sources): ${verified.length ? verified.map((item) => `${item.name} — ${item.positioning}${item.url ? ` (${item.url})` : ""}`).join(" | ") : "none verified"}.`,
    `ASSUMED / INFERRED COMPETITORS (not facts): ${inferred.length ? inferred.map((item) => item.name).join(", ") : "none"}.`,
    `VISUAL TRENDS: ${dossier.visualTrends.map((item) => `${item.trend} [${item.source}]`).join(" | ") || "none"}.`,
    `CLICHÉS TO AVOID: ${dossier.clichesToAvoid.map((item) => item.cliche).join(" | ") || "none"}.`,
    `DIFFERENTIATION: ${dossier.differentiation || "not established"}.`,
    `PURCHASING MOTIVATIONS: ${classification.profile.audienceMotivations.slice(0, 5).join(" | ")}.`,
    `REGIONAL CONTEXT: ${profile.market || "global"}.`,
    `CAVEAT: ${dossier.caveat || "Research is partial; do not invent competitor facts."}`,
  ];
  return lines.join("\n").slice(0, 3200);
}

/** Append industry intelligence to an existing prompt without changing it. */
export function withIndustryGuidance(
  prompt: string,
  input: IndustryInput,
  stage: GuidanceStage = "strategy",
): string {
  const classification = classifyIndustry(input);
  return `${prompt}\n\n${buildIndustryBlock(classification, stage)}`;
}

/** Compact industry block for the learning channel passed to logo lanes. */
export function industryLessons(industry: string, description?: string): string {
  return buildIndustryBlock(classifyIndustry({ industry, description }), "logo", 1000);
}

/** Append guidance from a BrandProfile directly. */
export function withProfileGuidance(
  prompt: string,
  profile: BrandProfile,
  stage: GuidanceStage = "strategy",
): string {
  return withIndustryGuidance(prompt, industryInputFromProfile(profile), stage);
}
