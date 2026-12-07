import { describe, expect, it } from "vitest";
import type { NewsChatSession, NewsStory } from "@/lib/news/types";
import { findChatStory } from "../storyLookup";

function story(id: string, rank: number): NewsStory {
  return {
    id,
    rank,
    headline: `Verified headline for ${id}`,
    summary: "A verified summary of the reported event.",
    category: "global",
    region: "wt-wt",
    sourceName: "Reuters",
    sourceUrl: "https://www.reuters.com/world/example",
    verification: {
      verified: true,
      sourceCount: 2,
      badge: "Verified: Reuters + BBC News",
      confidence: 0.9,
      sources: [
        { name: "Reuters", domain: "reuters.com", url: "https://www.reuters.com/world/example" },
        { name: "BBC News", domain: "bbc.com", url: "https://www.bbc.com/news/example" },
      ],
    },
  };
}

function chat(partial: Partial<NewsChatSession>): NewsChatSession {
  return {
    id: "news_11111111-1111-1111-1111-111111111111",
    title: "Test session",
    newspaper: "global",
    messages: [],
    runs: [],
    latestStories: [],
    revamps: [],
    category: "inmate-news",
    region: "us-en",
    createdAt: "2026-12-03T00:00:00.000Z",
    updatedAt: "2026-12-03T00:00:00.000Z",
    ...partial,
  };
}

describe("news story lookup", () => {
  it("finds a story that is still on screen from an older research run", () => {
    const older = story("story_older000001", 1);
    const newer = story("story_newer000001", 2);
    const session = chat({
      latestStories: [newer],
      runs: [
        {
          id: "run_newer000001",
          category: "global",
          categoryLabel: "Global",
          region: "wt-wt",
          query: "newer",
          stories: [newer],
          createdAt: "2026-12-03T02:00:00.000Z",
        },
        {
          id: "run_older000001",
          category: "global",
          categoryLabel: "Global",
          region: "wt-wt",
          query: "older",
          stories: [older],
          createdAt: "2026-12-03T01:00:00.000Z",
        },
      ],
    });

    expect(findChatStory(session, { storyId: older.id })).toEqual(older);
  });

  it("finds a story from an older research message even without a run", () => {
    const older = story("story_message00001", 3);
    const session = chat({
      messages: [
        {
          id: "msg_message00001",
          role: "assistant",
          content: "Here are your verified stories.",
          at: "2026-12-03T01:00:00.000Z",
          kind: "research",
          stories: [older],
        },
      ],
    });

    expect(findChatStory(session, { storyId: older.id })).toEqual(older);
  });

  it("resolves by rank when no story id is sent", () => {
    const newest = story("story_rank0000001", 1);
    const session = chat({ latestStories: [newest] });

    expect(findChatStory(session, { rank: 1 })).toEqual(newest);
  });

  it("returns undefined only when the story is nowhere in the session", () => {
    const session = chat({ latestStories: [story("story_present00001", 1)] });

    expect(findChatStory(session, { storyId: "story_absent000001" })).toBeUndefined();
  });
});
