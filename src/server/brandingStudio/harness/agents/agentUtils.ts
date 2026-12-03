/** Shared parsing helpers for the harness sub-agents. */

import type { BrandProfile } from "@/lib/brandingStudio/types";

/** Maximum engineered-prompt length shared by the frontier prompt engine. */
export const MAX_PROMPT_CHARS = 1800;

/**
 * Canonical prompt normaliser. Moved out of the legacy promptArchitect so the
 * harness has zero coupling to the old template-era module.
 */
export function normalisePrompt(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  const unquoted = collapsed.replace(/^["'`]+|["'`]+$/g, "").trim();
  if (unquoted.length <= MAX_PROMPT_CHARS) return unquoted;
  const cut = unquoted.slice(0, MAX_PROMPT_CHARS);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > MAX_PROMPT_CHARS * 0.8 ? cut.slice(0, lastSpace) : cut).trim();
}

/* ── Gemini response-schema helpers (native structured output) ─────────── */

export const strSchema = (description: string) => ({
  type: "STRING" as const,
  description,
});
export const numSchema = (description: string) => ({
  type: "NUMBER" as const,
  description,
});
export const boolSchema = (description: string) => ({
  type: "BOOLEAN" as const,
  description,
});
export const arrSchema = (description: string, items: Record<string, unknown>) => ({
  type: "ARRAY" as const,
  description,
  items,
});
export const objSchema = (
  description: string,
  properties: Record<string, Record<string, unknown>>,
  required: string[] = Object.keys(properties),
) => ({
  type: "OBJECT" as const,
  description,
  properties,
  required,
});

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function str(value: unknown, max = 600): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function list(value: unknown, max = 8, itemMax = 220): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const text = str(item, itemMax);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

export function pct(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(100, Math.round(parsed)));
}

export function probe(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

export function brandLine(profile: BrandProfile): string {
  return [
    `Brand name: ${profile.name}.`,
    `Industry / niche (lock exactly): ${profile.industry || "not specified"}.`,
    `Products (lock exactly): ${profile.products || profile.description || "not specified"}.`,
    `Target market (lock exactly): ${profile.market || "not specified"}.`,
    `Audience: ${profile.audience || "not specified"}.`,
    `Vibe: ${profile.vibe}.`,
    `Preferred colours: ${profile.colors || "none specified"}.`,
    `Brief: ${profile.description || "not specified"}.`,
  ].join(" ");
}

/** Word count used for prompt-length gates. */
export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Jaccard similarity over lowercase word sets, for distinctness checks. */
export function similarity(a: string, b: string): number {
  const words = (value: string) =>
    new Set(value.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((word) => word.length > 3));
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}
