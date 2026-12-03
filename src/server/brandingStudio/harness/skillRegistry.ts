/**
 * Dynamic skill library loader.
 *
 * Skills are real Markdown files on disk, injected into the relevant Gemini
 * sub-agent on every run. The cache is mtime-aware: editing a skill file takes
 * effect immediately without restarting the server. Lessons from the
 * self-training store can be appended dynamically per intent/industry.
 */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { BrandingError } from "../errors";

export const SKILL_FILES = {
  "logo-geometry": "logo-geometry-and-ligatures.md",
  "brand-color": "brand-color-semiotics.md",
  "typography-voice": "typography-and-brand-voice.md",
  "supergraphics": "supergraphics-and-brand-shapes.md",
  "modern-2026": "2026-modern-branding-standards.md",
  "social-art-direction": "social-media-art-direction.md",
  "cloudflare-prompting": "cloudflare-image-prompting.md",
  "brand-strategy": "brand-strategy-and-positioning.md",
  "collateral": "packaging-and-brand-collateral.md",
} as const;

export type SkillId = keyof typeof SKILL_FILES;

type CacheEntry = { text: string; mtimeMs: number };
const cache = new Map<SkillId, CacheEntry>();

function skillsDir(): string {
  return path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "skills");
}

export async function loadSkill(id: SkillId): Promise<string> {
  const file = path.join(skillsDir(), SKILL_FILES[id]);
  try {
    const info = await stat(file);
    const cached = cache.get(id);
    if (cached && cached.mtimeMs === info.mtimeMs) return cached.text;
    const text = (await readFile(file, "utf8")).trim();
    if (!text) throw new Error("empty");
    cache.set(id, { text, mtimeMs: info.mtimeMs });
    return text;
  } catch {
    cache.delete(id);
    throw new BrandingError(
      "error",
      `The harness skill "${SKILL_FILES[id]}" is missing or empty. The agent was not run with a partial skill set.`,
      500,
    );
  }
}

async function loadSkillsRaw(ids: readonly SkillId[]): Promise<string> {
  const entries = await Promise.all(
    ids.map(async (id) => `## Skill: ${SKILL_FILES[id]}\n\n${await loadSkill(id)}`),
  );
  return entries.join("\n\n---\n\n");
}

/**
 * Core skills plus learned lessons for this specific turn. `lessons` is
 * supplied by `learningStore.relevantLessons()` and may be empty.
 */
export async function selectDynamicSkills(input: {
  ids: readonly SkillId[];
  intent?: string;
  industry?: string;
  lessons?: string;
}): Promise<string> {
  const base = await loadSkillsRaw(input.ids);
  const header = [
    `## Dynamic Selection Context`,
    `intent: ${input.intent ?? "unspecified"}`,
    `industry: ${input.industry ?? "unspecified"}`,
  ].join("\n");
  return [header, base, input.lessons?.trim() || ""].filter(Boolean).join("\n\n---\n\n");
}

/** Backward-compatible loader used by all existing agents. */
export async function loadSkills(ids: readonly SkillId[]): Promise<string> {
  return loadSkillsRaw(ids);
}

/** Force a reload of every skill (used after controlled promotion). */
export function invalidateAll(): void {
  cache.clear();
}

/** Test helper. */
export function resetSkillCache(): void {
  cache.clear();
}
