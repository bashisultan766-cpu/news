import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RevampArticle } from "@/lib/news/types";
import {
  addNewsRevamp,
  createAndSaveNewsChat,
  getNewsChat,
  mutateNewsChat,
  newsChatFile,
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
  const paragraphs = [
    "A federal appeals panel issued a new clarification affecting sentencing calculations across regional districts, legal experts confirmed this week.",
    "Advocates noted that incarcerated individuals pursuing post-conviction education and rehabilitation may benefit from clearer guidance.",
  ];
  return {
    id: "revamp_2e733fc3-54da-473d-b8fa-bfc424830683",
    storyId: "story_a7e8d97605aba0",
    newspaper: "global",
    category: "criminal-law-sentencing",
    region: "us-en",
    language: "en",
    columnistName: "Thomas Collins",
    columnistBeat: "Legal & Government Affairs Reporter",
    heading: "Federal Panel Clarifies Sentencing Rules for Rehabilitation Programs",
    subHeading: "Legal observers explain how updated review guidelines apply to U.S. inmates.",
    description: paragraphs.join("\n\n"),
    paragraphs,
    imageSource: {
      url: "https://media.nbcnews.com/courthouse.jpg",
      credit: "NBC News",
      pageUrl: "https://www.nbcnews.com/politics/sentencing-rules",
    },
    originalHeadline: "Federal panel clarifies sentencing rules",
    sourceUrl: "https://www.nbcnews.com/politics/sentencing-rules",
    sourceName: "NBC News",
    wordCount: 38,
    createdAt: at,
    model: "gemini-3.5-flash-lite",
    basis: "full-article",
  };
}

describe("news chat store", () => {
  it("persists completed text-only columnist revamps", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("criminal-law-sentencing", "us-en", "global");
    expect(chat).not.toBeNull();
    await addNewsRevamp(chat!.id, sampleArticle());

    const saved = await getNewsChat(chat!.id);
    const stored = saved?.revamps[0];
    expect(saved?.revamps).toHaveLength(1);
    expect(stored?.columnistName).toBe("Thomas Collins");
    expect(stored?.imageSource.credit).toBe("NBC News");
    expect(newsChatFile()).toBe(path.join(tempDir!, "chats.json"));
  });

  it("allows revampTarget rank up to 25 (fixing the rank > 10 limit)", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("sports", "us-en", "sports");
    const saved = await mutateNewsChat(chat!.id, (current) => ({
      ...current,
      messages: [
        {
          id: "msg_rank_15",
          role: "assistant",
          content: "Revamp ready",
          at: new Date().toISOString(),
          kind: "revamp",
          revampTarget: { storyId: "story_12345678", rank: 15, headline: "Rank 15 headline" },
        },
      ],
    }));
    expect(saved?.messages[0]?.revampTarget?.rank).toBe(15);
  });

  it("reloads a session from disk when the in-process cache is stale", async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-news-"));
    process.env.NEWS_DATA_DIR = tempDir;
    resetNewsChatStore();

    const chat = await createAndSaveNewsChat("inmate-news", "us-en", "global");
    expect(chat).not.toBeNull();

    const story = {
      id: "story_21c1cab1c74aaa",
      rank: 1,
      headline: "National Prison Education Program Expands This Fall",
      summary: "The program expands across multiple U.S. states.",
      newspaper: "global",
      category: "inmate-education",
      region: "us-en",
      sourceName: "NBC News",
      sourceUrl: "https://www.nbcnews.com/news/prison-education",
      verification: {
        verified: true,
        sourceCount: 2,
        badge: "NBC News + 1 more",
        confidence: 0.9,
        sources: [
          { name: "NBC News", domain: "nbcnews.com", url: "https://www.nbcnews.com/news/prison-education" },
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

    const chat = await createAndSaveNewsChat("inmate-news", "us-en", "global");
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
          revampTarget: { storyId: article.storyId, rank: 1, headline: article.heading },
        },
        { id: "msg_later", role: "user", content: "later", at, kind: "text" },
      ],
      runs: [{
        id: "run_1234567890abcd",
        newspaper: "global",
        category: "inmate-news",
        categoryLabel: "Inmate News",
        region: "us-en",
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
