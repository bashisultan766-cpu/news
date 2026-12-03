/**
 * Sub-Agent 1 — Brand Strategist.
 *
 * Investigates the brand from every strategic angle before any visual decision:
 * category truth, archetype, audience jobs, emotional triggers, competitor
 * clichés to avoid and original visual metaphors.
 */

import { randomUUID } from "node:crypto";
import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { MarketResearchDossier, ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { BrandStrategy } from "@/lib/brandingStudio/studioTypes";
import type {
  CoreValue,
  StrategyBible,
  VoiceCharacteristic,
  VoiceExample,
} from "@/lib/brandingStudio/types";
import { withProfileGuidance } from "@/server/industry/guidance";
import { BrandingError } from "../../errors";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { asRecord, brandLine, list, str, arrSchema, objSchema, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["brand-strategy", "modern-2026", "brand-color"];

const SYSTEM = [
  "You are the Brand Strategist inside an agency-grade branding harness.",
  "You think like a partner at Pentagram and a category strategist at Wieden+Kennedy.",
  "Return one JSON object only. No markdown, no prose outside JSON.",
  "Every statement must be specific to THIS brand. Never write generic filler.",
  "Competitor clichés must name the real visual territory to avoid, not abstract warnings.",
].join(" ");

const sourceTag = (source: string): "live-grounded" | "model-derived" =>
  source === "live-web" ? "live-grounded" : "model-derived";

const CAVEAT = "Preliminary, model-derived strategy and research — not legal clearance.";

const STRATEGY_SCHEMA = objSchema("Brand strategy and visual research dossier", {
  category: strSchema("Category truth"),
  archetype: strSchema("One primary archetype"),
  archetypeRationale: strSchema("Why this archetype is inevitable"),
  positioning: strSchema("For [audience] who [need], brand is the [category] that [promise], because [proof]."),
  audience: strSchema("One precise audience sentence"),
  emotionalTriggers: arrSchema("5-6 concrete triggers", strSchema("Trigger")),
  clichesToAvoid: arrSchema("Real competitor visual clichés to ban", strSchema("Cliché")),
  visualMetaphors: arrSchema("5-6 drawable metaphors", strSchema("Metaphor")),
  brandStory: strSchema("3-4 sentences"),
  pillars: arrSchema("4-6 short pillars", strSchema("Pillar")),
  tone: strSchema("One sentence"),
  audienceInsights: arrSchema("4-6 insights", strSchema("Insight")),
  keywordThemes: arrSchema("5-8 themes", strSchema("Theme")),
  visualSignals: arrSchema("5-8 drawable shapes/angles/motifs", strSchema("Signal")),
  competitorNames: arrSchema("Real well-known category competitors", strSchema("Competitor")),
  positioningGaps: arrSchema("4-6 empty territories", strSchema("Gap")),
  symbolStory: strSchema("At least 60 words on how name and promise become one mark"),
  strategyBible: objSchema("Concise, editorial agency-grade strategy bible", {
    brandStory: strSchema("3-4 tight editorial sentences, specific to this brand"),
    vision: strSchema("One ambitious, concrete future state"),
    mission: strSchema("One sentence on what the brand does now, for whom"),
    purpose: strSchema("Why the brand exists beyond profit"),
    manifestoQuote: strSchema("One ownable quote in the brand's voice"),
    coreValues: arrSchema("4-6 values, each with a concrete behavioural description", objSchema("Core value", {
      title: strSchema("Two to four word value"),
      description: strSchema("How this value changes a real decision"),
    })),
    brandPersonality: arrSchema("6-8 precise personality traits", strSchema("Trait")),
    emotionalFeeling: arrSchema("5-6 feelings the brand should evoke", strSchema("Feeling")),
    brandKeywords: arrSchema("8-12 searchable, category-specific keywords", strSchema("Keyword")),
    targetAudience: objSchema("Audience definition", {
      primary: strSchema("Primary audience, specific and on-category"),
      secondary: strSchema("Secondary audience, or empty"),
      lifestyle: arrSchema("3-5 lifestyle signals", strSchema("Signal")),
      needs: arrSchema("3-5 unmet needs or jobs", strSchema("Need")),
    }),
    brandVoice: objSchema("Verbal identity", {
      summary: strSchema("Two or three sentences"),
      characteristics: arrSchema("3-5 voice traits with concrete rules", objSchema("Voice characteristic", {
        trait: strSchema("Trait"), description: strSchema("Rule"),
      })),
      examples: arrSchema("3-5 before/after rewrites", objSchema("Voice example", {
        insteadOf: strSchema("Generic phrase to avoid"), say: strSchema("On-brand rewrite"),
      })),
    }),
    visualPositioning: strSchema("One sentence placing the brand visually in its category"),
  }),
});

export type StrategistResult = {
  profile: BrandProfile;
  dossier: ResearchDossier;
  strategy: BrandStrategy;
  strategyBible: StrategyBible;
};

function biblePairs(value: unknown, max: number): CoreValue[] {
  if (!Array.isArray(value)) return [];
  const out: CoreValue[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) continue;
    const title = str(row.title, 80);
    const description = str(row.description, 320);
    if (!title || !description) continue;
    out.push({ title, description });
    if (out.length >= max) break;
  }
  return out;
}

function voiceCharacteristics(value: unknown, max: number): VoiceCharacteristic[] {
  if (!Array.isArray(value)) return [];
  const out: VoiceCharacteristic[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) continue;
    const trait = str(row.trait, 80);
    const description = str(row.description, 320);
    if (!trait || !description) continue;
    out.push({ trait, description });
    if (out.length >= max) break;
  }
  return out;
}

