import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chatFile,
  createChat,
  createAndSaveChat,
  deleteChat,
  getChat,
  listChats,
  resetChatStore,
  safeChatId,
  saveChat,
  updateChat,
} from "../studioChat/store";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "brand-chats-"));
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

describe("studio chat store", () => {
  it("validates opaque chat ids", () => {
    expect(safeChatId("chat_abc-123")).toBe(true);
    expect(safeChatId("../../etc/passwd")).toBe(false);
    expect(safeChatId("asset_abc")).toBe(false);
  });

  it("creates, lists, renames and deletes chats", async () => {
    const first = await createAndSaveChat("Raw Painter");
    await createAndSaveChat("Second chat");
    const listed = await listChats();
    expect(listed).toHaveLength(2);
    expect(listed.some((item) => item.id === first.id && item.title === "Raw Painter" && item.brandCount === 0)).toBe(true);

    const renamed = await updateChat(first.id, { title: "  Raw Painter / iteration  ", customInstructions: "Be brutalist." });
    expect(renamed?.title).toBe("Raw Painter / iteration");
    expect(renamed?.customInstructions).toBe("Be brutalist.");

    expect(await deleteChat(first.id)).toBe(true);
    expect(await getChat(first.id)).toBeNull();
  });

  it("persists brand memory and custom instructions atomically across reloads", async () => {
    const chat = createChat("Brand memory");
    const brand = {
      id: "brand_test",
      profile: {
        name: "Raw Painter",
        industry: "Art supplies",
        audience: "Professional painters",
        vibe: "Luxury" as const,
        colors: "#3B2314",
        description: "Premium painting tools.",
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      logos: [],
      socialPosts: [],
    };
    const withMemory = {
      ...chat,
      customInstructions: "Never use gradients.",
      brands: [brand],
      activeBrandId: brand.id,
    };
    await saveChat(withMemory as unknown as typeof chat);

    resetChatStore();
    const loaded = await getChat(chat.id);
    expect(loaded?.brands[0]?.profile.name).toBe("Raw Painter");
    expect(loaded?.customInstructions).toBe("Never use gradients.");
    expect(loaded?.activeBrandId).toBe("brand_test");

    const raw = await readFile(chatFile(), "utf8");
    expect(raw).toContain("Raw Painter");
    expect(raw).not.toContain("CLOUDFLARE_API_TOKEN");
  });

  it("rejects unknown chat ids without touching storage", async () => {
    expect(await getChat("chat_missing")).toBeNull();
    expect(await updateChat("chat_missing", { title: "nope" })).toBeNull();
    expect(await deleteChat("chat_missing")).toBe(false);
  });
});
