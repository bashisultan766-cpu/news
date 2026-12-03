import { describe, expect, it } from "vitest";
import type { NameCheckReport } from "@/lib/nameChecker/types";
import { BrandingError } from "../errors";
import {
  buildSuggestPrompt,
  suggestNames,
  withTenAlternatives,
} from "../nameSuggestions";

function textResponse(value: unknown): unknown {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return { candidates: [{ content: { parts: [{ text }] } }] };
}

const ARCHETYPES = [
  "Modern Tech",
  "Cultural / Regional Resonance",
  "Abstract Global",
  "Compound / Invented",
  "Minimalist Luxury",
];

function names(count: number, prefix = "Name"): { name: string; rationale: string; archetype: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `${prefix} ${index + 1}`,
    rationale: `Distinct rationale number ${index + 1}.`,
    archetype: ARCHETYPES[index % ARCHETYPES.length]!,
  }));
}

const report: NameCheckReport = {
  id: "check_test",
  name: "Taken Name",
  slug: "takenname",
  verdict: "taken",
  summary: "Conflicts were found.",
  reasons: ["Domain registered."],
  domains: [],
  web: {
    status: "error", provider: "", query: "", conflicts: [], resultCount: 0,
    note: "unavailable", errors: [], checkedAt: "2026-01-01T00:00:00.000Z",
  },
  presence: {
    ok: false,
    evidence: [],
    channels: { web: "unverified", socialDirect: "unverified" },
    checkedAt: "2026-01-01T00:00:00.000Z",
  },
  registries: [],
  suggestions: ["Existing One", "Existing Two"],
  coverage: {
    domainsDefinitive: 0, domainsTotal: 0, webResponded: false,
    registriesDefinitive: 0, registriesTotal: 0, complete: false,
  },
  stages: [],
  checkedAt: "2026-01-01T00:00:00.000Z",
  durationMs: 1,
  cached: false,
  persisted: false,
};

describe("name suggestions", () => {
  it("lets the naming model choose territories instead of forcing five archetypes", () => {
    const prompt = buildSuggestPrompt({
      description: "Technical outerwear",
      industry: "Apparel",
      audience: "Urban hikers",
    });
    expect(prompt).toMatch(/choose your own naming territories/i);
    expect(prompt).not.toContain("five agency archetypes");
    expect(prompt).toContain("Technical outerwear");
    expect(prompt).toContain("Apparel");
    expect(prompt).toContain("Urban hikers");
  });

  it("returns model-written names with rationales, without a forced count", async () => {
    const result = await suggestNames(
      { description: "Technical outerwear", industry: "Apparel", audience: "Urban hikers" },
      { generate: async () => textResponse({ names: names(10) }) },
    );
    expect(result.names).toHaveLength(10);
    expect(result.names[0]).toEqual({
      name: "Name 1",
      rationale: "Distinct rationale number 1.",
      archetype: "Modern Tech",
    });
    expect(result.model).toBeTruthy();
  });

  it("keeps fewer strong names and fails honestly only when none are usable", async () => {
    const fewer = await suggestNames(
      { description: "x", industry: "y", audience: "z" },
      { generate: async () => textResponse({ names: names(3) }) },
    );
    expect(fewer.names).toHaveLength(3);
    await expect(
      suggestNames(
        { description: "x", industry: "y", audience: "z" },
        { generate: async () => textResponse({ names: [] }) },
      ),
    ).rejects.toBeInstanceOf(BrandingError);
  });

  it("pads alternatives to ten with a real Gemini call, de-duplicating", async () => {
    const padded = await withTenAlternatives(report, {
      generate: async () => textResponse(["Existing One", ...Array.from({ length: 10 }, (_, i) => `Fresh ${i + 1}`)]),
    });
    expect(padded.suggestions).toHaveLength(10);
    expect(padded.suggestions?.slice(0, 2)).toEqual(["Existing One", "Existing Two"]);
    expect(padded.suggestions).toContain("Fresh 8");
    expect(padded.suggestions?.filter((name) => name === "Existing One")).toHaveLength(1);
  });

  it("preserves the original alternatives when Gemini is unavailable", async () => {
    const unchanged = await withTenAlternatives(report, {
      generate: async () => { throw new Error("offline"); },
    });
    expect(unchanged.suggestions).toEqual(["Existing One", "Existing Two"]);
  });
});
