import { describe, expect, it } from "vitest";
import { normalizeRevampImage, normalizeStory } from "../normalize";

describe("normalizeRevampImage", () => {
  it("accepts same-origin generated asset paths", () => {
    const image = normalizeRevampImage({
      id: "asset_1f8f67f4-5848-4562-ab30-115816ea8734",
      url: "/api/news/assets/asset_1f8f67f4-5848-4562-ab30-115816ea8734",
      role: "cover",
      index: 0,
      alt: "Generated cover",
      prompt: "A rights-safe editorial scene.",
    });
    expect(image).not.toBeNull();
    expect(image?.url).toBe("/api/news/assets/asset_1f8f67f4-5848-4562-ab30-115816ea8734");
  });

  it("rejects paths outside the news asset namespace", () => {
    expect(
      normalizeRevampImage({
        id: "asset_1f8f67f4-5848-4562-ab30-115816ea8734",
        url: "/api/branding/assets/asset_1f8f67f4-5848-4562-ab30-115816ea8734",
        role: "cover",
        index: 0,
        alt: "",
        prompt: "",
      }),
    ).toBeNull();
  });
});

describe("normalizeStory", () => {
  it("accepts single-source fills with the unverified badge", () => {
    const story = normalizeStory({
      id: "story_1234567890abcd",
      rank: 1,
      headline: "A fresh report from an open outlet",
      summary: "A concise verified RSS description.",
      category: "global",
      region: "wt-wt",
      sourceName: "The Guardian",
      sourceUrl: "https://www.theguardian.com/world/example",
      verification: {
        verified: false,
        sourceCount: 1,
        badge: "Single Source / Unverified: The Guardian · 2h ago",
        confidence: 0.55,
        sources: [{
          name: "The Guardian",
          domain: "theguardian.com",
          url: "https://www.theguardian.com/world/example",
          direct: true,
        }],
      },
      fallback: true,
    });
    expect(story).not.toBeNull();
    expect(story?.verification.verified).toBe(false);
    expect(story?.verification.badge).toContain("Single Source / Unverified");
  });
});
