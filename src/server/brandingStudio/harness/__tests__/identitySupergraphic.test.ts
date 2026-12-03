import { describe, expect, it } from "vitest";
import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { BrandDNA } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { BrandStrategy } from "@/lib/brandingStudio/studioTypes";
import type { GeminiClient } from "../../geminiClient";
import { identityArchitect } from "../agents/identityArchitect";

const profile: BrandProfile = {
  name: "Raw Painter", industry: "Art supplies", audience: "Professional painters",
  vibe: "Minimalist", colors: "#101820", description: "Archival pigment paints.",
};

const SUPERGRAPHIC = "One 12-unit loaded-brush arc repeats across the box lid and crops to a single corner notch in the 64px avatar.";

const identityRaw = {
  taglines: ["Pigment with intent.", "Built for the second stroke.", "Nothing decorative.", "The studio standard.", "Colour you can trust."],
  palette: [
    { role: "Primary", hex: "#101820", name: "Ink", usage: "Primary mark field." },
    { role: "Secondary", hex: "#E8E2D4", name: "Ground", usage: "Secondary fields." },
    { role: "Accent", hex: "#2F7A63", name: "Emerald", usage: "Accent cuts only." },
    { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backgrounds." },
    { role: "Dark", hex: "#0A0C0F", name: "Carbon", usage: "Deep surfaces." },
    { role: "Highlight", hex: "#C6A15B", name: "Ochre", usage: "Ephemeral badges." },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "Geometric display with neutral body." },
  voice: "Precise, practical and quietly confident about material truth.",
  strategy: {
    positioning: "Archival precision for working painters.",
    story: "An exacting range of studio instruments built around repeatable behaviour.",
    audience: "Professional painters.", pillars: ["Craft", "Precision", "Honesty"],
  },
  shapes: {
    motif: "Loaded brush arc", geometry: "Circles", corners: "One sharp cut",
    pattern: "Matte bands", usage: "Packaging and signage",
    supergraphic: SUPERGRAPHIC,
    grid: "12-unit arc grid; 48 pt macro module; all crops snap to the arc.",
  },
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  typography: {
    displayRules: "Tight display.", bodyRules: "1.5 leading.",
    letteringCharacter: "One cut terminal.", tone: "Technical",
  },
  rationale: {
    palette: "Ink for permanence.", fonts: "Geometric display.",
    shapes: "Arc from the brush.", voice: "Precision not hype.",
  },
};

function fakeClient(sink: { prompt?: string; schema?: unknown; maxOutputTokens?: number }): GeminiClient {
  return {
    json: async (call: {
      name: string;
      prompt: string;
      schema?: unknown;
      maxOutputTokens?: number;
      parse: (raw: unknown) => unknown;
    }) => {
      sink.prompt = call.prompt;
      sink.schema = call.schema;
      sink.maxOutputTokens = call.maxOutputTokens;
      return { value: call.parse(identityRaw), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

describe("Identity Architect unblocked JSON generation", () => {
  it("uses the prompt contract (no deep schema), a generous token budget and parses the custom copy", async () => {
    const sink: { prompt?: string; schema?: unknown; maxOutputTokens?: number } = {};
    const kit = await identityArchitect(
      {
        profile,
        dossier: { id: "dossier_1" } as unknown as ResearchDossier,
        strategy: { positioning: "Archival precision." } as unknown as BrandStrategy,
      },
      { client: fakeClient(sink) },
    );

    expect(sink.schema).toBeUndefined();
    expect(sink.maxOutputTokens).toBeGreaterThanOrEqual(8192);
    expect(sink.prompt).toContain("supergraphic");
    expect(sink.prompt).toContain("grid");
    expect(sink.prompt).toContain("colorSystem");

    const dna = kit.dna as BrandDNA;
    expect(dna.shapes.supergraphic).toBe(SUPERGRAPHIC);
    expect(dna.shapes.grid).toContain("12-unit");
    expect(dna.shapes.supergraphic).not.toContain("A proprietary The");
  });

  it("keeps the fallback grammatical when no supergraphic is returned", async () => {
    const raw = { ...identityRaw, shapes: { ...identityRaw.shapes, supergraphic: "", grid: "" } };
    const client = {
      json: async (call: { parse: (raw: unknown) => unknown }) => ({
        value: call.parse(raw), model: "test", attempts: 1,
      }),
    } as unknown as GeminiClient;
    const kit = await identityArchitect(
      {
        profile,
        dossier: { id: "dossier_1" } as unknown as ResearchDossier,
        strategy: { positioning: "Archival precision." } as unknown as BrandStrategy,
      },
      { client },
    );
    const supergraphic = (kit.dna as BrandDNA).shapes.supergraphic;
    expect(supergraphic).toMatch(/A proprietary supergraphic derived from loaded brush arc/i);
    expect(supergraphic).not.toContain("A proprietary The");
  });
});
