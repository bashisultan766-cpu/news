import { describe, expect, it } from "vitest";
import type { NewsChatMessage, NewsStory } from "@/lib/news/types";
import type { NewsChatContext } from "../chat";
import { countFromHistory, isFollowUpRequest, planNewsResearch } from "../chat";

/** Offline deterministic client: force the no-Gemini path. */
const offline = { json: async () => { throw new Error("offline"); } } as never;

function fakeClient(payload: Record<string, unknown>) {
  return {
    json: async () => ({ value: payload, model: "fake", attempts: 1 }),
  } as never;
}

const base: NewsChatContext = {
  message: "hi",
  category: "global",
  region: "wt-wt",
  messages: [],
  stories: [],
  revamps: [],
};

function msg(role: "user" | "assistant", content: string, id: string): NewsChatMessage {
  return { id, role, content, at: "2026-11-28T06:00:00Z", kind: "text" };
}

function story(rank: number, sourceUrl: string, headline: string): NewsStory {
  return {
    id: `story_${String(rank).padStart(8, "0")}`,
    rank,
    headline,
    summary: `Summary for ${headline}.`,
    category: "custom",
    region: "wt-wt",
    sourceName: "Reuters",
    sourceUrl,
    publishedAt: "2026-11-27T08:00:00Z",
    publishedLabel: "2h ago",
    verification: { verified: true, sourceCount: 2, badge: "Verified: Reuters + BBC News", confidence: 0.9, sources: [] },
  };
}

describe("planNewsResearch — unified planner", () => {
  it("answers greetings as chat without a search", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "Assalam o Alaikum, kaise ho?" },
      { client: fakeClient({ mode: "conversational_chat", reply: "Wa alaikum salam! Main theek hoon." }) },
    );
    expect(plan.kind).toBe("chat");
    if (plan.kind === "chat") expect(plan.reply).toContain("Wa alaikum salam");
  });

  it("answers follow-up questions from on-screen stories", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "are these news fresh?", stories: [story(2, "https://www.reuters.com/x", "Cabinet approves new energy policy")] },
      { client: fakeClient({ mode: "contextual_qa", reply: "#2 is 2h old and cross-verified by Reuters and BBC." }) },
    );
    expect(plan.kind).toBe("qa");
    if (plan.kind === "qa") expect(plan.reply).toContain("2h old");
  });

  it("extracts an exact count and true topic from natural phrasing", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me 12 latest sports news" },
      { client: fakeClient({ mode: "news_research", category: "us-sports", topic: "US sports", count: 12 }) },
    );
    expect(plan).toMatchObject({ kind: "search", category: "us-sports", count: 12 });
  });

  it("resolves ordinal revamp requests", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "I like the second one, rewrite and make images for it" },
      { client: fakeClient({ mode: "revamp_story", rank: 2 }) },
    );
    expect(plan).toEqual({ kind: "revamp", rank: 2 });
  });
});

describe("chat priority & typed topics (no sticky-pill override)", () => {
  it("'give me health news' (4 words) is a topic search, NOT a follow-up, NOT global", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me health news", category: "global" },
      { client: offline },
    );
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.followUp).toBe(false);
    expect(plan.category).not.toBe("global");
    expect(plan.category).toBe("custom");
    expect(plan.query).toBe("health");
    expect(plan.mode).toBe("custom");
  });

  it("typed message wins over a sticky pill / session category", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me health news", category: "us-sports" },
      { client: offline },
    );
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).not.toBe("us-sports");
    expect(plan.category).toBe("custom");
    expect(plan.query).toBe("health");
  });

  it("'AI breakthroughs' is a custom topic, never overwritten with global", async () => {
    const plan = await planNewsResearch({ ...base, message: "AI breakthroughs" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).toBe("custom");
    expect(plan.category).not.toBe("global");
    expect(plan.query?.toLowerCase()).toContain("ai");
  });

  it("'cricket news' is a custom topic, not forced to US Sports or global", async () => {
    const plan = await planNewsResearch({ ...base, message: "cricket news", category: "global" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).toBe("custom");
    expect(plan.category).not.toBe("global");
    expect(plan.category).not.toBe("us-sports");
  });

  it("a typed topic takes priority even when a model says global", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me health news" },
      { client: fakeClient({ mode: "news_research", category: "global", topic: "health", count: 4 }) },
    );
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).not.toBe("global");
    expect(plan.category).toBe("custom");
    expect(plan.count).toBe(4);
  });

  it("top UI pills trigger a category fetch ONLY when categoryOverride is passed", async () => {
    // No categoryOverride -> sticky pill NOT applied server-side.
    const noPill = await planNewsResearch({ ...base, message: "Get me today's top 5 verified news.", category: "global" }, { client: offline });
    // No categoryOverride -> a sticky pill does NOT trigger a category-desk fetch.
    expect(noPill.kind).not.toBe("search");

    // Explicit pill click -> category-desk fetch.
    const pill = await planNewsResearch(
      { ...base, message: "Get me today's top 5 verified news.", categoryOverride: "arab" },
      { client: offline },
    );
    expect(pill.kind).toBe("search");
    if (pill.kind !== "search") return;
    expect(pill.category).toBe("arab");
    expect(pill.mode).toBe("category_desk");
    expect(pill.query).toBeUndefined();
    expect(pill.followUp).toBe(false);
  });

  it("a typed new topic still wins over an explicit pill click", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me health news", categoryOverride: "us-sports" },
      { client: offline },
    );
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).toBe("custom");
    expect(plan.query).toBe("health");
  });
});

