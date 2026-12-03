/**
 * Cross-Lane Distinctness Auditor.
 *
 * Compares the six isolated lanes on silhouette, metaphor and construction —
 * not just on string similarity — and identifies the exact colliding lanes.
 * A collision causes BOTH the Logo Craft lane and the Prompt Master lane to be
 * re-run for the affected technique.
 */

import type { BrandDNA, LogoConceptSpec, LogoPrompt } from "@/lib/brandingStudio/studioTypes";
import { GeminiClient } from "../../geminiClient";
import { loadSkills, type SkillId } from "../skillRegistry";
import { asRecord, arrSchema, objSchema, similarity, str, strSchema } from "./agentUtils";

const SKILLS: SkillId[] = ["logo-geometry", "modern-2026", "supergraphics"];

const AUDIT_SCHEMA = objSchema("Cross-lane conceptual collision audit", {
  collisions: arrSchema("Pairs that share a silhouette, metaphor or construction; empty when all six are distinct", objSchema("Collision", {
    techniqueA: strSchema("First technique id"),
    techniqueB: strSchema("Second technique id"),
    reason: strSchema("Concrete conceptual overlap, not a word overlap"),
  })),
});

export type Collision = { techniqueA: string; techniqueB: string; reason: string };

function signature(spec: LogoConceptSpec): string {
  return [spec.conceptName, spec.silhouette, spec.negativeSpace, spec.construction]
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ");
}

function deterministicCollisions(specs: LogoConceptSpec[]): Collision[] {
  const out: Collision[] = [];
  for (let left = 0; left < specs.length; left += 1) {
    for (let right = left + 1; right < specs.length; right += 1) {
      const a = specs[left]!;
      const b = specs[right]!;
      const score = similarity(signature(a), signature(b));
      if (score > 0.42) {
        out.push({
          techniqueA: a.technique,
          techniqueB: b.technique,
          reason: `Structural signature overlap ${Math.round(score * 100)}% across name, silhouette, negative space and construction.`,
        });
      }
    }
  }
  return out;
}

export async function crossSetAudit(
  input: {
    specs: LogoConceptSpec[];
    prompts: LogoPrompt[];
    dna: BrandDNA;
    brandName: string;
    requireDistinctness?: boolean;
    lessons?: string;
  },
  deps: { client?: GeminiClient } = {},
): Promise<{ collisions: Collision[]; model: string }> {
  const deterministic = input.requireDistinctness === false ? [] : deterministicCollisions(input.specs);
  const client = deps.client ?? new GeminiClient();
  const skills = await loadSkills(SKILLS);
  let judged: Collision[] = [];
  let model = "deterministic-cross-audit";

  try {
    const result = await client.json<unknown>({
      name: "cross-lane-distinctness",
      system: "You audit six logo lanes for conceptual collision. Judge silhouettes, metaphors and construction logic, not wording. Return JSON only.",
      schema: AUDIT_SCHEMA,
      prompt: [
        skills,
        input.lessons,
        `Brand: ${input.brandName}. ${input.dna.strategy.positioning}`,
        "For each pair, ask: could a viewer confuse the two marks at 64px? Do they share the same silhouette family, the same hidden metaphor, or the same construction trick?",
        "Return collisions only for genuine conceptual overlap. Empty array means all six are distinct.",
        "LANES:",
        ...input.specs.map((spec) =>
          `- ${spec.technique}: ${spec.conceptName}. Silhouette: ${spec.silhouette}. Hidden idea: ${spec.negativeSpace}. Construction: ${spec.construction}. Prompt: ${input.prompts.find((p) => p.technique === spec.technique)?.prompt ?? ""}`,
        ),
      ].filter(Boolean).join("\n"),
      temperature: 0.15,
      parse: (raw) => {
        const row = asRecord(raw);
        if (!Array.isArray(row?.collisions)) return null;
        const list: Collision[] = row.collisions.flatMap((item) => {
          const entry = asRecord(item);
          if (!entry) return [];
          return [{
            techniqueA: str(entry.techniqueA, 40),
            techniqueB: str(entry.techniqueB, 40),
            reason: str(entry.reason, 300),
          }];
        });
        return { collisions: list };
      },
    });
    judged = (result.value as { collisions: Collision[] }).collisions;
    model = result.model;
  } catch {
    // No fabrication: keep the deterministic audit and surface it honestly.
  }

  const merged = new Map<string, Collision>();
  for (const item of [...deterministic, ...judged]) {
    if (!item.techniqueA || !item.techniqueB || item.techniqueA === item.techniqueB) continue;
    const key = [item.techniqueA, item.techniqueB].sort().join("::");
    if (!merged.has(key)) merged.set(key, item);
  }
  return { collisions: [...merged.values()], model };
}
