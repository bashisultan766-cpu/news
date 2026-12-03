/**
 * Gemini Google Search grounding for Layer A brand/web research.
 *
 * This module uses the official @google/genai SDK with the Google Search tool
 * enabled. Only URLs/titles extracted from groundingMetadata.groundingChunks are
 * treated as real sources. The model's free-form text is never used as a URL
 * source, and a failed/blocked/quota response never becomes "available".
 */

import { GoogleGenAI } from "@google/genai";
import { env } from "@/server/env";
import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import type { WebConflict, WebConflictKind } from "@/lib/nameChecker/types";
import { textModel } from "@/server/brandingStudio/gemini";

const TIMEOUT_MS = 20_000;

export type GroundedSourceCategory = "brand" | "social" | "app" | "other";

export type GroundedSource = {
  title: string;
  url: string;
  domain: string;
  source: "gemini-grounding";
  category: GroundedSourceCategory;
};

export type GeminiSearchStatus = "ok" | "unconfigured" | "blocked" | "quota" | "error";

export type GeminiSearchResult = {
  status: GeminiSearchStatus;
  provider: "gemini-grounding";
  model: string;
  query: string;
  sources: GroundedSource[];
  conflicts: WebConflict[];
  resultCount: number;
  note: string;
  errors: string[];
  checkedAt: string;
};

export type GeminiSearchDeps = {
  /** Injected for tests. When provided, the SDK is not constructed. */
  generate?: (args: {
    model: string;
    contents: string;
    config: Record<string, unknown>;
  }) => Promise<unknown>;
  signal?: AbortSignal;
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function categorize(domain: string): GroundedSourceCategory {
  const d = domain.toLowerCase();
  if (
    /(^|\.)instagram\.com$/.test(d) ||
    /(^|\.)x\.com$/.test(d) ||
    /(^|\.)twitter\.com$/.test(d) ||
    /(^|\.)linkedin\.com$/.test(d) ||
    /(^|\.)youtube\.com$/.test(d) ||
    /(^|\.)facebook\.com$/.test(d) ||
    /(^|\.)tiktok\.com$/.test(d) ||
    /(^|\.)threads\.net$/.test(d)
  ) {
    return "social";
  }
  if (
    /(^|\.)github\.com$/.test(d) ||
    /(^|\.)npmjs\.com$/.test(d) ||
    /(^|\.)pypi\.org$/.test(d) ||
    /(^|\.)producthunt\.com$/.test(d) ||
    /(^|\.)apps\.apple\.com$/.test(d) ||
    /(^|\.)play\.google\.com$/.test(d) ||
    /(^|\.)crunchbase\.com$/.test(d)
  ) {
    return "app";
  }
  return "brand";
}

function tokens(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  return ` ${haystack} `.includes(` ${phrase} `);
}

export function classifyGroundedConflicts(
  name: string,
  slug: string,
  sources: GroundedSource[],
): WebConflict[] {
  const nameTokens = tokens(name);
  const significant = nameTokens.split(" ").filter((token) => token.length > 2);
  const conflicts: WebConflict[] = [];

  for (const source of sources) {
    const title = tokens(source.title);
    const host = source.domain.toLowerCase();
    const hostTokens = tokens(host);
    const exact =
      containsPhrase(title, nameTokens) || hostTokens.split(" ").includes(slug);
    const similar =
      !exact &&
      significant.some((token) => containsPhrase(title, token) || hostTokens.split(" ").includes(slug));

    if (!exact && !similar) continue;
    const kind: WebConflictKind = exact ? "exact" : "similar";
    conflicts.push({
      title: source.title || host,
      url: source.url,
      snippet:
        source.category === "social"
          ? "Public social/profile presence found via Google Search grounding."
          : source.category === "app"
            ? "App, package or product listing found via Google Search grounding."
            : "Website or brand found via Google Search grounding.",
      source: "gemini-grounding",
      domain: host,
      kind,
    });
  }

  return conflicts
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "exact" ? -1 : 1))
    .slice(0, 12);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function extractSources(response: unknown): GroundedSource[] {
  const root = asRecord(response);
  const candidates = asArray(root?.candidates);
  const first = asRecord(candidates[0]);
  const grounding = asRecord(first?.groundingMetadata);
  const chunks = asArray(grounding?.groundingChunks);

  const seen = new Set<string>();
  const sources: GroundedSource[] = [];

  for (const chunk of chunks) {
    const row = asRecord(chunk);
    const web = asRecord(row?.web);
    if (!web) continue;
    const uri = asString(web.uri).trim();
    const title = asString(web.title).trim();
    if (!uri || !isSafeExternalUrl(uri)) continue;

    let normalized = uri;
    try {
      const url = new URL(uri);
      url.hash = "";
      normalized = url.toString();
    } catch {
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const domain = asString(web.domain).trim().toLowerCase() || hostOf(normalized);
    sources.push({
      title: title || domain || normalized,
      url: normalized,
      domain,
      source: "gemini-grounding",
      category: categorize(domain),
    });
  }

  return sources;
}

function isQuotaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes("429") ||
    message.includes("quota") ||
    message.includes("rate limit") ||
    message.includes("resource_exhausted") ||
    message.includes("too many requests")
  );
}

function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    message.includes("api key") ||
    message.includes("401") ||
    message.includes("403") ||
    message.includes("permission_denied") ||
    message.includes("unauthenticated")
  );
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.name === "TimeoutError" ||
      error.message.toLowerCase().includes("timed out"))
  );
}

