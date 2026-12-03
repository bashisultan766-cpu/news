import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/nameChecker", () => ({
  runNameCheck: async ({ name }: { name: string }) => ({
    id: `check_${name}`, name, verdict: "clear", summary: "No direct conflict detected.",
    reasons: [], domains: [], web: { sources: [] },
    presence: { ok: true, evidence: [], channels: { web: "live-web", socialDirect: "unverified" }, checkedAt: new Date().toISOString() },
    registries: [], suggestions: [], coverage: {}, stages: [],
    checkedAt: new Date().toISOString(), durationMs: 1, cached: false, persisted: false,
  }),
}));

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import type { HarnessEvent } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../geminiClient";
import { harnessOrchestrator } from "../harness/orchestrator";
import { createChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
).toString("base64");
const HEX = "#101820";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "master-workflow-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await rm(dir, { recursive: true, force: true });
});

const noopSave = async (): Promise<GeneratedAsset> => ({
  id: "asset_x", url: "/api/branding/assets/asset_x", mime: "image/png", bytes: 10,
  createdAt: new Date().toISOString(), kind: "logo",
});

function clientWith(handlers: Record<string, unknown>): GeminiClient {
  return {
    json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
      const entry = handlers[call.name];
      const value = typeof entry === "function"
        ? await (entry as (call: { name: string; prompt: string }) => unknown)(call)
        : entry;
      if (value === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
      return { value: call.parse(value), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

async function freshChat() {
  return saveChat(createChat("Untitled brand chat"));
}

const strategyRaw = {
  archetype: "Creator", archetypeRationale: "Made for makers.", positioning: "Precision tools for working painters, built around repeatable material truth and quiet confidence in the studio.",
  audience: "Professional painters", emotionalTriggers: ["craft"], clichesToAvoid: ["splatter"],
  visualMetaphors: ["loaded brush", "flat pigment", "open frame"], brandStory: "A studio-led pigment company built around repeatable behaviour and honest material truth for working painters.",
  pillars: ["Craft", "Precision", "Honesty"], tone: "Direct", audienceInsights: ["Consistency matters"],
  keywordThemes: ["pigment"], visualSignals: ["bold arc", "flat rectangle", "open frame"], competitorNames: ["Winsor & Newton"],
  positioningGaps: ["clinical without sterile"], symbolStory: "The initials fuse into a loaded brush arc that survives a sixteen pixel favicon and a two metre sign.",
};
const identityRaw = {
  ...strategyRaw,
  taglines: ["Pigment with intent.", "Built for the second stroke.", "Nothing decorative.", "The studio standard.", "Colour you can trust."],
  palette: [
    { role: "Primary", hex: HEX, name: "Ink", usage: "Primary mark." },
    { role: "Secondary", hex: "#E8E2D4", name: "Ground", usage: "Secondary fields." },
    { role: "Accent", hex: "#2F7A63", name: "Emerald", usage: "Accent." },
    { role: "Background", hex: "#F5F2EA", name: "Paper", usage: "Backgrounds." },
    { role: "Dark", hex: "#0A0C0F", name: "Carbon", usage: "Dark surfaces." },
    { role: "Highlight", hex: "#C6A15B", name: "Ochre", usage: "Badges only." },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "Geometric and neutral." },
  voice: "Precise, practical and quietly confident about material truth.",
  strategy: { positioning: "Archival precision for painters.", story: "A small exacting range built around repeatable material behaviour and honest craft.", audience: "Professional painters", pillars: ["Craft", "Precision", "Honesty"] },
  shapes: { motif: "Loaded brush arc", geometry: "Circles", corners: "One sharp cut", pattern: "Matte bands", usage: "Packaging and signage" },
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  typography: { displayRules: "Tight display.", bodyRules: "1.5 leading.", letteringCharacter: "One cut terminal.", tone: "Technical" },
  rationale: { palette: "Ink for permanence.", fonts: "Geometric display.", shapes: "Arc from brush.", voice: "Precision not hype." },
  styleDirection: { finish: "Matte", mood: "Quiet confidence", imagery: "Studio still life", dos: ["One focal mass"], donts: ["No gradients"] },
  kitApplications: { deliverables: ["Brand sheet", "Logo suite"], applications: ["Packaging", "Labels", "Merchandise"] },
};

describe("master workflow", () => {
  it("honors exact requested name counts with verification groups", async () => {
    const one = await freshChat();
    const oneResult = await runChatTurn(
      one.id,
      { message: "Give me a unique name for a modern wall paint company", action: "auto" },
      { save: noopSave, client: clientWith({
        "intent-router": { action: "brainstorm-names", confidence: "high", rationale: "Naming" },
        "brand-name-brainstorm": { names: [{ name: "Velox Peak", positioning: "Modern performance paint." }], reply: "Here is one idea." },
        "chat-title": { title: "Paint Naming" },
      }) },
    );
    expect(oneResult.chat.nameCandidates).toHaveLength(1);
    expect(oneResult.chat.nameCandidates?.[0]?.verification).toBe("verified-unique");

    const ten = await freshChat();
    const names = ["Velox Peak", "Mineral Veil", "Raw Pigment", "Ashgrove", "Studio Chalk", "Ironbank", "Cobalt Field", "Limewash", "Earthline", "Matteform"].map((name, index) => ({ name, positioning: `Wall paint direction ${index + 1}.` }));
    const tenResult = await runChatTurn(
      ten.id,
      { message: "Give me 10 names", action: "auto" },
      { save: noopSave, client: clientWith({
        "intent-router": { action: "brainstorm-names", confidence: "high", rationale: "Naming" },
        "brand-name-brainstorm": { names, reply: "Pick one." },
        "chat-title": { title: "Ten Paint Names" },
      }) },
    );
    expect(tenResult.chat.nameCandidates).toHaveLength(10);
    expect(tenResult.message.content).toContain("Verified Unique");
  });

  it("resolves 'brand 7' deterministically and streams the full event contract", async () => {
    const chat = await saveChat({ ...(await createChat()), nameCandidates: Array.from({ length: 10 }, (_, index) => ({
      name: `Candidate ${index + 1}`, positioning: `Position ${index + 1}`, verification: "verified-unique" as const, reason: "Clear",
    })) });

    const events: HarnessEvent[] = [];
    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockImplementation(async (input, deps) => {
      const brand = {
        id: "brand_stream", profile: input.profile, dna: { colors: [], strategy: { archetype: "Creator", positioning: "x" }, shapes: {}, typography: {} },
        kit: {}, dossier: {}, logos: [], socialPosts: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      } as never;
      deps.emit?.({ type: "progress", percent: 35, label: "Brand Sheet ready", completedLogos: 0, totalLogos: 2 });
      deps.emit?.({ type: "brand_dna", brand });
      for (let index = 1; index <= 2; index += 1) {
        deps.emit?.({ type: "logo_ready", brandId: "brand_stream", logo: { id: `logo_${index}` }, index, total: 2 });
      }
      return {
        brandId: "brand_stream", profile: input.profile,
        strategy: {} as never, dossier: {} as never, dna: {} as never, kit: {} as never,
        logos: [{ id: "logo_1" }, { id: "logo_2" }] as never, collateral: [], marketResearch: {} as never, trace: [], agencyKit: {} as never,
      };
    });

    const result = await runChatTurn(
      chat.id,
      { message: "Build brand 7 with 2 logos", action: "auto", fullBrandingAuthorized: true },
      {
        save: noopSave,
        emit: (event) => events.push(event),
        client: clientWith({
          "intent-router": { action: "create-brand", candidateIndex: 7, confidence: "high", rationale: "Selection" },
          "brand-brief": { brands: [{ name: "Candidate 7" }], note: "" },
          "chat-title": { title: "Candidate Seven" },
        }),
      },
    );

    expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({ profile: expect.objectContaining({ name: "Candidate 7" }), logoCount: 2 }), expect.anything());
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(["chat_ack", "progress", "brand_dna", "logo_ready", "complete"]));
    expect(events.filter((event) => event.type === "logo_ready")).toHaveLength(2);
    expect(result.message.content).toContain("Build complete!");
    createSpy.mockRestore();
  });

  it("keeps a failed logo lane isolated while the Brand Sheet and other logos survive", async () => {
    const chat = await freshChat();
    let renders = 0;
    const events: HarnessEvent[] = [];
    const client = clientWith({
      "intent-router": { action: "create-brand", confidence: "high", rationale: "Brief" },
      "brand-brief": { brands: [{ name: "Shift Metric" }], note: "" },
      "market-research": { competitors: [{ name: "Local Athletic", positioning: "Performance retail." }, { name: "Global Benchmark", positioning: "Premium performance." }], trends: ["Matte finishes", "Grid systems"], cliches: ["Generic swoosh", "Neon glow"], differentiation: "Own one device.", audience: "Active buyers" },
      "collateral-craft-box": { concepts: [{ conceptName: "Studio Box", rationale: "The locked palette owns the retail field and the supergraphic wraps one side panel.", construction: "A matte retail box with one signature field and the mark at twenty percent scale.", colorPlan: "#101820 on paper." }] },
      "collateral-craft-shopper": { concepts: [{ conceptName: "Carry Bag", rationale: "The signature stripe carries the brand across the retail bag.", construction: "A matte carry bag with one signature stripe and a centred mark.", colorPlan: "#101820 on paper." }] },
      "collateral-craft-stickers-tags": { concepts: [{ conceptName: "Tag Set", rationale: "One repeating module unifies stickers, tags and labels.", construction: "A die-cut sticker sheet and embossed hang tag using one supergraphic module.", colorPlan: "#101820 on paper." }] },
      "collateral-craft-stationery": { concepts: [{ conceptName: "Unboxing Kit", rationale: "TheThank-you card and tape repeat the brand device.", construction: "A thank-you card, seal tape and business card flat-lay on matte stock.", colorPlan: "#101820 on paper." }] },
      "collateral-prompt-box": { prompts: [{ technique: "modular-emblem", prompt: "A realistic matte retail product box for Shift Metric with a flat #101820 field, the supergraphic continuing onto one side panel and the mark centred at twenty percent scale, softbox lighting and a seamless backdrop, no gradient, no watermark, no gibberish text.", negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system" }] },
      "collateral-prompt-shopper": { prompts: [{ technique: "modular-emblem", prompt: "A matte retail carry bag for Shift Metric with one signature stripe, a centred mark and a generous empty field, softbox lighting and a seamless studio backdrop, no gradient, no watermark, no gibberish text.", negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system" }] },
      "collateral-prompt-stickers-tags": { prompts: [{ technique: "modular-emblem", prompt: "A die-cut vinyl sticker sheet, one embossed hang tag and one printed label for Shift Metric using a repeating supergraphic module, exact #101820 palette, matte substrate and softbox lighting, no gradient, no watermark, no gibberish text.", negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system" }] },
      "collateral-prompt-stationery": { prompts: [{ technique: "modular-emblem", prompt: "A branded thank-you card, packaging seal tape and business card flat-lay for Shift Metric on matte stock with exact #101820 colour blocking, softbox lighting and gentle contact shadow, no gradient, no watermark, no gibberish text.", negativePrompt: "no gradient", composition: "Studio flat-lay", typography: "Brand type system" }] },
      "brand-strategy": strategyRaw,
      "identity-system": identityRaw,
      "logo-craft-lane": (call: { prompt: string }) => {
        const technique = call.prompt.includes("Negative-Space") ? "negative-space" : "interlocking";
        return {
          concepts: [{
            technique,
            conceptName: technique === "interlocking" ? "Fused SM" : "Hidden Arc SM",
            rationale: "The initials fuse into one geometry derived from the studio arc and material truth.",
            construction: "Fuse S and M on a shared stem, erase one counter and bridge the remaining arm with one optical correction.",
            silhouette: "One solid continuous mass with a single erased counter.",
            negativeSpace: "One hidden arc carved inside the mass.",
            colorPlan: `${HEX} on paper.`,
          }],
        };
      },
      "logo-prompts": (call: { prompt: string }) => {
        const technique = call.prompt.match(/- (interlocking|negative-space) \(/)?.[1] ?? "interlocking";
        return { prompts: [{
          technique,
          prompt: `A precise ${technique} SM monogram for Shift Metric with one shared vertical stem, one erased counter and a bridged diagonal arm that reads as a single fused mark at sixty four pixels. Exact ${HEX} fill on a flat paper field, crisp vector edges, optical balance, mark at sixty percent scale, no text, no gradient, no watermark, no bevel.`,
          negativePrompt: "no gradient", composition: "Centred", typography: "Custom",
        }] };
      },
      "creative-director-verdict": (call: { prompt: string }) => {
        const id = call.prompt.includes("[negative-space]") ? "negative-space" : "interlocking";
        return { verdicts: [{ id, status: "APPROVED", subScores: { geometryCraft: 9, distinctness: 9, brandDnaFidelity: 9, modernRestraint: 9, modelRenderability: 9 }, issues: [] }] };
      },
      "cross-lane-distinctness": { collisions: [] },
      "chat-title": { title: "Shift Metric Identity" },
    });

    const result = await runChatTurn(
      chat.id,
      { message: "Build Shift Metric with 2 logos", action: "auto", logoCount: 2, fullBrandingAuthorized: true },
      {
        save: noopSave,
        emit: (event) => events.push(event),
        client,
        render: (async () => {
          renders += 1;
          if (renders === 1) throw new Error("render exploded");
          return { bytes: new Uint8Array(Buffer.from(PNG, "base64")), mime: "image/png", model: "test" };
        }) as never,
      },
    );

    const brand = result.chat.brands[0]!;
    expect(brand.logos).toHaveLength(2);
    expect(brand.logos.some((logo) => logo.status === "ok")).toBe(true);
    expect(brand.logos.some((logo) => logo.status === "error" && logo.retryable)).toBe(true);
    expect(events.some((event) => event.type === "logo_failed")).toBe(true);
    expect(result.message.content).not.toContain("No result was generated");
  });

  it("routes inline visual edits through the Harness and appends a new version", async () => {
    const asset: GeneratedAsset = {
      id: "asset_old", url: "/api/branding/assets/asset_old", mime: "image/png",
      bytes: 10, createdAt: new Date().toISOString(), kind: "logo",
    };
    const logo = {
      id: "logo_1", technique: "interlocking", label: "Interlock", conceptName: "Fused SM", rationale: "Fused initials.",
      concept: { construction: "Shared stem" }, prompt: "Old prompt", negativePrompt: "no gradient",
      critique: { technique: "interlocking", approved: true, score: 9, issues: [], model: "test", source: "gemini" },
      asset, status: "ok", versions: [{ id: "ver_1", prompt: "Old prompt", note: "Initial concept", asset, status: "ok", createdAt: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
    };
    const brand = {
      id: "brand_existing", profile: { name: "Shift Metric", industry: "Sports equipment", products: "Sports gear", market: "Pakistan", audience: "Athletes", vibe: "Bold Tech", colors: "#101820", description: "Sports equipment." },
      dna: { strategy: { positioning: "Precision sports equipment for Pakistan.", archetype: "Creator" }, colors: [], shapes: {}, typography: {} }, kit: {}, dossier: {}, logos: [logo], collateral: [], socialPosts: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    } as unknown as ChatBrand;
    const chat = await saveChat({ ...(await createChat("Shift Metric Identity")), brands: [brand], activeBrandId: brand.id });

    const newAsset: GeneratedAsset = { ...asset, id: "asset_new", url: "/api/branding/assets/asset_new" };
    const spy = vi.spyOn(harnessOrchestrator, "customizeLogo").mockImplementation(async (_brand, _logo, note) => ({
      ...logo,
      prompt: `Rebuilt for: ${note}`,
      asset: newAsset,
      versions: [...logo.versions, { id: "ver_2", prompt: `Rebuilt for: ${note}`, note, asset: newAsset, status: "ok", createdAt: new Date().toISOString() }],
    } as never));
    const events: HarnessEvent[] = [];
    const result = await runChatTurn(
      chat.id,
      {
        message: "Remove text, keep only S and M and interlock them",
        action: "customize-asset",
        brandId: brand.id,
        assetId: logo.id,
        assetKind: "logo",
        assetEdit: "Remove text, keep only S and M and interlock them",
      },
      { save: noopSave, emit: (event) => events.push(event), client: clientWith({ "intent-router": { action: "customize-asset", confidence: "high", rationale: "Edit" } }) },
    );

    expect(spy).toHaveBeenCalled();
    expect(events.some((event) => event.type === "asset_updated")).toBe(true);
    expect(result.chat.brands[0]!.logos[0]!.versions).toHaveLength(2);
    expect(result.chat.brands[0]!.logos[0]!.asset?.id).toBe("asset_new");
    spy.mockRestore();
  });
});
