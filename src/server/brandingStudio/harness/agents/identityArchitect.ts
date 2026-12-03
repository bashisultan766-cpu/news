/**
 * Sub-Agent 2 — Identity Architect.
 *
 * Acts as a senior brand director building a cohesive global identity system:
 * strategy-appropriate colour architecture, typography + verbal identity,
 * and proprietary shape / supergraphic language.
 */

import { randomUUID } from "node:crypto";
import type { BrandKit, BrandProfile } from "@/lib/brandingStudio/types";
import type { AgencyBrandKit, DesignMasterStyle, ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { STYLE_DIRECTIVES } from "@/lib/brandingStudio/harnessTypes";
import type {
  BrandDNA,
  BrandShapes,
  BrandStrategy,
  BrandTypography,
  ColorUsageRule,
  LogoConstruction,
} from "@/lib/brandingStudio/studioTypes";
import type { StrategyBible } from "@/lib/brandingStudio/types";
import { withProfileGuidance } from "@/server/industry/guidance";
import { buildKitPrompt, parseBrandKit } from "../../brandKit";
import { parseStrategyBible } from "./brandStrategist";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { asRecord, brandLine, pct, str } from "./agentUtils";

const SKILLS: SkillId[] = [
  "brand-color",
  "typography-voice",
  "supergraphics",
  "modern-2026",
  "logo-geometry",
];

const SYSTEM = [
  "You are the Identity Architect inside an agency-grade branding harness.",
  "You design complete, cohesive identity systems comparable to Telenor, Zong or Zoom:",
  "one signature colour, one type system, one proprietary shape language that repeats everywhere.",
  "Return one JSON object only. No markdown. No generic palette names.",
  "Every colour needs an exact hex and a concrete usage rule. Every shape must be drawable.",
].join(" ");

function parseRationale(raw: unknown): BrandDNA["rationale"] {
  const row = asRecord(raw) ?? {};
  const rationale = {
    palette: str(row.palette, 500),
    fonts: str(row.fonts, 500),
    shapes: str(row.shapes, 500),
    voice: str(row.voice, 500),
  };
  if (!rationale.palette || !rationale.shapes) {
    throw new BrandingError(
      "error",
      "The Identity Architect did not return a complete design rationale. No DNA was fabricated.",
      502,
    );
  }
  return rationale;
}

function parseColorUsage(raw: unknown): ColorUsageRule {
  const row = asRecord(raw) ?? {};
  const primaryShare = pct(row.primaryShare, 72);
  const secondaryShare = pct(row.secondaryShare, 22);
  const accentShare = pct(row.accentShare, 6);
  const total = primaryShare + secondaryShare + accentShare;
  // No universal house ratio: accept ANY model-chosen split that sums to 100.
  const normalised = total === 100
    ? { primaryShare, secondaryShare, accentShare }
    : { primaryShare: 72, secondaryShare: 22, accentShare: 6 };
  return {
    ...normalised,
    rule: str(row.rule, 600) ||
      `${normalised.primaryShare}% dominant field, ${normalised.secondaryShare}% structural secondary, ${normalised.accentShare}% accent — chosen for this brand's strategy, not a house default.`,
  };
}

function parseTypography(row: unknown, kit: BrandKit): BrandTypography {
  const value = asRecord(row) ?? {};
  const casingRaw = asRecord(value.casing) ?? {};
  const weightsRaw = asRecord(value.weights) ?? {};
  const fallback = kit.typographyRules;
  const weight = (input: unknown, preferred: number, fallbackWeight: number): number => {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? Math.max(100, Math.min(900, Math.round(parsed / 100) * 100)) : preferred || fallbackWeight;
  };
  return {
    display: kit.fonts.display,
    heading: kit.fonts.heading,
    body: kit.fonts.body,
    displayRules: str(value.displayRules, 400) || `Display: ${kit.fonts.display}, tight tracking, 0.92–1.0 leading, one per surface.`,
    bodyRules: str(value.bodyRules, 400) || `Body: ${kit.fonts.body}, 0 tracking, 1.5 leading, minimum 14 px.`,
    letteringCharacter: str(value.letteringCharacter, 400) ||
      "Custom letterform decisions: one purposeful cut, consistent terminal angle, optical kerning on diagonal pairs.",
    tone: str(value.tone, 300) || kit.voice.slice(0, 300),
    casing: {
      display: str(casingRaw.display, 180) || fallback?.displayCase || "ALL-CAPS with +12% wide tracking",
      heading: str(casingRaw.heading, 180) || fallback?.headingCase || "Title Case, tight optical kerning",
      body: str(casingRaw.body, 180) || fallback?.bodyCase || "Sentence case, normal tracking",
      tracking: str(casingRaw.tracking, 180) || fallback?.tracking || "Display +12%, heading +2%, body 0%",
    },
    weights: {
      display: weight(weightsRaw.display, fallback?.weights.display ?? 0, 700),
      heading: weight(weightsRaw.heading, fallback?.weights.heading ?? 0, 600),
      body: weight(weightsRaw.body, fallback?.weights.body ?? 0, 400),
    },
    hierarchy: str(value.hierarchy, 420) || fallback?.hierarchy || "Display 72/0.92, heading 36/1.05, body 16/1.5.",
  };
}

function parseLogoConstruction(row: unknown, kit: BrandKit): LogoConstruction {
  const value = asRecord(row) ?? {};
  const sizes = asRecord(value.minimumSizes) ?? {};
  const usage = asRecord(value.usage) ?? {};
  const fallback = kit.logoSpecs;
  return {
    shapePsychology: str(value.shapePsychology, 320) || fallback?.shapePsychology || "Geometric construction signals clarity and permanence.",
    clearSpace: str(value.clearSpace, 200) || fallback?.clearSpace || "1x mark height on all sides.",
    minimumSizes: {
      digital: str(sizes.digital, 120) || fallback?.minimumSizes.digital || "24 px height",
      print: str(sizes.print, 120) || fallback?.minimumSizes.print || "8 mm height",
    },
    usage: {
      dark: str(usage.dark, 240) || fallback?.usage.dark || "Use the light mark on dark surfaces.",
      light: str(usage.light, 240) || fallback?.usage.light || "Use the dark mark on light surfaces.",
      monochrome: str(usage.monochrome, 240) || fallback?.usage.monochrome || "Use the single-colour mark with no gradients.",
    },
  };
}

function parseShapes(row: unknown, kit: BrandKit): BrandShapes {
  const value = asRecord(row) ?? {};
  const base = kit.shapes;
  const motif = base?.motif ?? str(value.motif, 200);
  // Avoid "A proprietary The Flux-Bolt: ... device" when a motif already begins
  // with an article. The prompt asks Gemini for a real supergraphic, so this is
  // only a last-resort, grammatically clean fallback.
  const cleanMotif = motif.replace(/^(?:the|a|an)\s+/i, "");
  return {
    motif,
    geometry: base?.geometry ?? str(value.geometry, 200),
    corners: base?.corners ?? str(value.corners, 200),
    pattern: base?.pattern ?? str(value.pattern, 200),
    usage: base?.usage ?? str(value.usage, 400),
    supergraphic: str(value.supergraphic, 500) ||
      `A proprietary supergraphic derived from ${cleanMotif || "the mark"}, repeatable across packaging, social and signage.`,
    grid: str(value.grid, 400) || "8 pt base module; 64 pt macro module; all crops snap to the module.",
  };
}

function parseExtras(row: Record<string, unknown>, kit: BrandKit) {
  const style = asRecord(row.styleDirection) ?? {};
  const kitRow = asRecord(row.kitApplications) ?? {};
  return {
    styleDirection: {
      finish: str(style.finish, 200) || "Matte, uncoated stock with precise flat colour.",
      mood: str(style.mood, 120) || "Confident, restrained, tactile.",
      imagery: str(style.imagery, 300) || "Clean studio compositions with one focal mass and generous negative space.",
      dos: Array.isArray(style.dos) ? style.dos.map((item) => str(item, 200)).filter(Boolean).slice(0, 6) : ["Keep one focal idea per surface.", "Use exact palette hexes only."],
      donts: Array.isArray(style.donts) ? style.donts.map((item) => str(item, 200)).filter(Boolean).slice(0, 6) : ["No gradients, bevels or glow.", "No decorative clip-art or stock imagery."],
    },
    kitApplications: {
      deliverables: Array.isArray(kitRow.deliverables) ? kitRow.deliverables.map((item) => str(item, 160)).filter(Boolean).slice(0, 10) : ["Brand guidelines sheet", "Logo suite", "Business card", "Stationery set"],
      applications: Array.isArray(kitRow.applications) ? kitRow.applications.map((item) => str(item, 160)).filter(Boolean).slice(0, 12) : ["Packaging", "Product labels", "Merchandise", "Digital avatars"],
    },
  };
}

export function parseIdentity(
  raw: unknown,
  profile: BrandProfile,
  dossier: ResearchDossier,
  strategy: BrandStrategy,
  style: DesignMasterStyle,
  model: string,
  strategyBible?: StrategyBible,
): AgencyBrandKit {
  const row = asRecord(raw);
  if (!row) throw new BrandingError("error", "The Identity Architect returned no JSON.", 502);
  let kit: BrandKit;
  try {
    kit = parseBrandKit(row, profile, model);
  } catch (error) {
    throw new BrandingError(
      "error",
      error instanceof Error
        ? `The Identity Architect returned an invalid system: ${error.message}`
        : "The Identity Architect returned an invalid system.",
      502,
    );
  }
  const rationale = parseRationale(row.rationale);
  const dna: BrandDNA = {
    id: `dna_${randomUUID()}`,
    strategy,
    colors: kit.palette,
    colorUsage: parseColorUsage(row.colorUsage),
    typography: parseTypography(row.typography, kit),
    shapes: parseShapes(row.shapes, kit),
    logoConstruction: parseLogoConstruction(row.logoConstruction, kit),
    voice: kit.voice,
    rationale,
    ...parseExtras(row, kit),
    strategyBible: strategyBible ?? parseStrategyBible(undefined, strategy, dossier, profile),
    colorSystem: kit.colorSystem,
    typographySystem: kit.typographySystem,
    imageryDirection: kit.imageryDirection,
    adaptiveCollateralPlan: kit.adaptiveCollateralPlan,
    model,
    createdAt: new Date().toISOString(),
  };
  return { kit, dossierId: dossier.id, rationale, model, dna };
}

export function buildIdentityPrompt(input: {
  profile: BrandProfile;
  dossier: ResearchDossier;
  strategy: BrandStrategy;
  style: DesignMasterStyle;
  instructions: string;
  skills: string;
  differentiation?: string;
  industryIntel?: string;
}): string {
  const dossierJson = JSON.stringify({
    category: input.dossier.category,
    audienceInsights: input.dossier.audienceInsights,
    keywordThemes: input.dossier.keywordThemes,
    visualSignals: input.dossier.visualSignals,
    competitorNames: input.dossier.competitorNames,
    positioningGaps: input.dossier.positioningGaps,
    symbolStory: input.dossier.symbolStory,
  });
  return [
    input.skills,
    ...(input.differentiation ? [input.differentiation] : []),
    ...(input.industryIntel ? [`INDUSTRY INTELLIGENCE (live findings first, assumptions marked):\n${input.industryIntel}`] : []),
    buildKitPrompt(input.profile),
    "In ADDITION to the kit shape above, include these top-level fields:",
    `{
  "colorUsage":{"primaryShare":<a strategy-appropriate split>,"secondaryShare":<...>,"accentShare":<...>,"rule":"proportions justified by THIS brand's strategy"},
  "typography":{"displayRules":"...","bodyRules":"...","letteringCharacter":"...","tone":"...","casing":{"display":"ALL-CAPS +12% tracking","heading":"Title Case","body":"sentence case","tracking":"exact % per level"},"weights":{"display":700,"heading":600,"body":400},"hierarchy":"exact size/leading scale"},
  "shapes":{"motif":"...","geometry":"...","corners":"...","pattern":"...","usage":"...","supergraphic":"how the device fills a billboard and crops into an avatar","grid":"module and proportion rules"},
  "logoConstruction":{"shapePsychology":"why this geometry","clearSpace":"1x mark height","minimumSizes":{"digital":"24 px","print":"8 mm"},"usage":{"dark":"...","light":"...","monochrome":"..."}},
  "rationale":{"palette":"why these hexes","fonts":"why this hierarchy","shapes":"why these shapes","voice":"why this voice"},
  "styleDirection":{"finish":"...","mood":"...","imagery":"...","dos":["..."],"donts":["..."]},
  "kitApplications":{"deliverables":["..."],"applications":["packaging, labels, merchandise, stationery and digital avatars tailored to the brief"]},
  "colorSystem":{"swatches":[{"name":"...","role":"Primary|Secondary|Accent|Background|Dark|Highlight","hex":"#RRGGBB","usage":["use here","avoid here"],"emotionalFeel":"one feeling"}],"colorDonts":["4-6 concrete rules"]},
  "typographySystem":{"primaryFont":{"name":"...","category":"serif|sans|mono","rationale":"...","recommendedWeights":["400","700"]},"secondaryFont":{...},"accentFont":{...},"typeScale":[{"level":"H1|...|Caption","font":"...","weight":"700","sizePx":72,"sizePt":54}],"headlineTreatments":["..."]},
  "imageryDirection":{"categories":[{"title":"Portrait / Subject","doGuideline":"...","dontGuideline":"..."},{"title":"Product Photography","doGuideline":"...","dontGuideline":"..."},{"title":"Interior / Environment","doGuideline":"...","dontGuideline":"..."},{"title":"Social Media Aesthetic","doGuideline":"...","dontGuideline":"..."},{"title":"Texture & Material","doGuideline":"...","dontGuideline":"..."}]},
  "adaptiveCollateralPlan":[{"kind":"kebab-case-object","label":"...","category":"packaging|stationery|uniform|environment","aspectRatio":"1:1|4:5|16:9","artDirection":"industry-specific direction"}]
}`,
    "RGB, CMYK, HSB and extended tonal shades are computed by the server from exact hexes — never invent those numbers.",
    "Return 8-10 collateral objects named for the real objects this industry sells; no generic box or poster filler.",
    `DESIGN MASTER STYLE: ${input.style}. ${STYLE_DIRECTIVES[input.style]}`,
    "The signature colour must be ownable and psychologically aligned with the category.",
    "The supergraphic must be derived from the logo geometry, not a generic blob or wave.",
    `STRATEGY: ${JSON.stringify(input.strategy)}`,
    `RESEARCH: ${dossierJson}`,
    input.instructions
      ? `USER TRAINING RULES (persistent for this chat, obey them): ${input.instructions}`
      : "No extra training rules.",
    brandLine(input.profile),
  ].join("\n");
}

export async function identityArchitect(
  input: {
    profile: BrandProfile;
    dossier: ResearchDossier;
    strategy: BrandStrategy;
    /** Carried from the Brand Strategist so the DNA keeps the full strategy bible. */
    strategyBible?: StrategyBible;
    style?: DesignMasterStyle;
    instructions?: string;
    /** Constraints from saved brands so no two projects share a house style. */
    differentiation?: string;
    /** Verified research and assumptions from the industry intelligence engine. */
    industryIntel?: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<AgencyBrandKit & { model: string }> {
  const client = deps.client ?? new GeminiClient();
  const style = input.style ?? "Swiss Minimalist";
  const skills = await loadSkills(SKILLS);
  const result = await client.json<unknown>({
    name: "identity-system",
    system: SYSTEM,
    // No responseSchema: flash-lite stalls on deeply nested Brand Bible schemas.
    // responseMimeType + the explicit JSON prompt + parseIdentity() are enough,
    // and parseIdentity() validates every field with deterministic fallbacks.
    maxOutputTokens: 8192,
    prompt: withProfileGuidance(buildIdentityPrompt({
      profile: input.profile,
      dossier: input.dossier,
      strategy: input.strategy,
      style,
      instructions: input.instructions ?? "",
      skills,
      differentiation: input.differentiation,
      industryIntel: input.industryIntel,
    }), input.profile, "identity"),
    temperature: 0.5,
    parse: (raw) => (asRecord(raw) ? raw : null),
  });
  const parsed = parseIdentity(
    result.value,
    input.profile,
    input.dossier,
    input.strategy,
    style,
    result.model,
    input.strategyBible,
  );
  return { ...parsed, model: result.model };
}
