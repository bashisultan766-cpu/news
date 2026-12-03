/**
 * Lightweight naming suggestions (secondary entry point).
 *
 * The model chooses its own territories and the number of candidates; no fixed
 * archetype list, no forced ten names and no static candidate array exist here.
 * Cross-project name memory filters repeats before anything is returned.
 */

import type { NameSuggestion } from "@/lib/brandingStudio/types";
import type { NameCheckReport } from "@/lib/nameChecker/types";
import { BrandingError } from "./errors";
import { generateJson, type GeminiDeps } from "./gemini";
import { buildIndustryBlock } from "@/server/industry/guidance";
import { classifyIndustry } from "@/server/industry/classify";
import { filterNovelNames } from "@/server/naming/nameMemory";

export type SuggestInput = {
  description: string;
  industry: string;
  audience: string;
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function parseSuggestions(raw: unknown): NameSuggestion[] {
  const list = Array.isArray(raw) ? raw : (Array.isArray(asRecord(raw)?.names) ? asRecord(raw)!.names as unknown[] : []);
  const seen = new Set<string>();
  const names: NameSuggestion[] = [];
  for (const item of list) {
    const row = asRecord(item) ?? (typeof item === "string" ? { name: item, rationale: "" } : undefined);
    const name = clean(row?.name, 60);
    const rationale = clean(row?.rationale, 240);
    const construction = clean(row?.construction ?? row?.archetype, 80);
    if (name.length < 2 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push({ name, rationale, ...(construction ? { archetype: construction } : {}) });
    if (names.length === 15) break;
  }
  return names;
}

export function buildSuggestPrompt(input: SuggestInput): string {
  return [
    "You are a Principal Naming Director. Return ONLY a JSON object { \"names\": [{ \"name\", \"rationale\", \"construction\" }] }.",
    "Choose your own naming territories from the brief (real words, compounds, heritage, metaphor, geography only when substantiated, invented or abstract).",
    "Return as many genuinely strong candidates as the brief supports (fewer strong names are better than padded weak ones), up to 15.",
    "For each name give a short rationale specific to this business and describe its linguistic construction. Never claim trademark availability.",
    `Industry/niche: ${input.industry || "not specified"}.`,
    `Target audience: ${input.audience || "not specified"}.`,
    `Brand description: ${input.description || "not specified"}.`,
    buildIndustryBlock(classifyIndustry({
      industry: input.industry,
      description: input.description,
      audience: input.audience,
    }), "naming", 2000),
  ].join("\n");
}

export async function suggestNames(
  input: SuggestInput,
  deps: GeminiDeps = {},
): Promise<{ names: NameSuggestion[]; model: string }> {
  const { value, model } = await generateJson<unknown>(
    { contents: buildSuggestPrompt(input) },
    deps,
  );
  const parsed = parseSuggestions(value);
  if (!parsed.length) {
    throw new BrandingError(
      "error",
      "The naming model returned no usable candidates. No placeholder names were created.",
      502,
    );
  }
  const novel = await filterNovelNames(parsed.map((item) => item.name));
  return { names: parsed.filter((item) => novel.accepted.includes(item.name)), model };
}

function existingAlternatives(report: NameCheckReport): string[] {
  if (!Array.isArray(report.suggestions)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const item of report.suggestions) {
    const name = clean(item, 60);
    if (name.length < 2 || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    output.push(name);
    if (output.length === 10) break;
  }
  return output;
}

export function buildAlternativesPrompt(name: string, have: string[]): string {
  return [
    `The brand name "${name}" has conflicts. Suggest alternative brand names using territories appropriate to this business.`,
    ...(have.length ? [`Already suggested (do not repeat): ${have.join(", ")}.`] : []),
    "Return ONLY a JSON object { \"names\": [{ \"name\", \"rationale\", \"construction\" }] }. Do not claim legal clearance.",
  ].join("\n");
}

export type AlternativesDeps = GeminiDeps & { description?: string };

/**
 * Bring a check report's alternatives up to ten using a real model call.
 * Never fabricates names when the call fails.
 */
export async function withTenAlternatives(
  report: NameCheckReport,
  deps: AlternativesDeps = {},
): Promise<NameCheckReport> {
  const existing = existingAlternatives(report);
  if (existing.length >= 10) {
    return existing.length === report.suggestions?.length
      ? report
      : { ...report, suggestions: existing };
  }

  try {
    const prompt =
      existing.length === 0 && deps.description
        ? buildSuggestPrompt({ description: deps.description, industry: "", audience: "" })
        : buildAlternativesPrompt(report.name, existing);
    const { value } = await generateJson<unknown>({ contents: prompt }, deps);
    const names = [...existing];
    const novel = await filterNovelNames(parseSuggestions(value).map((item) => item.name));
    for (const name of novel.accepted) {
      if (names.some((item) => item.toLowerCase() === name.toLowerCase())) continue;
      names.push(name);
      if (names.length === 10) break;
    }
    return names.length >= 10
      ? { ...report, suggestions: names.slice(0, 10) }
      : report;
  } catch {
    return report;
  }
}
