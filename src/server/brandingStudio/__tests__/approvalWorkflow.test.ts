import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/nameChecker", () => ({
  runNameCheck: async ({ name }: { name: string }) => ({
    id: `check_${name}`, name, verdict: "clear", summary: "No direct conflict detected.",
    reasons: [], domains: [], web: { sources: [] }, presence: { ok: true, evidence: [], channels: { web: "live-web" } },
    registries: [], suggestions: [], coverage: {}, stages: [], checkedAt: new Date().toISOString(), durationMs: 1, cached: false, persisted: false,
  }),
}));

vi.mock("../assetStorage", async (importOriginal) => {
  const original = await importOriginal<typeof import("../assetStorage")>();
  return {
    ...original,
    getAsset: vi.fn(async (id: string) => id === "asset_master"
      ? { bytes: new Uint8Array([1, 2, 3, 4]), mime: "image/png" }
      : null),
  };
});

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { ChatBrand, ChatLogo } from "@/lib/brandingStudio/studioTypes";
import type { GeminiClient } from "../geminiClient";
import { harnessOrchestrator } from "../harness/orchestrator";
import { createChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";
import { workflowOf } from "@/lib/brandingStudio/workflow";

const PNG_BYTES = new Uint8Array([1, 2, 3, 4]);
const CHECKSUM = "9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a"; // sha256([1,2,3,4])

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "approval-workflow-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
  vi.restoreAllMocks();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await rm(dir, { recursive: true, force: true });
});

const save = async (): Promise<GeneratedAsset> => ({
  id: "asset_master", url: "/api/branding/assets/asset_master", mime: "image/png",
  bytes: PNG_BYTES.length, checksum: CHECKSUM, createdAt: new Date().toISOString(), kind: "logo",
});

