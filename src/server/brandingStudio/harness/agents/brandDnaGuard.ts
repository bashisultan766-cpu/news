/**
 * Brand DNA uniqueness guard.
 *
 * The architect must earn its choices from research, not from a house style.
 * This module compares a candidate identity against every saved identity in
 * the workspace and turns concrete overlaps into hard design constraints.
 */

import type { BrandDNA } from "@/lib/brandingStudio/studioTypes";

export type DnaComparison = {
  brandId: string;
  brandName: string;
  score: number;
  reasons: string[];
};

export type DnaGuardResult = {
  comparisons: DnaComparison[];
  conflicts: DnaComparison[];
  directive: string;
};

const STOP_WORDS = new Set(["the", "a", "an", "of", "and", "with", "in", "for", "from", "to", "by"]);

function tokens(value: string | undefined): Set<string> {
  return new Set(
    String(value ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

function hexes(dna: BrandDNA): Set<string> {
  return new Set((dna.colors ?? []).map((color) => color.hex.toUpperCase()));
}

function fonts(dna: BrandDNA): Set<string> {
  const typography = dna.typography;
  return new Set(
    [typography?.display, typography?.heading, typography?.body].filter(Boolean).map((name) => name!.toLowerCase()),
  );
}

/** Overlap score in [0, 1], with the concrete evidence behind it. */
export function compareDna(
  candidate: BrandDNA,
  other: { id: string; name: string; dna: BrandDNA },
): DnaComparison {
  const reasons: string[] = [];
  const candidateHexes = hexes(candidate);
  const otherHexes = hexes(other.dna);
  const sharedHexes = [...candidateHexes].filter((hex) => otherHexes.has(hex));
  const hexOverlap = candidateHexes.size && otherHexes.size
    ? sharedHexes.length / Math.min(candidateHexes.size, otherHexes.size)
    : 0;
  if (hexOverlap >= 0.5) reasons.push(`Palette overlap: ${sharedHexes.join(", ")}`);

  const sharedFonts = [...fonts(candidate)].filter((font) => fonts(other.dna).has(font));
  if (sharedFonts.length >= 2) reasons.push(`Type system overlap: ${sharedFonts.join(", ")}`);

  const archetypeSame = candidate.strategy?.archetype?.toLowerCase() === other.dna.strategy?.archetype?.toLowerCase();
  if (archetypeSame && candidate.strategy?.archetype) reasons.push(`Same archetype: ${candidate.strategy.archetype}`);

  const motifScore = overlap(tokens([candidate.shapes?.motif, candidate.shapes?.supergraphic].join(" ")),
    tokens([other.dna.shapes?.motif, other.dna.shapes?.supergraphic].join(" ")));
  if (motifScore >= 0.4) reasons.push("Repeated shape language / supergraphic vocabulary");

  const positioningScore = overlap(tokens(candidate.strategy?.positioning), tokens(other.dna.strategy?.positioning));
  if (positioningScore >= 0.45) reasons.push("Positioning language is too close");

  const proportionsSame =
    candidate.colorUsage?.primaryShare === other.dna.colorUsage?.primaryShare &&
    candidate.colorUsage?.secondaryShare === other.dna.colorUsage?.secondaryShare;
  if (proportionsSame) reasons.push("Identical colour proportions");

  const raw = hexOverlap * 2 + sharedFonts.length * 0.6 + (archetypeSame ? 1 : 0) +
    motifScore * 1.5 + positioningScore * 1.5 + (proportionsSame ? 0.5 : 0);
  return {
    brandId: other.id,
    brandName: other.name,
    score: Math.round(Math.min(1, raw / 5) * 100) / 100,
    reasons,
  };
}

/** Deterministic, strategy-appropriate proportions — never the default 60/30/10. */
export function proportionRule(seed: string, dna: BrandDNA): { primaryShare: number; secondaryShare: number; accentShare: number; rule: string } {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const options = [
    { primaryShare: 72, secondaryShare: 22, accentShare: 6 },
    { primaryShare: 48, secondaryShare: 42, accentShare: 10 },
    { primaryShare: 84, secondaryShare: 13, accentShare: 3 },
    { primaryShare: 55, secondaryShare: 35, accentShare: 10 },
    { primaryShare: 65, secondaryShare: 28, accentShare: 7 },
    { primaryShare: 40, secondaryShare: 45, accentShare: 15 },
  ];
  const chosen = options[hash % options.length]!;
  return {
    ...chosen,
    rule: `${chosen.primaryShare}/${chosen.secondaryShare}/${chosen.accentShare} is a starting discipline chosen for this brand only; justify it from ${dna.strategy?.positioning || "the client's positioning"} and adjust it when the application demands it.`,
  };
}

/**
 * Build a hard directive for the Identity Architect. Conflicts (score >= 0.45)
 * produce explicit bans; every brand gets the no-house-style instruction.
 */
export function guardIdentity(
  candidateName: string,
  others: readonly { id: string; name: string; dna: BrandDNA }[],
): DnaGuardResult {
  const evaluated = others.map((item) => {
    // A clone is detected from the strategic facts available before the new
    // DNA exists, so we compare the other brand against itself only to collect
    // its banned vocabulary. The final score is computed by compareDna once the
    // candidate DNA is parsed (see `evaluateDraft`).
    return {
      brandId: item.id,
      brandName: item.name,
      score: 0,
      reasons: [
        `Do not reuse ${item.dna.colors.map((color) => color.hex).join(", ")} from ${item.name}.`,
        `Do not reuse the type pairing ${[item.dna.typography.display, item.dna.typography.body].filter(Boolean).join(" / ")}.`,
        `Do not reuse the ${item.dna.strategy.archetype} archetype or the shape language "${item.dna.shapes.motif}" without a genuinely different strategic reason.`,
      ],
    } satisfies DnaComparison;
  });
  return {
    comparisons: evaluated,
    conflicts: [],
    directive: [
      "BRAND DNA ORIGINALITY MANDATE (enforced):",
      ...evaluated.flatMap((item) => item.reasons.map((reason) => `- ${reason}`)),
      "- Choose colour proportions from THIS brand's strategy. 60/30/10 is NOT a default; use an appropriate ratio such as 72/22/6, 48/42/10 or 84/13/3 and explain why.",
      "- Do not copy the monogram idea, geometry, tagline cadence or application template of any other project.",
      "- A similar aesthetic is allowed only when a specific strategic reason is stated and the execution is explicitly differentiated.",
    ].join("\n"),
  };
}

/** Post-generation check: rejects saved DNA that is too close to an existing one. */
export function evaluateDraft(
  candidate: BrandDNA,
  others: readonly { id: string; name: string; dna: BrandDNA }[],
): DnaGuardResult {
  const comparisons = others.map((other) => compareDna(candidate, other));
  const conflicts = comparisons.filter((item) => item.score >= 0.45);
  return { comparisons, conflicts, directive: conflicts.length
    ? `DNA SIMILARITY ALERT: ${conflicts.map((item) => `${item.brandName} (${item.score}): ${item.reasons.join("; ")}`).join(" | ")}`
    : "DNA ORIGINALITY CHECK: no excessive overlap with saved brands." };
}
