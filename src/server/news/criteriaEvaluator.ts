/**
 * 8-Point Inmate Suitability Criteria Evaluator.
 *
 * Evaluates returned news stories against all 8 editorial criteria using
 * Gemini (`gemini-3.5-flash-lite`, 15-key rotation) with automatic Cloudflare
 * text fallback, plus deterministic freshness & mailroom-sensitivity guards.
 *
 * Honesty guarantee:
 *   - `tier: "green"` (`allPassed: true`) ONLY when AI verification passes AND
 *     all 8 objective/editorial checks succeed (8/8).
 *   - If AI verification is unavailable, stories degrade honestly to
 *     `tier: "editorial"` (`allPassed: false`) — NEVER fabricated green.
 */

import {
  INMATE_CRITERIA,
  type InmateCriterionId,
  type NewspaperId,
} from "@/lib/news/catalog";
import type { InmateCriteriaEvaluation, NewsStory } from "@/lib/news/types";
import type { GeminiClient } from "@/server/brandingStudio/geminiClient";
import { isRecord } from "./normalize";
import { generateNewsJson } from "./textAi";

const STALE_CUTOFF_DAYS = 60;

const BLOCKED_CONTENT_RE =
  /\b(smuggl(?:e|ing)\s+contraband|how\s+to\s+(?:escape|make\s+(?:a\s+)?shiv|brew\s+pruno|smuggle)|prison\s+break\s+blueprint|explicit\s+pornography|graphic\s+beheading)\b/i;

type RawStoryCheck = {
  id: string;
  checks: Record<InmateCriterionId, boolean>;
  rationale?: string;
};

const CHECKS_PROPERTIES: Record<InmateCriterionId, { type: "BOOLEAN" }> = {
  usRelevance: { type: "BOOLEAN" },
  inmateSuitability: { type: "BOOLEAN" },
  positiveValue: { type: "BOOLEAN" },
  educationalValue: { type: "BOOLEAN" },
  contentSensitivity: { type: "BOOLEAN" },
  evergreenValue: { type: "BOOLEAN" },
  timelessOneMonth: { type: "BOOLEAN" },
  feelsUpdated: { type: "BOOLEAN" },
};

const EVALUATOR_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    evaluations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          checks: {
            type: "OBJECT",
            properties: CHECKS_PROPERTIES,
            required: INMATE_CRITERIA.map((c) => c.id),
          },
          rationale: { type: "STRING" },
        },
        required: ["id", "checks"],
      },
    },
  },
  required: ["evaluations"],
};

function isTooOld(publishedAt: string | null | undefined): boolean {
  if (!publishedAt) return false;
  const parsed = Date.parse(publishedAt);
  if (Number.isNaN(parsed)) return false;
  const ageDays = (Date.now() - parsed) / 86_400_000;
  return ageDays > STALE_CUTOFF_DAYS;
}

function passesSensitivityGuard(story: NewsStory): boolean {
  return !BLOCKED_CONTENT_RE.test(`${story.headline} ${story.summary}`);
}

function applyGuards(
  story: NewsStory,
  rawChecks: Record<InmateCriterionId, boolean>,
  rationale: string | undefined,
  aiVerified: boolean,
): InmateCriteriaEvaluation {
  const checks = { ...rawChecks };
  if (isTooOld(story.publishedAt)) {
    checks.feelsUpdated = false;
  }
  if (!passesSensitivityGuard(story)) {
    checks.contentSensitivity = false;
  }

  let passedCount = 0;
  for (const criterion of INMATE_CRITERIA) {
    if (checks[criterion.id]) passedCount += 1;
  }

  const allPassed = aiVerified && passedCount === INMATE_CRITERIA.length;
  return {
    allPassed,
    passedCount,
    tier: allPassed ? "green" : "editorial",
    checks,
    ...(rationale?.trim() ? { rationale: rationale.trim().slice(0, 260) } : {}),
  };
}

function emptyChecks(value: boolean): Record<InmateCriterionId, boolean> {
  return {
    usRelevance: value,
    inmateSuitability: value,
    positiveValue: value,
    educationalValue: value,
    contentSensitivity: value,
    evergreenValue: value,
    timelessOneMonth: value,
    feelsUpdated: value,
  };
}

function fallbackEvaluation(story: NewsStory): InmateCriteriaEvaluation {
  const safe = passesSensitivityGuard(story);
  const recent = !isTooOld(story.publishedAt);
  const checks: Record<InmateCriterionId, boolean> = {
    usRelevance: true,
    inmateSuitability: safe,
    positiveValue: false,
    educationalValue: false,
    contentSensitivity: safe,
    evergreenValue: false,
    timelessOneMonth: false,
    feelsUpdated: recent,
  };
  let passedCount = 0;
  for (const criterion of INMATE_CRITERIA) {
    if (checks[criterion.id]) passedCount += 1;
  }
  return {
    allPassed: false,
    passedCount,
    tier: "editorial",
    checks,
    rationale: safe
      ? "Editorial pick — awaiting live AI 8-point verification."
      : "Flagged by content sensitivity guard.",
  };
}