function voiceExamples(value: unknown, max: number): VoiceExample[] {
  if (!Array.isArray(value)) return [];
  const out: VoiceExample[] = [];
  for (const item of value) {
    const row = asRecord(item);
    if (!row) continue;
    const insteadOf = str(row.insteadOf, 240);
    const say = str(row.say, 240);
    if (!insteadOf || !say) continue;
    out.push({ insteadOf, say });
    if (out.length >= max) break;
  }
  return out;
}

/** Derive a coherent bible from model-authored strategy when the field is absent. */
function bibleFallback(
  strategy: BrandStrategy,
  dossier: ResearchDossier,
  profile: BrandProfile,
): StrategyBible {
  // Partial strategy objects are legitimate: older callers and saved brands
  // may carry only positioning. Never crash or invent facts on that path.
  const text = (value: unknown): string => (typeof value === "string" ? value : "");
  const items = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const clean = (value: string): string => value.replace(/[.。]+$/, "");
  const story = text(strategy.brandStory) || text(strategy.positioning);
  const positioning = text(strategy.positioning);
  const audience = text(strategy.audience);
  const archetype = text(strategy.archetype);
  const tone = text(strategy.tone);
  const pillars = items(strategy.pillars);
  const triggers = items(strategy.emotionalTriggers);
  const metaphors = items(strategy.visualMetaphors);
  const cliches = items(strategy.clichesToAvoid);
  const candidates: CoreValue[] = [
    ...pillars.map((pillar) => ({
      title: pillar.slice(0, 80),
      description: `${pillar} governs every ${profile.industry || "category"} decision.`.slice(0, 320),
    })),
    { title: archetype.slice(0, 80) || "Character", description: (text(strategy.archetypeRationale) || positioning).slice(0, 320) },
    { title: tone.slice(0, 80) || "Voice", description: (tone || positioning).slice(0, 320) },
    { title: "Audience first", description: (audience || `${profile.name} decisions start with the audience.`).slice(0, 320) },
  ];
  const values: CoreValue[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = candidate.title.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    values.push(candidate);
    if (values.length >= 4) break;
  }
  const firstSentence = story.split(". ")[0] || story;
  return {
    brandStory: story,
    vision: `Make ${profile.name} the ${clean(archetype) || "reference"} choice for ${clean(audience) || "its audience"}.`.slice(0, 400),
    mission: positioning || story,
    purpose: `Give ${clean(audience) || "people"} a choice built on ${pillars.slice(0, 3).join(", ") || clean(archetype) || "exact craft"}.`.slice(0, 400),
    manifestoQuote: `“${clean(firstSentence)}.”`.slice(0, 300),
    coreValues: values,
    brandPersonality: list([archetype, ...triggers, tone], 8, 80),
    emotionalFeeling: list(triggers, 6, 80),
    brandKeywords: list(
      [...items(dossier.keywordThemes), ...metaphors, ...pillars, profile.industry, profile.products ?? ""],
      12,
      80,
    ),
    targetAudience: {
      primary: audience || positioning,
      lifestyle: list(items(dossier.audienceInsights), 5, 160),
      needs: list(triggers, 5, 160),
    },
    brandVoice: {
      summary: tone || positioning || story,
      characteristics: [{ trait: archetype || "Direct", description: (tone || positioning).slice(0, 320) }],
      examples: cliches.slice(0, 5).map((cliche) => ({ insteadOf: cliche, say: positioning.slice(0, 240) })),
    },
    visualPositioning: `${positioning || story} Visually owned by ${metaphors.slice(0, 3).join(", ") || clean(archetype) || "the mark"}.`.slice(0, 500),
  };
}

