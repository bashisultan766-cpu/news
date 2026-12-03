import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Tests must never call the live research engine via the name checker.
vi.mock("@/server/nameChecker", () => ({
  runNameCheck: vi.fn(async () => {
    throw new Error("The live runNameCheck must not be called in name-gate tests.");
  }),
}));

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { HarnessEvent } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../geminiClient";
import { harnessOrchestrator } from "../harness/orchestrator";
import { runNameCheck } from "@/server/nameChecker";
import { createChat, getChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "name-gate-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
  vi.mocked(runNameCheck).mockReset();
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await rm(dir, { recursive: true, force: true });
});

const noopSave = async (): Promise<GeneratedAsset> => ({
  id: "asset_x", url: "/api/branding/assets/asset_x", mime: "image/png",
  bytes: 10, createdAt: new Date().toISOString(), kind: "logo",
});

function fakeClient(handlers: Record<string, unknown>): GeminiClient {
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

function briefClient(handler: (call: { prompt: string }) => unknown): GeminiClient {
  return fakeClient({
    "intent-router": { action: "create-brand", candidateIndex: 0, confidence: "high", rationale: "Build the brand", needsLiveResearch: false },
    "brand-brief": handler,
    "chat-title": { title: "Name Gate Chat" },
  });
}

function mockCreateBrand() {
  return vi.spyOn(harnessOrchestrator, "createBrand").mockImplementation(async (input) => ({
    brandId: "brand_built",
    profile: input.profile,
    strategy: {} as never,
    dossier: {} as never,
    marketResearch: {} as never,
    dna: { colors: [], strategy: { archetype: "Creator", positioning: "x" }, shapes: {}, typography: {} } as never,
    kit: {} as never,
    agencyKit: {} as never,
    logos: [] as never,
    collateral: [] as never,
    trace: [],
  }));
}

function stageMessages(): { stages: string[]; emit: (event: HarnessEvent) => void } {
  const stages: string[] = [];
  return {
    stages,
    emit: (event) => { if (event.type === "stage") stages.push(event.message); },
  };
}

describe("pre-production name gate + multi-turn brief memory", () => {
  it("a taken name blocks createBrand, saves the brief and returns exact proof URLs", async () => {
    const chat = await saveChat(createChat());
    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockRejectedValue(new Error("createBrand must not run"));
    const verifyBrand = vi.fn(async () => ({
      verdict: "taken" as const,
      summary: "An active company already trades under this name.",
      reasons: ["Exact live web match."],
      domains: [{
        domain: "acme.example", tld: "com" as const, status: "registered" as const,
        method: "rdap" as const, confirmed: true,
        registrarUrl: "https://rdap.example/domain/acme.example", checkedAt: new Date().toISOString(),
      }],
      web: {
        conflicts: [{
          title: "Acme Inc", url: "https://acme.example/about", snippet: "Active company",
          source: "Google", domain: "acme.example", kind: "exact" as const,
        }],
      } as never,
      presence: {
        ok: true,
        evidence: [{ url: "https://acme.example/contact", title: "Acme contact", snippet: "", matchStrength: "exact" as const }],
        channels: { web: "live-web" as const, socialDirect: "unverified" as const },
        checkedAt: new Date().toISOString(),
      },
      registries: [],
    }));
    const { stages, emit } = stageMessages();

    const result = await runChatTurn(
      chat.id,
      {
        message: "Build Acme, a bold tech wall paint company in Pakistan for professional painters",
        action: "create-brand",
        fullBrandingAuthorized: true,
        products: "wall paint",
        market: "Pakistan",
      },
      {
        save: noopSave,
        emit,
        verifyBrand,
        client: briefClient(() => ({
          brands: [{
            name: "Acme", industry: "Wall paint", audience: "Professional painters",
            vibe: "Bold Tech", description: "Bold tech wall paint for professional painters.",
          }],
          note: "",
        })),
      },
    );

    expect(verifyBrand).toHaveBeenCalledTimes(1);
    expect(createSpy).not.toHaveBeenCalled();
    expect(result.chat.brands).toHaveLength(0);
    expect(stages).toContain("Checking live domain and web availability for Acme...");
    expect(stages).not.toContain("Name cleared on live web & domain checks — starting brand build...");
    expect(result.message.content).toContain("acme.example");
    expect(result.message.content).toContain("https://rdap.example/domain/acme.example");
    expect(result.message.content).toContain("https://acme.example/about");
    expect(result.message.content).toContain("https://acme.example/contact");
    expect(result.message.content).toContain("give me another name");

    const saved = await getChat(chat.id);
    expect(saved?.pendingBrief).toEqual({
      industry: "Wall paint",
      products: "wall paint",
      market: "Pakistan",
      audience: "Professional painters",
      vibe: "Bold Tech",
      description: "Bold tech wall paint for professional painters.",
    });
  });

  it("a replacement name inherits the pending brief and builds once clear", async () => {
    const chat = await saveChat({
      ...createChat(),
      nameCandidates: [{
        name: "Taken Brand", positioning: "The first idea",
        verification: "verified-unique", reason: "Checked",
      }],
    });
    const createSpy = mockCreateBrand();
    const verifyBrand = vi.fn(async ({ name }: { name: string }) => ({
      verdict: name === "Taken Brand" ? ("taken" as const) : ("clear" as const),
      summary: name === "Taken Brand" ? "Taken." : "No direct conflict detected.",
      reasons: [],
      domains: [],
    }));
    const client = briefClient((call) => {
      const userLine = call.prompt.match(/USER MESSAGE: ([^\n]+)/)?.[1] ?? "";
      const name = /Taken Brand/.test(userLine) ? "Taken Brand" : "Nova";
      return {
        brands: name === "Taken Brand"
          ? [{
              name,
              industry: "Luxury skincare",
              audience: "Dry skin",
              vibe: "Luxury",
              description: "Luxury skincare for dry skin.",
            }]
          : [{ name }],
        note: "",
      };
    });
    const { stages, emit } = stageMessages();

    const first = await runChatTurn(
      chat.id,
      { message: "Build Taken Brand, a luxury skincare brand for dry skin", action: "create-brand", fullBrandingAuthorized: true },
      { save: noopSave, client, verifyBrand, emit },
    );
    expect(createSpy).not.toHaveBeenCalled();
    expect(first.chat.pendingBrief?.industry).toBe("Luxury skincare");
    // A blocked turn must not discard the brainstormed candidates.
    expect(first.chat.nameCandidates).toHaveLength(1);

    const second = await runChatTurn(
      chat.id,
      { message: "Use Nova instead", action: "create-brand", fullBrandingAuthorized: true },
      { save: noopSave, client, verifyBrand, emit: stageMessages().emit },
    );

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: expect.objectContaining({
          name: "Nova",
          industry: "Luxury skincare",
          audience: "Dry skin",
        }),
        report: expect.objectContaining({ verdict: "clear", insights: expect.any(Array) }),
      }),
      expect.anything(),
    );
    expect(stages).toContain("Checking live domain and web availability for Taken Brand...");
    expect(second.chat.pendingBrief).toBeUndefined();
    expect(second.chat.nameCandidates).toEqual([]);
    expect(second.chat.brands[0]?.profile.name).toBe("Nova");
  });

  it("a timed-out live check is reported as unverified and blocks production", async () => {
    const chat = await saveChat(createChat());
    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockRejectedValue(new Error("createBrand must not run"));
    const verifyBrand = vi.fn(async () => {
      const error = new Error("The operation timed out") as Error & { name: string };
      error.name = "TimeoutError";
      throw error;
    });

    const result = await runChatTurn(
      chat.id,
      { message: "Build Timeout Brand, a corporate consulting firm", action: "create-brand", fullBrandingAuthorized: true },
      { save: noopSave, verifyBrand, client: briefClient(() => ({ brands: [{ name: "Timeout Brand" }], note: "" })) },
    );

    expect(createSpy).not.toHaveBeenCalled();
    expect(result.message.content).toContain("timed out");
    expect(result.message.content).toContain("unverified");
    expect(result.message.content).toContain("Direct social login channels: unverified");
    expect(result.message.content).toContain("confirm and proceed");
    expect(result.chat.pendingBrief).toBeDefined();
  });

  it("defaults to Pakistan-aware TLDs only when the market mentions Pakistan", async () => {
    const pakistani = await saveChat(createChat());
    vi.mocked(runNameCheck).mockResolvedValueOnce({
      verdict: "taken", summary: "Taken.", reasons: [], domains: [],
    } as never);
    await runChatTurn(
      pakistani.id,
      { message: "Build Zed, a paint brand", action: "create-brand", market: "Pakistan", fullBrandingAuthorized: true },
      { save: noopSave, client: briefClient(() => ({ brands: [{ name: "Zed" }], note: "" })) },
    );
    expect(runNameCheck).toHaveBeenCalledWith(
      { name: "Zed", tlds: ["com", "co", "io", "ai", "pk", "com.pk", "ae"], force: false },
      expect.anything(),
    );

    const global = await saveChat(createChat());
    vi.mocked(runNameCheck).mockResolvedValueOnce({
      verdict: "taken", summary: "Taken.", reasons: [], domains: [],
    } as never);
    await runChatTurn(
      global.id,
      { message: "Build Zed, a paint brand", action: "create-brand", fullBrandingAuthorized: true },
      { save: noopSave, client: briefClient(() => ({ brands: [{ name: "Zed" }], note: "" })) },
    );
    expect(runNameCheck).toHaveBeenLastCalledWith(
      { name: "Zed", tlds: ["com", "co", "io", "ai", "pk", "ae"], force: false },
      expect.anything(),
    );
  });
});

