/**
 * Deterministic industry inference with evidence and honest uncertainty.
 *
 * Keyword evidence is scored, never treated as certainty. Ambiguous or unknown
 * businesses return the general profile with `needsConfirmation: true` and a
 * short question the studio can show the user. Custom sectors registered at
 * runtime are included in the search.
 */

import {
  allIndustryProfiles,
  industryProfileById,
  INDUSTRY_TAXONOMY,
  type IndustryProfile,
} from "@/lib/industry/taxonomy";

export type IndustryInput = {
  industry?: string;
  description?: string;
  products?: string;
  audience?: string;
  market?: string;
  explicitCategory?: string;
  profileId?: string;
};

export type IndustryClassification = {
  profile: IndustryProfile;
  secondary?: IndustryProfile;
  confidence: number;
  evidence: string[];
  matchedKeywords: string[];
  needsConfirmation: boolean;
  clarifyingQuestion: string;
  custom: boolean;
};

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "your", "our"]);

function tokens(value: string | undefined): string[] {
  return (value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9+]+/)
    .filter((word) => word.length > 1 && !STOP.has(word));
}

function phraseHit(text: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
}

type Score = { profile: IndustryProfile; score: number; hits: string[] };

const BUILT_IN_IDS = new Set(INDUSTRY_TAXONOMY.map((item) => item.id));
const isCustom = (item: IndustryProfile): boolean => !BUILT_IN_IDS.has(item.id);

export function classifyIndustry(input: IndustryInput): IndustryClassification {
  const explicit = input.explicitCategory?.trim() ?? "";
  if (input.profileId) {
    const chosen = industryProfileById(input.profileId);
    if (chosen) {
      return {
        profile: chosen,
        confidence: 0.99,
        evidence: [`User selected sector: ${chosen.label}.`],
        matchedKeywords: [],
        needsConfirmation: false,
        clarifyingQuestion: "",
        custom: isCustom(chosen),
      };
    }
  }

  const fields = [
    { value: input.industry ?? "", weight: 3 },
    { value: input.products ?? "", weight: 2 },
    { value: input.description ?? "", weight: 1 },
    { value: input.audience ?? "", weight: 1 },
    { value: input.market ?? "", weight: 1 },
  ];
  const raw = fields.map((field) => field.value.toLowerCase()).join(" ");
  const wordSet = new Set(fields.flatMap((field) => tokens(field.value)));
  const scores: Score[] = [];

  for (const candidate of allIndustryProfiles()) {
    if (candidate.id === "general-business") continue;
    let score = 0;
    const hits: string[] = [];
    for (const keyword of [...candidate.keywords, ...candidate.subcategories]) {
      const normalized = keyword.toLowerCase().trim();
      if (!normalized) continue;
      const inIndustry = phraseHit((input.industry ?? "").toLowerCase(), normalized);
      const inOther = phraseHit(raw, normalized);
      if (!inIndustry && !inOther) continue;
      const weight = inIndustry ? 3 : 1;
      score += weight;
      hits.push(normalized);
    }
    // Explicit category is strong evidence but only when it matches this profile.
    if (explicit) {
      const explicitHit = candidate.keywords.some((keyword) => phraseHit(explicit, keyword)) ||
        phraseHit(explicit, candidate.label) || phraseHit(explicit, candidate.niche);
      if (explicitHit) {
        score += 6;
        hits.push(explicit.toLowerCase());
      }
    }
    if (wordSet.has(candidate.id.replace(/-/g, " "))) score += 1;
    if (score > 0 && isCustom(candidate)) score += 3;
    if (score > 0) scores.push({ profile: candidate, score, hits });
  }

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const runnerUp = scores[1];
  const fallback = industryProfileById("general-business")!;
  if (!top || top.score < 2) {
    return {
      profile: fallback,
      confidence: top ? 0.35 : 0.2,
      evidence: top
        ? [`Weak keyword evidence for ${top.profile.label}.`]
        : ["No industry-specific evidence was found."],
      matchedKeywords: top?.hits.slice(0, 6) ?? [],
      needsConfirmation: true,
      clarifyingQuestion: "What does this business sell, to whom, and in which market?",
      custom: false,
    };
  }

  const ambiguous = Boolean(runnerUp && runnerUp.score >= top.score - 1);
  const confidence = Math.min(0.95, Math.round((0.5 + top.score * 0.06) * 100) / 100);
  return {
    profile: top.profile,
    ...(runnerUp && ambiguous ? { secondary: runnerUp.profile } : {}),
    confidence,
    evidence: [`Matched ${top.hits.length} industry signal(s): ${top.hits.slice(0, 6).join(", ")}.`],
    matchedKeywords: top.hits.slice(0, 8),
    needsConfirmation: confidence < 0.6 || ambiguous,
    clarifyingQuestion: ambiguous
      ? `Is this business primarily ${top.profile.label} or ${runnerUp!.profile.label}?`
      : confidence < 0.6
        ? `Please confirm: is this a ${top.profile.niche} business?`
        : "",
    custom: isCustom(top.profile),
  };
}