/** Model-authored copy wins; every fallback is derived from returned strategy data. */
export function parseStrategyBible(
  raw: unknown,
  strategy: BrandStrategy,
  dossier: ResearchDossier,
  profile: BrandProfile,
): StrategyBible {
  const row = asRecord(raw);
  const fallback = bibleFallback(strategy, dossier, profile);
  if (!row) return fallback;
  const audience = asRecord(row.targetAudience) ?? {};
  const voice = asRecord(row.brandVoice) ?? {};
  const coreValues = biblePairs(row.coreValues, 6);
  const personality = list(row.brandPersonality, 8, 80);
  const feelings = list(row.emotionalFeeling, 6, 80);
  const keywords = list(row.brandKeywords, 12, 80);
  const characteristics = voiceCharacteristics(voice.characteristics, 5);
  const examples = voiceExamples(voice.examples, 5);
  const lifestyle = list(audience.lifestyle, 5, 160);
  const needs = list(audience.needs, 5, 160);
  const secondary = str(audience.secondary, 300);
  return {
    brandStory: str(row.brandStory, 1400) || fallback.brandStory,
    vision: str(row.vision, 400) || fallback.vision,
    mission: str(row.mission, 400) || fallback.mission,
    purpose: str(row.purpose, 400) || fallback.purpose,
    manifestoQuote: str(row.manifestoQuote, 300) || fallback.manifestoQuote,
    coreValues: coreValues.length >= 4 ? coreValues : fallback.coreValues,
    brandPersonality: personality.length >= 6 ? personality : list([...personality, ...fallback.brandPersonality], 8, 80),
    emotionalFeeling: feelings.length >= 5 ? feelings : list([...feelings, ...fallback.emotionalFeeling], 6, 80),
    brandKeywords: keywords.length >= 8 ? keywords : list([...keywords, ...fallback.brandKeywords], 12, 80),
    targetAudience: {
      primary: str(audience.primary, 400) || fallback.targetAudience.primary,
      ...(secondary ? { secondary } : {}),
      lifestyle: lifestyle.length ? lifestyle : fallback.targetAudience.lifestyle,
      needs: needs.length ? needs : fallback.targetAudience.needs,
    },
    brandVoice: {
      summary: str(voice.summary, 600) || fallback.brandVoice.summary,
      characteristics: characteristics.length ? characteristics : fallback.brandVoice.characteristics,
      examples: examples.length ? examples : fallback.brandVoice.examples,
    },
    visualPositioning: str(row.visualPositioning, 500) || fallback.visualPositioning,
  };
}

