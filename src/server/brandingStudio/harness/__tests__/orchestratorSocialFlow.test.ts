import { describe, expect, it, vi } from "vitest";
import { ASPECT_RATIOS } from "@/lib/brandingStudio/types";
import type { BrandDNA, ChatBrand } from "@/lib/brandingStudio/studioTypes";
import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { GeminiClient } from "../../geminiClient";
import { harnessOrchestrator } from "../orchestrator";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const HEX = "#101820";
const dna = {
  id: "dna_social",
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark" }, { role: "Accent", hex: "#2F7A63", name: "Emerald", usage: "Accent" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates; emerald punctuates." },
  shapes: { motif: "arc", supergraphic: "A repeating loaded brush arc", grid: "8pt" },
  strategy: {
    archetype: "Creator", archetypeRationale: "Tools for makers.", positioning: "Archival precision for working painters.",
    audience: "Professional painters", emotionalTriggers: ["craft"], clichesToAvoid: ["splatter"],
    visualMetaphors: ["loaded brush"], brandStory: "A studio-led pigment company built around repeatable material behaviour.",
    pillars: ["Craft", "Precision"], tone: "Direct and restrained",
  },
  typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter" },
  voice: "Precise, practical and quietly confident.",
} as unknown as BrandDNA;

const brand = {
  id: "brand_social",
  profile: { name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Luxury", colors: HEX, description: "Archival paints." },
  dna,
} as ChatBrand;

function posts() {
  return ASPECT_RATIOS.map((ratio, index) => ({
    ratio,
    layout: ["Hero Product / Service", "Bold Typographic Statement", "Feature & Facility Highlight", "Promotional Announcement"][index],
    headline: `Built for stroke ${index + 1}`,
    subhead: "Archival pigment that behaves the same every time.",
    cta: "Explore the range",
    caption: "A short studio note about material honesty, consistency and the calm confidence of a reliable pigment. Explore the range.",
    hashtags: ["#studiopractice", "#archivalpigment"],
    prompt: `A ${ratio} social campaign poster for Raw Painter with a flat ${HEX} field, one loaded brush arc supergraphic, exact palette hexes, clean copy space, crisp flat vector hierarchy, no flyer clutter, no gibberish text, no watermark.`,
  }));
}

describe("gated social campaign flow", () => {
  it("gates the campaign through the critic and forwards all four aspect ratios", async () => {
    const campaignPosts = posts();
    let criticCalls = 0;
    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        expect(call.prompt).toContain(dna.shapes.supergraphic);
        if (call.name === "social-campaign") {
          return { value: call.parse({ posts: campaignPosts }), model: "test", attempts: 1 };
        }
        if (call.name === "creative-director-verdict") {
          criticCalls += 1;
          const sub = { geometryCraft: 9, distinctness: 9, brandDnaFidelity: 9.4, modernRestraint: 9, modelRenderability: 9.1 };
          const ids = [...new Set([...call.prompt.matchAll(/\[(post_[^\]]+)\]/g)].map((match) => match[1]!))];
          return { value: call.parse({ verdicts: ids.map((id) => ({ id, status: "APPROVED", subScores: sub, issues: [], refinedPrompt: "" })) }), model: "test", attempts: 1 };
        }
        throw new Error(`Unexpected harness call: ${call.name}`);
      },
    } as unknown as GeminiClient;

    const ratiosSeen: string[] = [];
    const render = vi.fn(async (input: { prompt: string; aspectRatio?: string }) => {
      ratiosSeen.push(input.aspectRatio ?? "none");
      return { bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test-render" };
    });
    const save = vi.fn(async (_bytes: Uint8Array, _mime: string, _kind: string): Promise<GeneratedAsset> => ({
      id: "asset_post", url: "/api/branding/assets/asset_post", mime: "image/png",
      bytes: PNG.length, createdAt: new Date().toISOString(), kind: "post",
    }));

    const result = await harnessOrchestrator.socialCampaign(
      { brand, ratios: [...ASPECT_RATIOS], audience: "Professional painters", facilities: "Archival pigments" },
      { client, save, render: render as never },
    );

    expect(criticCalls).toBe(1);
    expect(result).toHaveLength(4);
    expect(result.map((post) => post.ratio)).toEqual([...ASPECT_RATIOS]);
    expect(result.every((post) => post.status === "ok" && post.asset)).toBe(true);
    expect(ratiosSeen).toEqual([...ASPECT_RATIOS]);
    expect(save.mock.calls.every((call) => call[2] === "post")).toBe(true);
  });
});
