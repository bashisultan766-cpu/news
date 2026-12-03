import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOGO_TECHNIQUES, type BrandDNA, type ChatBrand, type ChatLogo, type CollateralAsset } from "@/lib/brandingStudio/studioTypes";
import type { GeneratedAsset, BrandProfile } from "@/lib/brandingStudio/types";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../../geminiClient";
import {
  createChat,
  getChat,
  replaceBrandAsset,
  resetChatStore,
  saveChat,
} from "../../studioChat/store";
import { resetLearningStore } from "../learningStore";
import { harnessOrchestrator } from "../orchestrator";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const HEX = "#101820";
let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "per-card-retry-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
  await resetLearningStore();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await resetLearningStore();
  await rm(dir, { recursive: true, force: true });
});

const dna = {
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark field" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  shapes: { motif: "arc", geometry: "Circles", supergraphic: "Repeating arc" },
  typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter" },
  strategy: { positioning: "Archival precision for working painters.", archetype: "Creator" },
} as unknown as BrandDNA;
const dossier = { id: "dossier_1", symbolStory: "One fused arc." } as unknown as ResearchDossier;
const profile: BrandProfile = {
  name: "Raw Painter", industry: "Art supplies", audience: "Painters", vibe: "Minimalist",
  colors: HEX, description: "Archival paints.",
};

function logo(id: string, status: "ok" | "error" = "error"): ChatLogo {
  const meta = LOGO_TECHNIQUES[0]!;
  return {
    id, technique: meta.id, label: meta.label, conceptName: "Shared Stem",
    rationale: "Two stems share one spine.",
    concept: {
      technique: meta.id, label: meta.label, conceptName: "Shared Stem",
      rationale: "Two stems share one spine.", construction: meta.constructionBrief,
      silhouette: "One solid silhouette.", negativeSpace: "One erased counter.", colorPlan: `${HEX} on paper.`,
    },
    prompt: "", negativePrompt: "", critique: {
      technique: meta.id, approved: false, score: 0, issues: [], model: "none", source: "fallback",
    },
    asset: null, status, note: status === "error" ? "Render failed" : undefined,
    ...(status === "error" ? { retryable: true } : {}), versions: [], createdAt: new Date().toISOString(),
  };
}

function collateral(id: string): CollateralAsset {
  return {
    id, kind: "box", label: "Product Box", conceptName: "Product Box",
    rationale: "The palette owns the retail field.",
    construction: "A matte box with one signature field.",
    prompt: "", negativePrompt: "", critique: {
      technique: "modular-emblem", approved: false, score: 0, issues: [], model: "none", source: "fallback",
    },
    asset: null, status: "error", note: "Render failed", retryable: true,
    versions: [], createdAt: new Date().toISOString(),
  };
}

