import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewsChatSession, NewsStory } from "@/lib/news/types";

const mocks = vi.hoisted(() => ({
  scrapeNews: vi.fn(),
  fetchEditorialImage: vi.fn(),
  generateEditorialVisuals: vi.fn(),
  json: vi.fn(),
  mutateNewsChat: vi.fn(),
  saveNewsAsset: vi.fn(),
}));

vi.mock("../researchClient", () => ({ scrapeNews: mocks.scrapeNews }));
vi.mock("../referenceImage", () => ({ fetchEditorialImage: mocks.fetchEditorialImage }));
vi.mock("../imagePipeline", () => ({
  generateEditorialVisuals: mocks.generateEditorialVisuals,
}));
vi.mock("@/server/brandingStudio/geminiClient", () => ({
  geminiClient: { json: mocks.json },
}));
vi.mock("../store", () => ({
  newNewsMessageId: () => "msg_newsrevamp0001",
  mutateNewsChat: mocks.mutateNewsChat,
}));
vi.mock("../assetStore", () => ({ saveNewsAsset: mocks.saveNewsAsset }));

import { revampNewsStory } from "../revamp";

const story: NewsStory = {
  id: "story_21c1cab1c74aaa",
  rank: 1,
  headline: "Cabinet approves a new energy policy",
  summary: "The policy was announced yesterday after a long debate, according to Reuters.",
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

const chat: NewsChatSession = {
  id: "news_11111111-1111-1111-1111-111111111111",
  title: "Test session",
  messages: [],
  runs: [],
  latestStories: [story],
  revamps: [],
  category: "global",
  region: "wt-wt",
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
};

const paragraph =
  "The cabinet approved the policy after a lengthy debate, according to Reuters, and officials said the measures would take effect next year across the energy sector.";

const rewrite = {
  headline: "Cabinet approves sweeping energy policy",
  dek: "Ministers backed the measures after a long debate, according to Reuters.",
  sections: [
    { heading: "A decisive vote", paragraphs: [paragraph, paragraph] },
    { heading: "What happens next", paragraphs: [paragraph, paragraph] },
    { heading: "Reaction", paragraphs: [paragraph] },
  ],
};

const scene = {
  scene:
    "A wide eye-level view of a low modern government building at midday, with a small group of people in dark coats standing on the steps and a few parked cars in the foreground.",
  cameraFraming: "Wide eye-level view",
  setting: "Low modern government building",
  lighting: "Flat midday daylight",
  subjects: "A small group of people in dark coats",
  action: "Standing on the steps",
  wardrobe: "Dark coats",
  weather: "Overcast",
  crowd: "A few bystanders",
  palette: ["grey", "sand", "dark navy"],
};

let assetCounter = 0;

beforeEach(() => {
  vi.clearAllMocks();
  assetCounter = 0;
  mocks.scrapeNews.mockResolvedValue({
    url: story.sourceUrl,
    title: story.headline,
    siteName: story.sourceName,
    byline: "",
    excerpt: story.summary,
    coverImage: null,
    images: [],
    sections: [{ heading: "", paragraphs: [story.summary] }],
    paragraphs: [],
    text: story.summary,
    wordCount: 120,
    extraction: "full-article",
  });
  mocks.json.mockResolvedValue({ value: rewrite, model: "gemini-test" });
  mocks.mutateNewsChat.mockResolvedValue(undefined);
  mocks.saveNewsAsset.mockImplementation(async (_bytes, _mime, meta) => {
    assetCounter += 1;
    const id = `asset_00000000-0000-4000-8000-00000000000${assetCounter}`;
    return {
      id,
      url: `/api/news/assets/${id}`,
      role: meta.role,
      prompt: meta.prompt,
      alt: meta.alt,
    };
  });
});

describe("news revamp degradation", () => {
  it("keeps the rewritten article when every visual provider fails", async () => {
    mocks.generateEditorialVisuals.mockResolvedValue({
      outputs: [null, null],
      failures: [
        { index: 0, message: "Gemini quota or rate limit reached. Check your API plan and retry later." },
        { index: 1, message: "Gemini quota or rate limit reached. Check your API plan and retry later." },
      ],
      notes: [],
    });

    const article = await revampNewsStory({ chat, story });

    expect(article.headline).toBe(rewrite.headline);
    expect(article.dek).toBe(rewrite.dek);
    expect(article.blocks.some((block) => block.type === "paragraph")).toBe(true);
    expect(article.cover).toBeNull();
    expect(article.images).toEqual([]);
    expect(article.imageErrors.join(" ")).toMatch(/out of quota/i);
    expect(article.imageErrors.join(" ")).toMatch(/rewritten article was saved without new visuals/i);

    expect(mocks.mutateNewsChat).toHaveBeenCalledTimes(1);
    const update = mocks.mutateNewsChat.mock.calls[0]?.[1] as (current: NewsChatSession) => NewsChatSession;
    const persisted = update(chat);
    expect(persisted.revamps[0]).toEqual(article);
    expect(persisted.messages.at(-1)?.content).toMatch(/rewritten article/i);
  });

  it("saves both the cover and inline visual with their pipeline mode", async () => {
    mocks.generateEditorialVisuals.mockResolvedValue({
      outputs: [
        {
          mode: "vision_fallback",
          prompt: "Cover scene prompt",
          scene,
          bytes: new Uint8Array([1]),
          mime: "image/jpeg",
          model: "gemini-image",
          notes: [],
        },
        {
          mode: "vision_fallback",
          prompt: "Inline scene prompt",
          bytes: new Uint8Array([2]),
          mime: "image/jpeg",
          model: "gemini-image",
          notes: [],
        },
      ],
      failures: [],
      notes: ["One scene was rebuilt from verified article facts."],
    });

    const article = await revampNewsStory({ chat, story });

    expect(mocks.generateEditorialVisuals).toHaveBeenCalledTimes(1);
    const requests = mocks.generateEditorialVisuals.mock.calls[0]?.[0] as {
      role: string;
      reference: unknown;
      storyId: string;
    }[];
    expect(requests.map((request) => request.role)).toEqual(["cover", "inline"]);
    expect(requests.every((request) => request.storyId === story.id)).toBe(true);

    expect(article.cover?.mode).toBe("vision_fallback");
    expect(article.cover?.scene).toEqual(scene);
    expect(article.images).toHaveLength(2);
    expect(article.images[1]?.mode).toBe("vision_fallback");
    expect(article.blocks.filter((block) => block.type === "image")).toHaveLength(1);
    expect(article.imageErrors).toContain("One scene was rebuilt from verified article facts.");
  });

  it("fetches the story's original image as the direct reference for the cover", async () => {
    const storyWithImage: NewsStory = {
      ...story,
      imageUrl: "https://cdn.reuters.com/world/energy-policy.jpg",
    };
    const reference = {
      bytes: new Uint8Array([7, 7, 7]),
      mime: "image/jpeg" as const,
      width: 1600,
      height: 900,
    };
    mocks.fetchEditorialImage.mockResolvedValue(reference);
    mocks.generateEditorialVisuals.mockImplementation(
      async (requests: { role: string; reference: unknown }[]) => ({
        outputs: requests.map((request, index) => ({
          mode: request.reference ? "reference_edit" : "vision_fallback",
          prompt: `prompt-${index}`,
          bytes: new Uint8Array([index + 1]),
          mime: "image/jpeg",
          model: "gemini-image",
          notes: [],
        })),
        failures: [],
        notes: [],
      }),
    );

    const article = await revampNewsStory({ chat, story: storyWithImage });

    expect(mocks.fetchEditorialImage).toHaveBeenCalledWith(
      storyWithImage.imageUrl,
      { referer: story.sourceUrl },
    );
    const requests = mocks.generateEditorialVisuals.mock.calls[0]?.[0] as {
      role: string;
      reference: unknown;
    }[];
    expect(requests).toHaveLength(1);
    expect(requests[0]?.role).toBe("cover");
    expect(requests[0]?.reference).toBe(reference);
    expect(article.cover?.mode).toBe("reference_edit");
    expect(article.cover?.original?.url).toBe(storyWithImage.imageUrl);
  });

  it("still fails honestly when the caller cancels the revamp", async () => {
    const controller = new AbortController();
    mocks.generateEditorialVisuals.mockImplementation(async () => {
      controller.abort();
      return { outputs: [null, null], failures: [], notes: [] };
    });

    await expect(revampNewsStory({ chat, story, signal: controller.signal })).rejects.toMatchObject({
      kind: "timeout",
    });
    expect(mocks.mutateNewsChat).not.toHaveBeenCalled();
  });
});