function parseStrategy(raw: unknown, dossier: ResearchDossier): BrandStrategy {
  const row = asRecord(raw);
  if (!row) throw new BrandingError("error", "The Brand Strategist returned no strategy object.", 502);
  const strategy: BrandStrategy = {
    archetype: str(row.archetype, 80),
    archetypeRationale: str(row.archetypeRationale, 500),
    positioning: str(row.positioning, 400),
    audience: str(row.audience, 400),
    emotionalTriggers: list(row.emotionalTriggers, 6),
    clichesToAvoid: list(row.clichesToAvoid, 8),
    visualMetaphors: list(row.visualMetaphors, 6),
    brandStory: str(row.brandStory, 1200),
    pillars: list(row.pillars, 6, 100),
    tone: str(row.tone, 300),
  };
  if (
    strategy.archetype.length < 3 ||
    strategy.positioning.length < 20 ||
    strategy.brandStory.length < 40 ||
    strategy.visualMetaphors.length < 3 ||
    strategy.pillars.length < 3
  ) {
    throw new BrandingError(
      "error",
      "The Brand Strategist returned an incomplete strategy. Nothing was fabricated.",
      502,
    );
  }
  // Keep the research dossier and strategy in agreement without inventing data.
  return {
    ...strategy,
    visualMetaphors:
      strategy.visualMetaphors.length >= 3 ? strategy.visualMetaphors : dossier.visualSignals.slice(0, 3),
  };
}

export function parseStrategist(
  raw: unknown,
  profile: BrandProfile,
  model: string,
  report?: unknown,
  marketResearch?: MarketResearchDossier,
): StrategistResult {
  const row = asRecord(raw);
  if (!row) throw new BrandingError("error", "The Brand Strategist returned no JSON.", 502);

  const visualSignals = list(row.visualSignals, 8);
  const symbolStory = str(row.symbolStory, 1200);
  if (visualSignals.length < 3 || symbolStory.length < 40) {
    throw new BrandingError(
      "error",
      "The Brand Strategist returned unusable visual research. Nothing was invented.",
      502,
    );
  }

  const reportRow = asRecord(report);
  const liveInsights = Array.isArray(reportRow?.insights)
    ? reportRow.insights.map((item) => str(item, 240)).filter(Boolean).slice(0, 8)
    : [];
  const dossier: ResearchDossier = {
    id: `research_${randomUUID()}`,
    profile,
    category: str(row.category, 120) || profile.industry || "general",
    audienceInsights: list(row.audienceInsights, 6),
    keywordThemes: list(row.keywordThemes, 8),
    visualSignals,
    competitorNames: list(row.competitorNames, 6),
    positioningGaps: list(row.positioningGaps, 6),
    symbolStory,
    caveat: CAVEAT,
    model,
    createdAt: new Date().toISOString(),
    sources: [
      ...(marketResearch?.competitorLandscape ?? []).map((item) => ({ source: sourceTag(item.source), insight: `${item.name}: ${item.positioning}` })),
      ...(marketResearch?.visualTrends ?? []).map((item) => ({ source: sourceTag(item.source), insight: item.trend })),
      ...(marketResearch?.clichesToAvoid ?? []).map((item) => ({ source: sourceTag(item.source), insight: item.cliche })),
      ...liveInsights.map((insight) => ({ source: "live-grounded" as const, insight })),
      ...list(row?.visualSignals, 8).map((insight) => ({ source: "model-derived" as const, insight })),
      ...list(row?.clichesToAvoid, 8).map((insight) => ({ source: "model-derived" as const, insight })),
    ].slice(0, 30),
  };

  const strategy = parseStrategy(row, dossier);
  return {
    profile,
    dossier,
    strategy,
    strategyBible: parseStrategyBible(row.strategyBible, strategy, dossier, profile),
  };
}