describe("natural consent resumes a paused brand name", () => {
  function pausedChat() {
    const at = new Date().toISOString();
    return saveChat({
      ...createChat(),
      pendingBrief: {
        industry: "Wall paint", audience: "Professional painters", vibe: "Bold Tech",
        products: "wall paint", market: "Pakistan",
        description: "Archival wall paint for professional painters.",
      },
      messages: [
        { id: "u_pause", role: "user" as const, content: "Build Kynetic Pulse, a wall paint brand", kind: "text" as const, createdAt: at },
        {
          id: "a_pause", role: "assistant" as const,
          content: "I've paused before starting production — this name is already in live use.\n\n**Kynetic Pulse** — registered domains found.\n\nPlease give me another name.",
          kind: "text" as const, createdAt: at,
        },
      ],
    });
  }

  it.each([
    "use it any way and proceed",
    "use this any way",
    "I need this brand, proceed with this.",
  ])("starts createBrand for the paused name after “%s”", async (message) => {
    const chat = await pausedChat();
    const createSpy = mockCreateBrand();
    const verifyBrand = vi.fn(async () => ({
      verdict: "taken" as const, summary: "Registered domains found.", reasons: [], domains: [],
    }));

    const result = await runChatTurn(
      chat.id,
      { message, action: "create-brand", fullBrandingAuthorized: true },
      {
        save: noopSave,
        verifyBrand,
        client: briefClient(() => ({
          brands: [{ name: "Kynetic Pulse", industry: "Wall paint", description: "Archival wall paint." }],
          note: "",
        })),
      },
    );

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ profile: expect.objectContaining({ name: "Kynetic Pulse" }) }),
      expect.anything(),
    );
    expect(verifyBrand).toHaveBeenCalledWith(expect.objectContaining({ name: "Kynetic Pulse" }));
    expect(result.chat.pendingBrief).toBeUndefined();
  });
});