describe("multi-turn memory & follow-ups", () => {
  const prior: NewsStory[] = [
    story(1, "https://www.reuters.com/health/1", "Health agency approves new treatment"),
    story(2, "https://www.bbc.com/health/2", "Health officials report record vaccinations"),
  ];
  const memory = {
    ...base,
    category: "custom",
    topic: "health",
    subQueries: ["health", "health policy", "healthcare"],
    seenStoryUrls: ["https://www.reuters.com/health/1", "https://www.bbc.com/health/2"],
    stories: prior,
  };

  it("'5 more' is an explicit follow-up preserving topic, subQueries, seenStoryUrls", async () => {
    const plan = await planNewsResearch({ ...memory, message: "5 more" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.followUp).toBe(true);
    expect(plan.topic).toBe("health");
    expect(plan.subQueries).toEqual(["health", "health policy", "healthcare"]);
    expect(plan.count).toBe(5);
    expect(plan.query).toBe("health");
    expect(plan.seenStoryUrls).toContain("https://www.reuters.com/health/1");
    expect(plan.seenStoryUrls).toContain("https://www.bbc.com/health/2");
  });

  it("'show the rest' is a follow-up; 'only verified' is a follow-up", async () => {
    expect(isFollowUpRequest("show the rest", true)).toBe(true);
    expect(isFollowUpRequest("only verified", true)).toBe(true);
    const rest = await planNewsResearch({ ...memory, message: "show the rest" }, { client: offline });
    expect(rest.kind).toBe("search");
    if (rest.kind === "search") expect(rest.topic).toBe("health");
    const verified = await planNewsResearch({ ...memory, message: "only verified" }, { client: offline });
    expect(verified.kind).toBe("search");
    if (verified.kind === "search") expect(verified.followUp).toBe(true);
  });

  it("NOT a follow-up merely because a message is short (no `<= 4 words` heuristic)", async () => {
    // 4-word message WITH a new topic -> fresh topic search.
    const plan = await planNewsResearch({ ...memory, message: "give me health news" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.followUp).toBe(false);
    expect(isFollowUpRequest("give me health news", true)).toBe(false);
    expect(isFollowUpRequest("AI breakthroughs", true)).toBe(false);
    expect(isFollowUpRequest("cricket news", true)).toBe(false);
  });

  it("multi-turn '5 more' deduplication excludes already-shown URLs", async () => {
    const first = await planNewsResearch({ ...memory, message: "5 more" }, { client: offline });
    expect(first.kind).toBe("search");
    if (first.kind !== "search") return;
    const excluded = new Set(first.seenStoryUrls);
    expect(excluded.has("https://www.reuters.com/health/1")).toBe(true);
    expect(excluded.has("https://www.bbc.com/health/2")).toBe(true);
    // A second follow-up carries the growing exclusion set forward.
    const second = await planNewsResearch(
      { ...memory, message: "5 more", seenStoryUrls: [...memory.seenStoryUrls, "https://www.apnews.com/health/3"], stories: [...prior, story(3, "https://www.apnews.com/health/3", "Health systems see rising demand")] },
      { client: offline },
    );
    expect(second.kind).toBe("search");
    if (second.kind !== "search") return;
    expect(second.seenStoryUrls).toContain("https://www.apnews.com/health/3");
  });
});

describe("countFromHistory scans ONLY user messages", () => {
  it("ignores counts inside assistant messages", () => {
    const messages = [
      msg("user", "give me 3 health stories", "msg_1"),
      msg("assistant", "Here are 3 stories... or should I give you 99 more?", "msg_2"),
      msg("assistant", "I added 7 and then 42 more.", "msg_3"),
    ];
    expect(countFromHistory(messages)).toBe(3);
  });

  it("finds the latest user count scanning backwards", () => {
    const messages = [
      msg("user", "give me 3 health stories", "msg_1"),
      msg("assistant", "ok", "msg_2"),
      msg("user", "5 more", "msg_3"),
    ];
    expect(countFromHistory(messages)).toBe(5);
  });

  it("returns null when only assistant messages contain numbers", () => {
    const messages = [msg("assistant", "Here are 12 stories.", "msg_1")];
    expect(countFromHistory(messages)).toBeNull();
  });
});