export function buildStrategistPrompt(input: {
  profile: BrandProfile;
  instructions: string;
  skills: string;
  report?: unknown;
  marketResearch?: MarketResearchDossier;
}): string {
  return [
    input.skills,
    "Return ONLY JSON with this exact shape:",
    `{
  "category":"...",
  "archetype":"one archetype",
  "archetypeRationale":"why this archetype is inevitable",
  "positioning":"For [audience] who [need], [brand] is the [category] that [promise], because [proof].",
  "audience":"one precise audience sentence",
  "emotionalTriggers":["5-6 concrete triggers"],
  "clichesToAvoid":["real competitor visual clichés to ban"],
  "visualMetaphors":["5-6 drawable metaphors unique to this brand"],
  "brandStory":"3-4 sentences",
  "pillars":["4-6 short strategic pillars"],
  "tone":"one sentence",
  "audienceInsights":["4-6 insights"],
  "keywordThemes":["5-8 themes"],
  "visualSignals":["5-8 concrete shapes, angles or motifs a designer can draw"],
  "competitorNames":["real well-known category competitors"],
  "positioningGaps":["4-6 empty territories"],
  "symbolStory":"how the name and promise become one memorable mark; at least 60 words",
  "strategyBible":{
    "brandStory":"3-4 tight editorial sentences",
    "vision":"one concrete future state",
    "mission":"one sentence: what, for whom",
    "purpose":"why beyond profit",
    "manifestoQuote":"one ownable line in the brand voice",
    "coreValues":[{"title":"value","description":"how it changes a real decision"}],
    "brandPersonality":["6-8 traits"],
    "emotionalFeeling":["5-6 feelings"],
    "brandKeywords":["8-12 searchable category keywords"],
    "targetAudience":{"primary":"...","secondary":"...","lifestyle":["3-5 signals"],"needs":["3-5 jobs"]},
    "brandVoice":{"summary":"2-3 sentences","characteristics":[{"trait":"...","description":"concrete rule"}],"examples":[{"insteadOf":"generic phrase","say":"on-brand rewrite"}]},
    "visualPositioning":"one sentence placing the brand visually in its category"
  }
}`,
    "Rules: exactly one primary archetype. visualSignals must be drawable, not adjectives.",
    "The strategy bible must be concise and editorial: 4-6 core values, 6-8 traits, 5-6 feelings, 8-12 keywords. No generic filler, no restated brief, no invented facts.",
    "competitorNames must be real brands. clichesToAvoid must name actual visual clichés.",
    "If a live name check exists, use it as context only and never claim availability.",
    input.instructions
      ? `USER TRAINING RULES (persistent for this chat, obey them): ${input.instructions}`
      : "No extra training rules.",
    brandLine(input.profile),
    input.report
      ? `LIVE GROUNDED RESEARCH (tag as live-grounded, never claim legal clearance): ${JSON.stringify(input.report).slice(0, 3000)}`
      : "No live name check is available.",
    input.marketResearch
      ? `MARKET INTELLIGENCE DOSSIER — PRESERVE INDUSTRY "${input.marketResearch.industry}", PRODUCTS "${input.marketResearch.products}" AND MARKET "${input.marketResearch.market}" EXACTLY. Never reinterpret this as software or SaaS.\n${JSON.stringify(input.marketResearch).slice(0, 4000)}`
      : "",
  ].filter(Boolean).join("\n");
}

export async function brandStrategist(
  input: { profile: BrandProfile; instructions?: string; report?: unknown; marketResearch?: MarketResearchDossier },
  deps: { client?: GeminiClient } = {},
): Promise<StrategistResult & { model: string }> {
  const client = deps.client ?? new GeminiClient();
  const skills = await loadSkills(SKILLS);
  const result = await client.json<unknown>({
    name: "brand-strategy",
    system: SYSTEM,
    schema: STRATEGY_SCHEMA,
    prompt: withProfileGuidance(buildStrategistPrompt({
      profile: input.profile,
      instructions: input.instructions ?? "",
      skills,
      ...(input.report !== undefined ? { report: input.report } : {}),
      ...(input.marketResearch ? { marketResearch: input.marketResearch } : {}),
    }), input.profile, "strategy"),
    temperature: 0.55,
    parse: (raw) => (asRecord(raw) ? raw : null),
  });
  const parsed = parseStrategist(result.value, input.profile, result.model, input.report, input.marketResearch);
  return { ...parsed, model: result.model };
}
