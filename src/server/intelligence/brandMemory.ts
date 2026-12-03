/**
 * Cross-brand memory retrieval for the Principal Brain.
 *
 * Reads durable chat/brand state and returns reviewable patterns — never a
 * source-file mutation. Rejections, approved colours and repeated archetypes
 * are surfaced as context, not copied into a new identity.
 */

import { allChats } from "@/server/brandingStudio/studioChat/store";
import { knownNames } from "@/server/naming/nameMemory";

export type BrandMemoryContext = {
  projects: { name: string; industry: string; market: string; stage: string; palette: string[]; archetype: string }[];
  protectedNames: string[];
  rejectedNames: string[];
  repeatedColors: string[];
  repeatedArchetypes: string[];
  note: string;
};

function topRepeated(values: string[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values.map((item) => item.trim().toLowerCase()).filter(Boolean)) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > 1).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([value]) => value);
}

export async function retrieveBrandMemory(limit = 12): Promise<BrandMemoryContext> {
  const chats = await allChats().catch(() => []);
  const projects: BrandMemoryContext["projects"] = [];
  const colors: string[] = [];
  const archetypes: string[] = [];
  for (const chat of chats) {
    for (const brand of chat.brands ?? []) {
      if (!brand.profile?.name) continue;
      projects.push({
        name: brand.profile.name,
        industry: brand.profile.industry || "unspecified",
        market: brand.profile.market || "unspecified",
        stage: brand.workflow?.stage ?? "legacy",
        palette: (brand.dna?.colors ?? []).map((color) => color.hex),
        archetype: brand.dna?.strategy?.archetype ?? "unspecified",
      });
      colors.push(...(brand.dna?.colors ?? []).map((color) => color.hex));
      if (brand.dna?.strategy?.archetype) archetypes.push(brand.dna.strategy.archetype);
    }
  }
  const names = await knownNames().catch(() => []);
  return {
    projects: projects.slice(0, limit),
    protectedNames: names.filter((item) => item.status !== "rejected").slice(0, 40).map((item) => item.name),
    rejectedNames: names.filter((item) => item.status === "rejected").slice(0, 20).map((item) => item.name),
    repeatedColors: topRepeated(colors),
    repeatedArchetypes: topRepeated(archetypes),
    note: "Historical patterns are context only. A new identity must not reuse a previous palette, archetype, motif or candidate name without a deliberate, documented reason.",
  };
}

/** Compact prompt block; bounded so a long history cannot crowd out evidence. */
export async function brandMemoryDigest(): Promise<string> {
  const memory = await retrieveBrandMemory();
  return [
    `PREVIOUS PROJECTS: ${memory.projects.map((item) => `${item.name} (${item.industry}/${item.market})`).join(" | ") || "none"}`,
    `PROTECTED NAMES: ${memory.protectedNames.slice(0, 20).join(", ") || "none"}`,
    `REJECTED NAMES (history only, not legal status): ${memory.rejectedNames.slice(0, 10).join(", ") || "none"}`,
    `REPEATED VISUAL PATTERNS TO AVOID: ${[...memory.repeatedColors, ...memory.repeatedArchetypes].slice(0, 8).join(", ") || "none"}`,
  ].join("\n").slice(0, 3000);
}