function client(): GeminiClient {
  return {
    json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
      const values: Record<string, unknown> = {
        "intent-router": { action: "auto", confidence: "high", rationale: "test" },
        "brand-brief": { brands: [{ name: "Zed", industry: "SaaS", audience: "Operations teams", description: "A workflow platform.", vibe: "Corporate" }] },
        "chat-title": { title: "Zed" },
      };
      const value = values[call.name];
      if (value === undefined) throw new Error(`Unexpected agent ${call.name}`);
      return { value: call.parse(value), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

function fakeBrand(id: string): ChatBrand {
  const logo = {
    id: "logo_1", technique: "interlocking", label: "Interlocking", conceptName: "Fused Z",
    rationale: "", concept: {} as never, prompt: "", negativePrompt: "",
    critique: { technique: "interlocking", approved: true, score: 9, issues: [], model: "test", source: "gemini" },
    asset: { ...saveResult(), id: "asset_master" } as GeneratedAsset,
    status: "ok", versions: [], createdAt: new Date().toISOString(),
  } as unknown as ChatLogo;
  return {
    id, profile: { name: "Zed", industry: "SaaS", audience: "Teams", vibe: "Corporate", colors: "#101820", description: "SaaS" },
    dna: { strategy: { archetype: "Creator", positioning: "A precise workflow platform.", audience: "Teams", emotionalTriggers: [], clichesToAvoid: [], visualMetaphors: [], brandStory: "", pillars: [], tone: "" }, colors: [], shapes: {} as never, typography: {} as never, colorUsage: { primaryShare: 72, secondaryShare: 22, accentShare: 6, rule: "" } } as never,
    kit: {} as never, dossier: {} as never, logos: [logo], collateral: [], socialPosts: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

function saveResult(): GeneratedAsset {
  return { id: "asset_master", url: "/api/branding/assets/asset_master", mime: "image/png", bytes: 4, createdAt: new Date().toISOString() };
}

async function stagedChat(): Promise<string> {
  const chat = await saveChat(createChat("Untitled brand chat"));
  return chat.id;
}

describe("approval-driven brand workflow", () => {
  it("A/B/C: refuses production until each approval is explicit and idempotent", async () => {
    const id = await stagedChat();
    const establish = vi.spyOn(harnessOrchestrator, "establishBrand").mockImplementation(async (input) => ({
      brandId: "brand_stage", profile: input.profile, strategy: {} as never, dossier: {} as never,
      marketResearch: {} as never, dna: fakeBrand("brand_stage").dna, kit: {} as never,
      agencyKit: {} as never, trace: [],
    }));
    const generate = vi.spyOn(harnessOrchestrator, "generateLogoSet").mockImplementation(async () => fakeBrand("brand_stage").logos);
    const produce = vi.spyOn(harnessOrchestrator, "produceBrandAssets").mockImplementation(async () => [
      {
        id: "col_1", kind: "app-icon", label: "App Icon", conceptName: "App Icon", rationale: "", construction: "",
        prompt: "", negativePrompt: "", critique: {} as never, asset: saveResult(), status: "ok",
        versions: [], createdAt: new Date().toISOString(),
      },
    ]);
    const deps = { save, client: client() };

    // A — name is only pending; no research or collateral starts.
    const a = await runChatTurn(id, { message: "Build Zed, a SaaS workflow platform", action: "create-brand" }, deps);
    expect(a.chat.pendingName?.name).toBe("Zed");
    expect(a.chat.brands).toHaveLength(0);
    expect(establish).not.toHaveBeenCalled();
    expect(a.message.content).toContain("THIS IS MY FINAL BRAND NAME");

    // Final name confirmation → research and strategy, then logo permission.
    const b = await runChatTurn(id, { message: "THIS IS MY FINAL BRAND NAME." }, deps);
    expect(establish).toHaveBeenCalledTimes(1);
    const brandB = b.chat.brands[0]!;
    expect(workflowOf(brandB).stage).toBe("LOGO_PERMISSION_PENDING");
    expect(workflowOf(brandB).approvedName?.value).toBe("Zed");
    expect(b.message.content).toContain("six different professional logo concepts");
    expect(generate).not.toHaveBeenCalled();

    // Six concepts need their own approval.
    const c = await runChatTurn(id, { message: "Yes, proceed with six logo concepts." }, deps);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(workflowOf(c.chat.brands[0]!).stage).toBe("LOGO_REVIEW");
    expect(produce).not.toHaveBeenCalled();

    // Selecting a logo only asks the master-question; it does not lock.
    const d = await runChatTurn(id, { message: "Lock this as the official logo.", action: "lock-logo", logoId: "logo_1" }, deps);
    expect(workflowOf(d.chat.brands[0]!).stage).toBe("LOGO_APPROVAL_PENDING");
    expect(d.chat.brands[0]!.lockedLogoId).toBeUndefined();
    expect(d.message.content).toContain("Would you like to lock this logo as your brand's master identity?");

    const e = await runChatTurn(id, { message: "Yes, lock this as my master identity." }, deps);
    const locked = workflowOf(e.chat.brands[0]!);
    expect(locked.stage).toBe("FULL_BRANDING_PERMISSION_PENDING");
    expect(locked.masterLogo?.checksum).toBe(CHECKSUM);
    expect(e.chat.brands[0]!.lockedLogoId).toBe("logo_1");
    expect(e.message.content).toContain("complete brand identity");
    expect(produce).not.toHaveBeenCalled();

    const f = await runChatTurn(id, { message: "Yes, proceed with the full brand identity." }, deps);
    expect(produce).toHaveBeenCalledTimes(1);
    expect(workflowOf(f.chat.brands[0]!).stage).toBe("COMPLETED");
    expect(f.message.content).toContain("1 validated visual deliverables");

    // I — duplicate approval is idempotent: no work is repeated.
    const g = await runChatTurn(id, { message: "Yes, proceed with the full brand identity.", action: "approve-full-branding" }, deps);
    expect(produce).toHaveBeenCalledTimes(1);
    expect(g.message.content).toContain("no work was repeated");
    establish.mockRestore(); generate.mockRestore(); produce.mockRestore();
  });

  it("I: a brand cannot be produced from a pre-approval stage", async () => {
    const id = await stagedChat();
    const brand = fakeBrand("brand_stage");
    const chat = await saveChat({ ...(await createChat("Zed")), brands: [brand], activeBrandId: brand.id });
    const produce = vi.spyOn(harnessOrchestrator, "produceBrandAssets");
    const result = await runChatTurn(chat.id, { message: "Yes, proceed with the full brand identity.", action: "approve-full-branding" }, { save, client: client() });
    expect(produce).not.toHaveBeenCalled();
    expect(result.message.content).toContain("no work was repeated");
    produce.mockRestore();
  });

  it("each independent task keeps its status; a failed asset never counts as success", async () => {
    const brand = fakeBrand("b");
    const workflow = {
      stage: "COMPLETED" as const,
      tasks: [
        { id: "t1", brandId: "b", kind: "collateral:box", label: "Box", status: "success" as const, retries: 0, maxRetries: 2, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        { id: "t2", brandId: "b", kind: "collateral:bag", label: "Bag", status: "failed" as const, retries: 1, maxRetries: 2, failureReason: "provider timeout", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      ],
      history: [], updatedAt: new Date().toISOString(),
    };
    const saved = await saveChat({ ...(await createChat("Zed")), brands: [{ ...brand, workflow }], activeBrandId: brand.id });
    const fresh = await saveChat(saved);
    expect(fresh.brands[0]!.workflow?.tasks.find((task) => task.id === "t1")?.status).toBe("success");
    expect(fresh.brands[0]!.workflow?.tasks.find((task) => task.id === "t2")?.status).toBe("failed");
  });
});
