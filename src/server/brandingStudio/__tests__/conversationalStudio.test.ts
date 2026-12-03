import { mkdtemp, readFile, rm } from "node:fs/promises";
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
import type { GeminiClient } from "../geminiClient";
import { harnessOrchestrator } from "../harness/orchestrator";
import { createChat, getChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "conversational-"));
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
  id: "asset_x", url: "/api/branding/assets/asset_x", mime: "image/png",
  bytes: 10, createdAt: new Date().toISOString(), kind: "logo",
});

function fakeClient(handlers: Record<string, unknown>): GeminiClient {
  return {
    json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
      const value = handlers[call.name];
      if (value === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
      return { value: call.parse(value), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

describe("unified conversational brain", () => {
  it("answers a greeting naturally in a brandless chat with no error", async () => {
    const chat = await saveChat(createChat("Untitled brand chat"));
    const client = fakeClient({
      "intent-router": { action: "greeting", confidence: "high", rationale: "Greeting", needsLiveResearch: false },
      "creative-director-chat": { answer: "Hi! What brand are we building today?", suggestions: [] },
      "chat-title": { title: "New Brand Chat" },
    });

    const result = await runChatTurn(chat.id, { message: "hi", action: "auto" }, { save: noopSave, client });

    expect(result.message.content).toContain("What brand are we building today?");
    expect(result.message.content).not.toContain("Create or select a brand first");
    expect(result.chat.messages).toHaveLength(2);
    expect(result.chat.title).toBe("New Brand Chat");
  });

  it("brainstorms ten names and converts a selection into brand creation", async () => {
    const chat = await saveChat(createChat("Untitled brand chat"));
    const names = Array.from({ length: 10 }, (_, index) => ({
      name: ["Velox Peak", "Mineral Veil", "Raw Pigment", "Ashgrove", "Studio Chalk", "Ironbank", "Cobalt Field", "Limewash", "Earthline", "Matteform"][index]!,
        positioning: `Wall paint direction ${index + 1}.`,
    }));
    const brainstormClient = fakeClient({
      "intent-router": { action: "brainstorm-names", confidence: "high", rationale: "Naming request", needsLiveResearch: false },
      "brand-name-brainstorm": { names, reply: "Here are ten ideas. Pick a number." },
      "chat-title": { title: "Paint Name Ideas" },
    });

    const first = await runChatTurn(
      chat.id,
      { message: "I want to create a brand, give me 10 name ideas for a modern wall paint company", action: "auto" },
      { save: noopSave, client: brainstormClient },
    );
    expect(first.chat.nameCandidates).toHaveLength(10);
    expect(first.message.content).toContain("Velox Peak");

    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockRejectedValue(new Error("stop"));
    const selectClient = fakeClient({
      "intent-router": { action: "create-brand", candidateIndex: 3, confidence: "high", rationale: "Selection", needsLiveResearch: false },
      "brand-brief": { brands: [{ name: "Raw Pigment" }], note: "" },
    });
    await expect(
      runChatTurn(chat.id, { message: "Go with #3", action: "auto", fullBrandingAuthorized: true }, { save: noopSave, client: selectClient }),
    ).rejects.toThrow("stop");
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ profile: expect.objectContaining({ name: "Raw Pigment" }) }),
      expect.anything(),
    );
    createSpy.mockRestore();
  });

  it("selects a brainstormed name from an ordinal like 'i like 7th'", async () => {
    const chat = await saveChat(createChat("Ordinal brand chat"));
    await saveChat({
      ...chat,
      nameCandidates: Array.from({ length: 10 }, (_, index) => ({
        name: ["Velox Peak", "Mineral Veil", "Raw Pigment", "Ashgrove", "Studio Chalk", "Ironbank", "Cobalt Field", "Limewash", "Earthline", "Matteform"][index]!,
        positioning: `Wall paint direction ${index + 1}.`,
        verification: "verified-unique" as const,
        reason: "Checked",
      })),
    });
    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockRejectedValue(new Error("stop"));
    const selectClient = fakeClient({
      "intent-router": { action: "create-brand", candidateIndex: 0, confidence: "high", rationale: "Selection", needsLiveResearch: false },
      "brand-brief": { brands: [{ name: "Limewash" }], note: "" },
    });
    await expect(
      runChatTurn(chat.id, { message: "i like 7th", action: "auto", fullBrandingAuthorized: true }, { save: noopSave, client: selectClient }),
    ).rejects.toThrow("stop");
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({ profile: expect.objectContaining({ name: "Cobalt Field" }) }),
      expect.anything(),
    );
    createSpy.mockRestore();
  });

  it("keeps conversations fully isolated with newest-first ordering", async () => {
    const first = await saveChat(createChat("First chat"));
    await saveChat({ ...first, title: "First chat", customInstructions: "First rules", messages: [{
      id: "m1", role: "user", content: "first only", kind: "text", createdAt: new Date().toISOString(),
    }] });
    const second = await saveChat(createChat("Second chat"));
    await saveChat({ ...second, title: "Second chat", customInstructions: "Second rules", messages: [{
      id: "m2", role: "user", content: "second only", kind: "text", createdAt: new Date().toISOString(),
    }] });

    const loadedFirst = await getChat(first.id);
    const loadedSecond = await getChat(second.id);
    expect(loadedFirst?.customInstructions).toBe("First rules");
    expect(loadedSecond?.customInstructions).toBe("Second rules");
    expect(loadedFirst?.messages[0]?.content).toBe("first only");
    expect(loadedSecond?.messages[0]?.content).toBe("second only");
    expect(loadedFirst?.brands).toHaveLength(0);
  });

  it("shows no internal plumbing on the default product surface", async () => {
    const root = process.cwd();
    const files = [
      "src/components/chat/ChatStudio.tsx",
      "src/components/chat/ChatSidebar.tsx",
      "src/components/chat/ChatThread.tsx",
      "src/components/chat/Composer.tsx",
      "src/components/chat/BrandWorkspace.tsx",
      "src/components/chat/BrandDnaCard.tsx",
      "src/components/chat/LogoGrid.tsx",
      "src/components/chat/SocialStudio.tsx",
      "src/app/layout.tsx",
    ];
    const forbidden = [
      "GEMINI + CLOUDFLARE", "Run harness", "AGENTIC HARNESS", "Six agents build",
      "15/15 accounts", "reviewed against an 8.5", "HARNESS TRACE", "Promote lessons",
      "SELF-TRAINING", "Self-training", "Engineered FLUX prompt", "Gemini ·",
    ];
    for (const file of files) {
      const source = await readFile(path.join(root, file), "utf8");
      for (const term of forbidden) expect(source, `${file} contains ${term}`).not.toContain(term);
    }
  });
});