function brandWith(logos: ChatLogo[], collateralItems: CollateralAsset[]): ChatBrand {
  return {
    id: "brand_test", profile, dna, dossier, kit: {} as never,
    marketResearch: {} as never, logos, collateral: collateralItems,
    socialPosts: [], activeLogoId: undefined, createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

const GOOD_PROMPT = `Interlocking mark for Raw Painter. Two solid uppercase stems share one vertical spine and one bridge, one erased counter, exact ${HEX} fill on a flat paper field, crisp flat vector edges, one bold silhouette, mark fills sixty percent of the frame, no text, no gradient, no watermark, no bevel.`;

function fakeClient(): GeminiClient {
  return {
    json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
      if (call.name === "logo-craft-lane") return { value: call.parse({
        technique: "interlocking", conceptName: "Shared Stem",
        rationale: "Two uppercase stems share one vertical spine and one erased counter.",
        construction: LOGO_TECHNIQUES[0]!.constructionBrief, silhouette: "One solid silhouette with one cut.",
        negativeSpace: "One erased counter inside the mass.", colorPlan: `${HEX} on paper.`,
      }), model: "test", attempts: 1 };
      if (call.name === "logo-prompts") return { value: call.parse({ prompts: [{
        technique: "interlocking", prompt: GOOD_PROMPT, negativePrompt: "no gradient",
        composition: "Centred", typography: "Custom",
      }] }), model: "test", attempts: 1 };
      if (call.name.startsWith("collateral-craft-")) return { value: call.parse({ concepts: [{
        conceptName: "Product Box", rationale: "The palette owns the retail field.",
        construction: "A matte box with one signature field.", colorPlan: `${HEX} on paper.`,
      }] }), model: "test", attempts: 1 };
      if (call.name.startsWith("collateral-prompt-")) return { value: call.parse({ prompts: [{
        technique: "modular-emblem", prompt: GOOD_PROMPT, negativePrompt: "no gradient",
        composition: "Studio flat-lay", typography: "Brand type system",
      }] }), model: "test", attempts: 1 };
      if (call.name === "creative-director-verdict") {
        const audit = call.prompt.split("ITEMS TO AUDIT:")[1] ?? "";
        const id = audit.match(/\[([a-z-]+)\]/)?.[1] ?? "interlocking";
        const score = { geometryCraft: 9, distinctness: 9, brandDnaFidelity: 9, modernRestraint: 9, modelRenderability: 9 };
        return { value: call.parse({ verdicts: [{
          id, status: "APPROVED", subScores: score, issues: [], refinedPrompt: "",
        }] }), model: "test", attempts: 1 };
      }
      throw new Error(`Unexpected harness call: ${call.name}`);
    },
  } as unknown as GeminiClient;
}

function render() {
  return vi.fn(async () => ({
    bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test-render",
  }));
}
function save() {
  return vi.fn(async (_bytes: Uint8Array, _mime: string, kind: string): Promise<GeneratedAsset> => ({
    id: `asset_${Math.random().toString(36).slice(2, 9)}`, url: "/api/branding/assets/generated",
    mime: "image/png", bytes: 10, kind: kind as GeneratedAsset["kind"], createdAt: new Date().toISOString(),
  }));
}

describe("independent per-card asset retry", () => {
  it("replaceBrandAsset keeps concurrent logo and collateral updates in one chat", async () => {
    const chat = createChat("Retry chat");
    await saveChat({ ...chat, brands: [brandWith([logo("logo_a"), logo("logo_b")], [collateral("col_box"), collateral("col_shopper")])] });

    const nextLogoA = { ...logo("logo_a"), status: "ok" as const, note: undefined };
    const nextLogoB = { ...logo("logo_b"), status: "ok" as const, note: undefined };
    const nextBox = { ...collateral("col_box"), status: "ok" as const, note: undefined };
    const nextShopper = { ...collateral("col_shopper"), status: "ok" as const, note: undefined };

    await Promise.all([
      replaceBrandAsset(chat.id, "brand_test", "logo", "logo_a", nextLogoA),
      replaceBrandAsset(chat.id, "brand_test", "logo", "logo_b", nextLogoB),
      replaceBrandAsset(chat.id, "brand_test", "collateral", "col_box", nextBox),
      replaceBrandAsset(chat.id, "brand_test", "collateral", "col_shopper", nextShopper),
    ]);

    const saved = await getChat(chat.id);
    const brand = saved?.brands[0];
    expect(brand?.logos.map((item) => item.id)).toEqual(["logo_a", "logo_b"]);
    expect(brand?.logos.map((item) => item.status)).toEqual(["ok", "ok"]);
    expect(brand?.collateral.map((item) => item.id)).toEqual(["col_box", "col_shopper"]);
    expect(brand?.collateral.map((item) => item.status)).toEqual(["ok", "ok"]);
    expect(saved?.messages).toEqual([]);
  });

  it("regenerateLogo preserves the card id and never mutates chat messages", async () => {
    const chat = createChat("Logo retry chat");
    const original = logo("logo_failed");
    const brand = brandWith([original], []);
    const message = { id: "msg_existing", role: "user" as const, content: "Build Raw Painter", kind: "text" as const, createdAt: new Date().toISOString() };
    await saveChat({ ...chat, messages: [message], brands: [brand] });

    const next = await harnessOrchestrator.regenerateLogo(brand, original, { client: fakeClient(), render: render() as never, save: save() as never });
    expect(next.id).toBe("logo_failed");
    expect(next.status).toBe("ok");
    expect(next.asset).not.toBeNull();
    await replaceBrandAsset(chat.id, "brand_test", "logo", "logo_failed", next);

    const saved = await getChat(chat.id);
    expect(saved?.messages).toEqual([message]);
    expect(saved?.brands[0]?.logos).toHaveLength(1);
    expect(saved?.brands[0]?.logos[0]).toMatchObject({ id: "logo_failed", status: "ok" });
  });

  it("regenerateCollateral preserves the card id and never mutates chat messages", async () => {
    const chat = createChat("Collateral retry chat");
    const original = collateral("col_box");
    const brand = brandWith([], [original]);
    const message = { id: "msg_existing", role: "user" as const, content: "Build Raw Painter", kind: "text" as const, createdAt: new Date().toISOString() };
    await saveChat({ ...chat, messages: [message], brands: [brand] });

    const next = await harnessOrchestrator.regenerateCollateral(brand, original, { client: fakeClient(), render: render() as never, save: save() as never });
    expect(next.id).toBe("col_box");
    expect(next.status).toBe("ok");
    expect(next.asset).not.toBeNull();
    await replaceBrandAsset(chat.id, "brand_test", "collateral", "col_box", next);

    const saved = await getChat(chat.id);
    expect(saved?.messages).toEqual([message]);
    expect(saved?.brands[0]?.collateral).toHaveLength(1);
    expect(saved?.brands[0]?.collateral[0]).toMatchObject({ id: "col_box", status: "ok" });
  });
});