export async function searchGeminiGrounding(
  name: string,
  slug: string,
  deps: GeminiSearchDeps = {},
): Promise<GeminiSearchResult> {
  const key = env("GEMINI_API_KEY");
  const model = textModel();
  const checkedAt = new Date().toISOString();
  const query = `"${name}" brand website app company`;

  if (!key && !deps.generate) {
    return {
      status: "unconfigured",
      provider: "gemini-grounding",
      model,
      query,
      sources: [],
      conflicts: [],
      resultCount: 0,
      note:
        "GEMINI_API_KEY is not configured. Add it in .env to enable live Google Search grounding.",
      errors: [],
      checkedAt,
    };
  }

  const prompt = [
    `Use Google Search to find real existing brands, websites, companies, products, apps, SaaS tools,`,
    `or public social profiles that are already using the name "${name}" (or a very close exact match).`,
    `Focus on exact-name conflicts. Do not invent sources. If there are no clear conflicts, say so briefly.`,
  ].join(" ");

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;

  try {
    let response: unknown;
    if (deps.generate) {
      response = await deps.generate({
        model,
        contents: prompt,
        config: { tools: [{ googleSearch: {} }] },
      });
    } else {
      const ai = new GoogleGenAI({ apiKey: key });
      // The SDK accepts AbortSignal in the request options in recent versions;
      // pass it through config-adjacent options defensively.
      response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          abortSignal: signal,
        } as unknown as Record<string, unknown>,
      });
    }

    if (signal.aborted) {
      return {
        status: "error",
        provider: "gemini-grounding",
        model,
        query,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note: "The Gemini search was cancelled.",
        errors: ["cancelled"],
        checkedAt,
      };
    }

    const sources = extractSources(response);
    const conflicts = classifyGroundedConflicts(name, slug, sources);

    return {
      status: "ok",
      provider: "gemini-grounding",
      model,
      query,
      sources,
      conflicts,
      resultCount: sources.length,
      note:
        sources.length > 0
          ? `Gemini Google Search grounding returned ${sources.length} grounded source${sources.length === 1 ? "" : "s"}.`
          : "Gemini Google Search grounding responded with no grounded sources for this name.",
      errors: [],
      checkedAt,
    };
  } catch (error) {
    if (signal.aborted && !isTimeoutError(error)) {
      return {
        status: "error",
        provider: "gemini-grounding",
        model,
        query,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note: "The Gemini search was cancelled.",
        errors: ["cancelled"],
        checkedAt,
      };
    }
    if (isQuotaError(error)) {
      return {
        status: "quota",
        provider: "gemini-grounding",
        model,
        query,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note: "Gemini Search was rate-limited or quota-limited. Try again later or check your API quota.",
        errors: ["Gemini quota/rate limit reached."],
        checkedAt,
      };
    }
    if (isAuthError(error)) {
      return {
        status: "error",
        provider: "gemini-grounding",
        model,
        query,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note:
          "Gemini API key was rejected. Check GEMINI_API_KEY in .env (the value is never exposed to the client).",
        errors: ["Gemini authentication failed."],
        checkedAt,
      };
    }
    if (isTimeoutError(error)) {
      return {
        status: "error",
        provider: "gemini-grounding",
        model,
        query,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note: "Gemini Search timed out. The name was not verified against live Google Search.",
        errors: ["Gemini request timed out."],
        checkedAt,
      };
    }

    return {
      status: "error",
      provider: "gemini-grounding",
      model,
      query,
      sources: [],
      conflicts: [],
      resultCount: 0,
      note: "Gemini Search grounding failed. The name was not verified against live Google Search.",
      errors: ["Gemini search failed."],
      checkedAt,
    };
  }
}

export type GeminiSuggestDeps = {
  generate?: (args: {
    model: string;
    contents: string;
    config: Record<string, unknown>;
  }) => Promise<unknown>;
  signal?: AbortSignal;
};

function extractText(response: unknown): string {
  const root = asRecord(response);
  const direct = asString(root?.text);
  if (direct.trim()) return direct;
  const candidates = asArray(root?.candidates);
  const first = asRecord(candidates[0]);
  const content = asRecord(first?.content);
  const parts = asArray(content?.parts);
  return parts
    .map((part) => asString(asRecord(part)?.text))
    .filter(Boolean)
    .join("\n")
    .trim();
}

export async function suggestAlternativeNames(
  name: string,
  deps: GeminiSuggestDeps = {},
): Promise<string[]> {
  const key = env("GEMINI_API_KEY");
  const model = textModel();
  if (!key && !deps.generate) return [];

  const prompt = [
    `The brand name "${name}" appears to be taken or has conflicts.`,
    `Generate 8 creative, distinct alternative brand names that feel related in tone but are clearly different.`,
    `Rules: avoid generic suffixes like "App", "HQ", "Labs", "Pro", "Now" unless truly natural; keep names short (1-3 words); no punctuation; no numbering; do not repeat the input name.`,
    `Return ONLY a JSON array of strings.`,
  ].join(" ");

  const timeout = AbortSignal.timeout(15_000);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;

  try {
    let response: unknown;
    if (deps.generate) {
      response = await deps.generate({
        model,
        contents: prompt,
        config: { responseMimeType: "application/json" },
      });
    } else {
      const ai = new GoogleGenAI({ apiKey: key });
      response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          abortSignal: signal,
        } as unknown as Record<string, unknown>,
      });
    }

    const text = extractText(response);
    const match = text.match(/\[[\s\S]*\]/);
    const raw = JSON.parse(match?.[0] ?? text) as unknown;
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string") continue;
      const clean = item.replace(/\s+/g, " ").trim();
      if (!clean) continue;
      const k = clean.toLowerCase();
      if (k === name.toLowerCase() || seen.has(k)) continue;
      if (clean.length < 2 || clean.length > 40) continue;
      seen.add(k);
      out.push(clean);
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}
