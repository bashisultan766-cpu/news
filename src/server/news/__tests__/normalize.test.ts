import { describe, expect, it } from "vitest";
import { normalizeRevampArticle, normalizeRevampImage, normalizeStory } from "../normalize";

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
    expect(image?.mode).toBe("vision_fallback");
  });

  it("keeps a reference-edit mode and objective scene evidence", () => {
    const image = normalizeRevampImage({
      id: "asset_1f8f67f4-5848-4562-ab30-115816ea8734",
      url: "/api/news/assets/asset_1f8f67f4-5848-4562-ab30-115816ea8734",
      role: "cover",
      index: 0,
      alt: "Players contesting a ball",
      prompt: "A composition-locked reference edit.",
      mode: "reference_edit",
      original: { url: "https://www.reuters.com/photo.jpg" },
      scene: {
        scene: "Two players contest a loose ball on a wet pitch under floodlights.",
        cameraFraming: "Eye-level telephoto",
        setting: "Floodlit pitch",
        lighting: "Cool floodlights",
        subjects: "Two players",
        action: "Contesting a ball",
        wardrobe: "Red and white kits",
        weather: "Light rain",
        crowd: "Packed stand",
        palette: ["red", "white", "green"],
      },
    });
    expect(image?.mode).toBe("reference_edit");
    expect(image?.scene?.cameraFraming).toBe("Eye-level telephoto");
    expect(image?.scene?.palette).toEqual(["red", "white", "green"]);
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

describe("normalizeRevampArticle", () => {
  it("keeps a text-only revamp when every visual failed", () => {
    const article = normalizeRevampArticle({
      id: "revamp_2e733fc3-54da-473d-b8fa-bfc424830683",
      storyId: "story_a7e8d97605aba0",
      headline: "Cabinet approves sweeping energy policy",
      dek: "Ministers backed the measures after a long debate, according to Reuters.",
      originalHeadline: "Cabinet approves energy policy",
      sourceUrl: "https://www.reuters.com/world/energy-policy",
      sourceName: "Reuters",
      category: "global",
      region: "wt-wt",
      blocks: [
        { type: "heading", text: "The vote" },
        { type: "paragraph", text: "The cabinet approved the policy after a lengthy debate, according to Reuters." },
      ],
      cover: null,
      images: [],
      wordCount: 15,
      createdAt: new Date().toISOString(),
      model: "gemini-test",
      basis: "summary",
      imageErrors: ["Every configured image key and account is out of quota."],
    });

    expect(article).not.toBeNull();
    expect(article?.cover).toBeNull();
    expect(article?.images).toEqual([]);
    expect(article?.imageErrors).toHaveLength(1);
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
