import { describe, expect, it } from "vitest";
import { COLUMNISTS } from "@/lib/news/catalog";
import { normalizeRevampArticle, normalizeStory } from "../normalize";

describe("normalizeRevampArticle", () => {
  it("normalizes a text-only columnist revamp with image source and approved columnist", () => {
    const article = normalizeRevampArticle({
      id: "revamp_2e733fc3-54da-473d-b8fa-bfc424830683",
      storyId: "story_a7e8d97605aba0",
      newspaper: "global",
      category: "criminal-law-sentencing",
      region: "us-en",
      language: "en",
      columnistName: "Thomas Collins",
      columnistBeat: "Legal & Government Affairs Reporter",
      heading: "Federal Commission Updates Sentencing Guidelines for Nonviolent Cases",
      subHeading: "New federal policy changes clarify retroactive eligibility across U.S. districts.",
      paragraphs: [
        "The U.S. Sentencing Commission approved updated federal guidelines aimed at clarifying eligibility for sentence reductions in qualifying cases.",
        "Legal analysts noted the policy applies across multiple federal circuits and offers clearer guidance for defense attorneys and inmates.",
      ],
      imageSource: {
        url: "https://media.nbcnews.com/courthouse.jpg",
        credit: "Getty Images / NBC News",
        pageUrl: "https://www.nbcnews.com/politics/sentencing-update",
      },
      originalHeadline: "Sentencing Commission updates guidelines",
      sourceUrl: "https://www.nbcnews.com/politics/sentencing-update",
      sourceName: "NBC News",
      createdAt: new Date().toISOString(),
      model: "gemini-3.5-flash-lite",
      basis: "full-article",
    });

    expect(article).not.toBeNull();
    expect(article?.columnistName).toBe("Thomas Collins");
    expect(article?.imageSource.credit).toBe("Getty Images / NBC News");
    expect(article?.paragraphs).toHaveLength(2);
  });

  it("never keeps an unapproved columnist name and falls back to the 15-columnist roster", () => {
    const article = normalizeRevampArticle({
      id: "revamp_2e733fc3-54da-473d-b8fa-bfc424830684",
      storyId: "story_a7e8d97605aba1",
      newspaper: "sports",
      category: "sports",
      columnistName: "Random Unapproved Writer",
      heading: "Championship Contenders Open Training Camp Ahead of Season",
      subHeading: "Coaches focus on team discipline and rookie development.",
      paragraphs: [
        "Players returned to the field this week as coaches emphasized fundamentals and conditioning ahead of opening day.",
      ],
      sourceUrl: "https://www.tmz.com/sports/training-camp",
      sourceName: "TMZ",
      createdAt: new Date().toISOString(),
    });

    expect(article).not.toBeNull();
    expect(COLUMNISTS.some((c) => c.name === article?.columnistName)).toBe(true);
    expect(article?.columnistName).toBe("Jake Harrison");
  });
});

describe("normalizeStory", () => {
  it("preserves priority channel flag and inmate criteria evaluation", () => {
    const story = normalizeStory({
      id: "story_1234567890abcd",
      rank: 1,
      headline: "Community College Expands Inmate Education Grant Access",
      summary: "More incarcerated learners can now enroll in accredited coursework.",
      newspaper: "global",
      category: "inmate-education",
      region: "us-en",
      sourceName: "NBC News",
      sourceUrl: "https://www.nbcnews.com/news/inmate-education",
      priorityChannel: true,
      criteria: {
        allPassed: true,
        passedCount: 8,
        tier: "green",
        checks: {
          usRelevance: true,
          inmateSuitability: true,
          positiveValue: true,
          educationalValue: true,
          contentSensitivity: true,
          evergreenValue: true,
          timelessOneMonth: true,
          feelsUpdated: true,
        },
      },
      verification: {
        verified: true,
        sourceCount: 2,
        badge: "NBC News + 1 more",
        confidence: 1,
        sources: [
          {
            name: "NBC News",
            domain: "nbcnews.com",
            url: "https://www.nbcnews.com/news/inmate-education",
            direct: true,
          },
        ],
      },
    });
    expect(story).not.toBeNull();
    expect(story?.priorityChannel).toBe(true);
    expect(story?.criteria?.tier).toBe("green");
    expect(story?.criteria?.allPassed).toBe(true);
  });
});
