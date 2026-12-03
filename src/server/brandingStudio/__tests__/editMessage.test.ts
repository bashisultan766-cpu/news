import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// No live name-check / the live research engine subprocess may be spawned from this suite.
vi.mock("@/server/nameChecker", () => ({ runNameCheck: vi.fn(async () => ({ verdict: "clear" })) }));

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { ChatBrand, ChatMessage } from "@/lib/brandingStudio/studioTypes";
import type { GeminiClient } from "../geminiClient";
import { BrandingError } from "../errors";
import { createChat, getChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "edit-message-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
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

function chatClient(): GeminiClient {
  return {
    json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
      const raw =
        call.name === "intent-router"
          ? { action: "general-chat", confidence: "high", rationale: "Answer" }
          : call.name === "creative-director-chat"
            ? { answer: "A fresh reply to your edited message.", suggestions: [] }
            : undefined;
      if (raw === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
      return { value: call.parse(raw), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

function brand(id: string): ChatBrand {
  return {
    id, profile: { name: id, industry: "Paints", audience: "Painters", vibe: "Minimalist", colors: "#101820", description: "Paints" },
    dna: { colors: [], strategy: { archetype: "Creator", positioning: "Precision paints." }, shapes: { supergraphic: "arc" } },
    kit: {} as never, dossier: { sources: [] } as never, marketResearch: {} as never,
    logos: [], collateral: [], socialPosts: [],
  } as unknown as ChatBrand;
}

function message(id: string, role: "user" | "assistant", content: string, brandId?: string): ChatMessage {
  return {
    id, role, content, kind: "text", createdAt: new Date().toISOString(),
    ...(brandId ? { brandId } : {}),
  };
}

describe("edit & resend on previous user messages", () => {
  it("rewinds to an earlier user message and produces a fresh reply through the normal pipeline", async () => {
    const chat = createChat("Edit chat");
    await saveChat({
      ...chat,
      messages: [
        message("m1", "user", "Old first question"),
        message("m2", "assistant", "Old first answer"),
        message("m3", "user", "Later question"),
        message("m4", "assistant", "Later answer"),
      ],
    });

    const result = await runChatTurn(
      chat.id,
      { message: "Edited first question", action: "auto", editMessageId: "m1" },
      { save: noopSave, client: chatClient() },
    );

    expect(result.message.role).toBe("assistant");
    expect(result.message.content).toContain("fresh reply");
    expect(result.chat.messages.map((item) => item.id)).not.toContain("m1");
    expect(result.chat.messages.slice(0, -1).map((item) => item.content)).toEqual(["Edited first question"]);
    expect(result.chat.messages).toHaveLength(2);

    const stored = await getChat(chat.id);
    expect(stored?.messages.map((item) => item.content)).toEqual([
      "Edited first question", "A fresh reply to your edited message.",
    ]);
  });

  it("rejects an assistant id or an unknown id with a 400 without mutating the chat", async () => {
    const chat = createChat("Bad edit chat");
    const messages = [message("m1", "user", "Hello"), message("m2", "assistant", "Hi")];
    await saveChat({ ...chat, messages });

    for (const editMessageId of ["m2", "missing"]) {
      await expect(
        runChatTurn(chat.id, { message: "Replacement", action: "auto", editMessageId }, { save: noopSave, client: chatClient() }),
      ).rejects.toMatchObject({
        kind: "error",
        status: 400,
        message: "That message cannot be edited.",
      } satisfies Partial<BrandingError>);
    }

    const stored = await getChat(chat.id);
    expect(stored?.messages).toEqual(messages);
  });

  it("removes only the brand orphaned by the rewind and resets the active brand", async () => {
    const chat = createChat("Brand rewind chat");
    const early = brand("brand_early");
    const late = brand("brand_late");
    await saveChat({
      ...chat,
      brands: [early, late],
      activeBrandId: "brand_late",
      messages: [
        message("m1", "user", "Build Early"),
        message("m2", "assistant", "Built Early", "brand_early"),
        message("m3", "user", "Build Late"),
        message("m4", "assistant", "Built Late", "brand_late"),
      ],
    });

    const result = await runChatTurn(
      chat.id,
      { message: "Build Something Else", action: "auto", editMessageId: "m3" },
      { save: noopSave, client: chatClient() },
    );

    expect(result.chat.brands.map((item) => item.id)).toEqual(["brand_early"]);
    expect(result.chat.activeBrandId).toBe("brand_early");
    expect(result.chat.messages.slice(0, -1).map((item) => item.content)).toEqual([
      "Build Early", "Built Early", "Build Something Else",
    ]);
    expect(result.chat.messages.slice(0, 2).map((item) => item.id)).toEqual(["m1", "m2"]);
  });
});
