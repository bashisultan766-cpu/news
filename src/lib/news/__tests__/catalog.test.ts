import { describe, expect, it } from "vitest";
import {
  COLUMNISTS,
  INMATE_CRITERIA,
  NEWSPAPERS,
  NEWS_CATEGORIES,
  PRIORITY_CHANNELS,
  columnistForCategory,
  findColumnistByName,
  isPriorityChannelDomain,
} from "../catalog";

describe("newsroom domain catalog", () => {
  it("defines the exact 4 newspapers and 20 shared categories", () => {
    expect(NEWSPAPERS.map((n) => n.label)).toEqual([
      "Global Newspaper",
      "Urban Newspaper",
      "Spanish Newspaper",
      "Sports Newspaper",
    ]);
    expect(NEWS_CATEGORIES).toHaveLength(20);
  });

  it("defines all 10 priority channels and 8 inmate criteria", () => {
    expect(PRIORITY_CHANNELS).toHaveLength(10);
    expect(INMATE_CRITERIA).toHaveLength(8);
    expect(isPriorityChannelDomain("https://www.tmz.com/2026/12/01/test")).toBe(true);
    expect(isPriorityChannelDomain("https://pagesix.com/story")).toBe(true);
    expect(isPriorityChannelDomain("https://www.nbcnews.com/news/test")).toBe(true);
    expect(isPriorityChannelDomain("https://hiphopdx.com/news/test")).toBe(true);
    expect(isPriorityChannelDomain("https://www.thehollywoodgossip.com/test")).toBe(true);
    expect(isPriorityChannelDomain("https://example.org/other")).toBe(false);
  });

  it("maps every category strictly to the 15 approved columnists", () => {
    expect(COLUMNISTS).toHaveLength(15);
    const allowed = new Set(COLUMNISTS.map((c) => c.name));
    for (const category of NEWS_CATEGORIES) {
      const col = columnistForCategory(category.id);
      expect(allowed.has(col.name)).toBe(true);
    }
    expect(findColumnistByName("Angela Morris")?.name).toBe("Angela Morris, Columnist");
    expect(findColumnistByName("King DBMF Love")?.beat).toBe("Heart Talks: Relationship & Family Advice");
    expect(findColumnistByName("Someone Else")).toBeUndefined();
  });

  it("routes custom chat topics accurately across the 15 columnist beats", () => {
    expect(columnistForCategory("custom", "NFL quarterback comeback win").name).toBe("Jake Harrison");
    expect(columnistForCategory("custom", "Hip hop album release concert").name).toBe("Jordan Blake, Music Editor");
    expect(columnistForCategory("custom", "AI tech device innovation").name).toBe("Megan Scott");
    expect(columnistForCategory("custom", "Aries weekly zodiac horoscope").name).toBe("Sophia Bennett");
    expect(columnistForCategory("custom", "Daily habit and mindset routine").name).toBe("Jason Parker");
    expect(columnistForCategory("custom", "Luxury mansion real estate market").name).toBe("Isabella Laurent");
    expect(columnistForCategory("custom", "Family relationship advice and healing").name).toBe("King DBMF Love");
    expect(columnistForCategory("custom", "Prison wife letter and visitation support").name).toBe("Angela Morris, Columnist");
  });
});
