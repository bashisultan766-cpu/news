import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RevampArticle } from "@/lib/news/types";
import {
  addNewsRevamp,
  createAndSaveNewsChat,
  getNewsChat,
  newsChatFile,
  mutateNewsChat,
  reloadNewsChat,
  resetNewsChatStore,
  truncateNewsChatFrom,
} from "../store";

const originalDir = process.env.NEWS_DATA_DIR;
let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = null;
  if (originalDir === undefined) delete process.env.NEWS_DATA_DIR;
  else process.env.NEWS_DATA_DIR = originalDir;
  resetNewsChatStore();
});

function sampleArticle(): RevampArticle {
  const at = new Date().toISOString();
  const assetId = "asset_1f8f67f4-5848-4562-ab30-115816ea8734";
  const url = `/api/news/assets/${assetId}`;
  const image = {
    id: assetId,
    url,
    role: "cover" as const,
    index: 0,
    alt: "Generated cover",
    prompt: "A rights-safe editorial scene.",
    mode: "vision_fallback" as const,
  };
  return {
    id: "revamp_2e733fc3-54da-473d-b8fa-bfc424830683",
    storyId: "story_a7e8d97605aba0",
    headline: "Federal Judge Blocks FCC Effort to Expedite ABC License Reviews",
    dek: "A federal judge blocked an early license review.",
    sourceUrl: "https://www.pbs.org/newshour/nation/judge-blocks-fcc",
    sourceName: "PBS NewsHour",
    category: "global",
    region: "wt-wt",
    byline: "Adapted from PBS NewsHour reporting",
    originalHeadline: "Judge blocks FCC from early license review for ABC",
    blocks: [
      { type: "heading", text: "The ruling" },
      { type: "paragraph", text: "A federal judge blocked the commission from conducting an early review of ABC broadcast licenses after the network argued the process chilled its speech." },
      { type: "image", imageId: assetId, afterParagraph: 0 },
    ],
    cover: image,
    images: [image],
    wordCount: 24,
    createdAt: at,
    model: "gemini-3.8-flash",
    basis: "full-article",
    imageErrors: [],
  };
}

describe("news chat store", () => {
  it("persists completed revamps with same-origin asset URLs", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("global", "wt-wt");
    expect(chat).not.toBeNull();
    await addNewsRevamp(chat!.id, sampleArticle());

    const saved = await getNewsChat(chat!.id);
    const stored = saved?.revamps[0];
    expect(saved?.revamps).toHaveLength(1);
    expect(stored?.cover?.url).toBe("/api/news/assets/asset_1f8f67f4-5848-4562-ab30-115816ea8734");
    expect(newsChatFile()).toBe(path.join(tempDir!, "chats.json"));
  });

  it("persists a text-only revamp when every visual provider failed", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("global", "wt-wt");
    expect(chat).not.toBeNull();
    const base = sampleArticle();
    const textOnly: RevampArticle = {
      ...base,
      blocks: base.blocks.filter((block) => block.type !== "image"),
      cover: null,
      images: [],
      imageErrors: ["Every configured image key and account is out of quota."],
    };
    await addNewsRevamp(chat!.id, textOnly);

    const saved = await getNewsChat(chat!.id);
    expect(saved?.revamps).toHaveLength(1);
    expect(saved?.revamps[0]?.cover).toBeNull();
    expect(saved?.revamps[0]?.images).toEqual([]);
    expect(saved?.revamps[0]?.imageErrors).toHaveLength(1);
  });

  it("reloads a session from disk when the in-process cache is stale", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("global", "wt-wt");
    expect(chat).not.toBeNull();

    const story = {
      id: "story_21c1cab1c74aaa",
      rank: 1,
      headline: "Cabinet approves a new energy policy",
      summary: "The policy was announced yesterday after a long debate.",
      category: "global",
      region: "wt-wt",
      sourceName: "Reuters",
      sourceUrl: "https://www.reuters.com/world/energy-policy",
      verification: {
        verified: true,
        sourceCount: 2,
        badge: "Verified: Reuters + BBC News",
        confidence: 0.9,
        sources: [
          { name: "Reuters", domain: "reuters.com", url: "https://www.reuters.com/world/energy-policy" },
          { name: "BBC News", domain: "bbc.com", url: "https://www.bbc.com/news/energy-policy" },
        ],
      },
    };

    const file = newsChatFile();
    const disk = JSON.parse(await readFile(file, "utf8")) as {
      schema: 1;
      chats: Array<Record<string, unknown>>;
    };
    disk.chats[0]!.latestStories = [story];
    await writeFile(file, JSON.stringify(disk, null, 2), "utf8");

    expect((await getNewsChat(chat!.id))?.latestStories).toHaveLength(0);
    const reloaded = await reloadNewsChat(chat!.id);
    expect(reloaded?.latestStories).toHaveLength(1);
    expect(reloaded?.latestStories[0]?.id).toBe(story.id);
  });

  it("truncates a message and everything after it for ChatGPT-style resend", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("global", "wt-wt");
    const article = sampleArticle();
    const at = new Date().toISOString();
    const first = {
      id: "msg_edit_target",
      role: "user" as const,
      content: "original prompt",
      at,
      kind: "text" as const,
    };
    await mutateNewsChat(chat!.id, (current) => ({
      ...current,
      messages: [
        first,
        {
          id: "msg_assistant",
          role: "assistant",
          content: "done",
          at,
          kind: "revamp",
          revampTarget: { storyId: article.storyId, rank: 1, headline: article.headline },
        },
        { id: "msg_later", role: "user", content: "later", at, kind: "text" },
      ],
      runs: [{
        id: "run_1234567890abcd",
        category: "global",
        categoryLabel: "Global",
        region: "wt-wt",
        query: "x",
        stories: [],
        createdAt: at,
      }],
      latestStories: [],
      revamps: [article],
    }));

    const truncated = await truncateNewsChatFrom(chat!.id, first.id);
    expect(truncated?.messages).toHaveLength(0);
    expect(truncated?.runs).toHaveLength(0);
    expect(truncated?.revamps).toHaveLength(0);
    expect(truncated?.latestStories).toHaveLength(0);
  });
});