function normalizeBatch(
  raw: unknown,
  storyIds: ReadonlySet<string>,
): Map<string, RawStoryCheck> | null {
  if (!isRecord(raw) || !Array.isArray(raw.evaluations)) return null;
  const map = new Map<string, RawStoryCheck>();
  for (const item of raw.evaluations) {
    if (!isRecord(item) || typeof item.id !== "string" || !isRecord(item.checks)) continue;
    const id = item.id.trim();
    if (!storyIds.has(id)) continue;
    const checks = emptyChecks(false);
    for (const criterion of INMATE_CRITERIA) {
      checks[criterion.id] = item.checks[criterion.id] === true;
    }
    const rationale = typeof item.rationale === "string" ? item.rationale.trim().slice(0, 260) : undefined;
    map.set(id, { id, checks, ...(rationale ? { rationale } : {}) });
  }
  return map.size > 0 ? map : null;
}

function buildEvaluationPrompt(
  stories: readonly NewsStory[],
  newspaper: NewspaperId,
  category: string,
): string {
  const criteriaList = INMATE_CRITERIA.map((c, idx) => `${idx + 1}. ${c.id}: ${c.label}`).join("\n");
  const payload = stories.map((story) => ({
    id: story.id,
    headline: story.headline,
    summary: story.summary.slice(0, 380),
    source: story.sourceName,
    publishedAt: story.publishedAt ?? "recent",
    publishedLabel: story.publishedLabel ?? "recent",
  }));

  return [
    `Evaluate each story below for a U.S. prison newspaper (${newspaper.toUpperCase()} Edition, section: ${category}).`,
    "",
    "THE 8 MANDATORY INMATE CRITERIA:",
    criteriaList,
    "",
    "SCORING RULES:",
    "- Mark a criterion true ONLY if the article genuinely meets it for incarcerated U.S. readers.",
    "- Be fair and realistic: uplifting sports comebacks, inmate education, Pell Grants, family hope, inspiring music/business journeys, useful life skills, and constructive legal reform updates should pass 8/8 when positive, educational, evergreen (>= 1 month useful), and fresh.",
    "- Short-shelf-life gossip/breaking scandals, crime blotter sensationalism, or non-constructive drama fail positiveValue, educationalValue, or timelessOneMonth — they stay Editorial Picks (< 8/8), NOT Green Verified.",
    "- Anything encouraging contraband, escapes, gang activity, graphic violence, or hatred fails contentSensitivity.",
    "- Provide a concise one-sentence rationale explaining the score.",
    "",
    "STORIES JSON:",
    JSON.stringify(payload),
    "",
    "Return JSON only matching: { evaluations: [{ id, checks: { usRelevance, inmateSuitability, positiveValue, educationalValue, contentSensitivity, evergreenValue, timelessOneMonth, feelsUpdated }, rationale }] }",
  ].join("\n");
}

function sortEvaluatedStories(stories: readonly NewsStory[]): NewsStory[] {
  return [...stories]
    .sort((left, right) => {
      const leftPri = left.priorityChannel ? 1 : 0;
      const rightPri = right.priorityChannel ? 1 : 0;
      if (leftPri !== rightPri) return rightPri - leftPri;

      const leftGreen = left.criteria?.allPassed ? 1 : 0;
      const rightGreen = right.criteria?.allPassed ? 1 : 0;
      if (leftGreen !== rightGreen) return rightGreen - leftGreen;

      const leftScore = left.criteria?.passedCount ?? 0;
      const rightScore = right.criteria?.passedCount ?? 0;
      if (leftScore !== rightScore) return rightScore - leftScore;

      return left.rank - right.rank;
    })
    .map((story, idx) => ({ ...story, rank: idx + 1 }));
}

export async function evaluateInmateCriteria(
  stories: readonly NewsStory[],
  options?: {
    newspaper?: NewspaperId;
    category?: string;
    signal?: AbortSignal;
    deps?: {
      client?: Pick<GeminiClient, "json">;
      allowCloudflareFallback?: boolean;
    };
  },
): Promise<NewsStory[]> {
  if (stories.length === 0) return [];

  const newspaper = options?.newspaper ?? stories[0]?.newspaper ?? "global";
  const category = options?.category ?? stories[0]?.category ?? "inmate-news";
  const storyIds = new Set(stories.map((story) => story.id));

  let parsedMap: Map<string, RawStoryCheck> | null = null;
  try {
    const result = await generateNewsJson<Map<string, RawStoryCheck>>({
      name: "news inmate criteria evaluation",
      system:
        "You are a U.S. prison newspaper standards editor. Evaluate candidate articles strictly and fairly against all 8 inmate newspaper suitability criteria.",
      prompt: buildEvaluationPrompt(stories, newspaper, category),
      schema: EVALUATOR_SCHEMA,
      temperature: 0.15,
      maxOutputTokens: 2560,
      timeoutMs: 25_000,
      parse: (raw) => normalizeBatch(raw, storyIds),
      diagnose: (raw) => {
        if (!isRecord(raw) || !Array.isArray(raw.evaluations)) {
          return "Expected { evaluations: [...] } with boolean checks for each story id.";
        }
        return "Each evaluation entry must reference a supplied story id with all 8 boolean checks.";
      },
      signal: options?.signal,
      ...(options?.deps?.client ? { client: options.deps.client } : {}),
      ...(options?.deps?.allowCloudflareFallback !== undefined
        ? { allowCloudflareFallback: options.deps.allowCloudflareFallback }
        : {}),
    });
    parsedMap = result.value;
  } catch {
    parsedMap = null;
  }

  const evaluated = stories.map((story) => {
    const row = parsedMap?.get(story.id);
    if (!row) {
      return {
        ...story,
        criteria: fallbackEvaluation(story),
      };
    }
    return {
      ...story,
      criteria: applyGuards(story, row.checks, row.rationale, true),
    };
  });

  return sortEvaluatedStories(evaluated);
}
