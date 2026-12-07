import { describe, expect, it, vi } from "vitest";
import type { NewsChatMessage, NewsStory } from "@/lib/news/types";
import type { NewsChatContext } from "../chat";
import { countFromHistory, isFollowUpRequest, planNewsResearch } from "../chat";

const offline = { json: async () => { throw new Error("offline"); } } as never;

function fakeClient(payload: Record<string, unknown>) {
  return {
    json: async () => ({ value: payload, model: "fake", attempts: 1 }),
  } as never;
}

const base: NewsChatContext = {
  message: "hi",
  newspaper: "global",
  category: "inmate-news",
  region: "us-en",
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
    newspaper: "global",
    category: "custom",
    region: "us-en",
    sourceName: "NBC News",
    sourceUrl,
    publishedAt: "2026-11-27T08:00:00Z",
    publishedLabel: "2h ago",
    verification: { verified: true, sourceCount: 2, badge: "NBC News + 1 more", confidence: 0.9, sources: [] },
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
      { ...base, message: "are these news fresh?", stories: [story(2, "https://www.nbcnews.com/x", "Prison education bill passes")] },
      { client: fakeClient({ mode: "contextual_qa", reply: "#2 is 2h old from NBC News." }) },
    );
    expect(plan.kind).toBe("qa");
    if (plan.kind === "qa") expect(plan.reply).toContain("2h old");
  });

  it("extracts an exact count and category from natural phrasing", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "give me 12 latest sports news", newspaper: "sports" },
      { client: fakeClient({ mode: "news_research", category: "sports", topic: "sports", count: 12 }) },
    );
    expect(plan).toMatchObject({ kind: "search", newspaper: "sports", category: "sports", count: 12 });
  });

  it("resolves ordinal revamp requests", async () => {
    const plan = await planNewsResearch(
      { ...base, message: "revamp the second story" },
      { client: fakeClient({ mode: "revamp_story", rank: 2 }) },
    );
    expect(plan).toEqual({ kind: "revamp", rank: 2 });
  });
});

describe("chat priority & typed topics (4 newspapers x 20 categories)", () => {
  it("'cricket news' is a custom topic, never overwritten with global or inmate-news", async () => {
    const plan = await planNewsResearch({ ...base, message: "cricket news" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).toBe("custom");
    expect(plan.query?.toLowerCase()).toContain("cricket");
  });

  it("'AI breakthroughs' is a custom topic, never overwritten with inmate-news", async () => {
    const plan = await planNewsResearch({ ...base, message: "AI breakthroughs" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.category).toBe("custom");
    expect(plan.query?.toLowerCase()).toContain("ai");
  });

  it("category pills trigger a category_desk fetch ONLY when categoryOverride is passed", async () => {
    const noPill = await planNewsResearch(
      { ...base, message: "Get me 10 latest stories.", category: "inmate-news" },
      { client: offline },
    );
    expect(noPill.kind).not.toBe("search");

    const pill = await planNewsResearch(
      {
        ...base,
        newspaper: "spanish",
        message: "Get me 10 latest stories in Spanish Newspaper for category criminal-law-sentencing.",
        categoryOverride: "criminal-law-sentencing",
      },
      { client: offline },
    );
    expect(pill.kind).toBe("search");
    if (pill.kind !== "search") return;
    expect(pill.newspaper).toBe("spanish");
    expect(pill.category).toBe("criminal-law-sentencing");
    expect(pill.mode).toBe("category_desk");
    expect(pill.language).toBe("es");
  });
});

describe("multi-turn memory & follow-ups", () => {
  const prior: NewsStory[] = [
    story(1, "https://www.nbcnews.com/health/1", "Health agency approves new program"),
    story(2, "https://www.cnn.com/health/2", "Officials report record enrollment"),
  ];
  const memory = {
    ...base,
    category: "custom",
    topic: "mental wellness",
    subQueries: ["mental wellness", "wellness tips"],
    seenStoryUrls: ["https://www.nbcnews.com/health/1", "https://www.cnn.com/health/2"],
    stories: prior,
  };

  it("'5 more' is an explicit follow-up preserving topic and seenStoryUrls", async () => {
    const plan = await planNewsResearch({ ...memory, message: "5 more" }, { client: offline });
    expect(plan.kind).toBe("search");
    if (plan.kind !== "search") return;
    expect(plan.followUp).toBe(true);
    expect(plan.topic).toBe("mental wellness");
    expect(plan.count).toBe(5);
    expect(plan.seenStoryUrls).toContain("https://www.nbcnews.com/health/1");
  });

  it("isFollowUpRequest checks explicit prior reference", () => {
    expect(isFollowUpRequest("show the rest", true)).toBe(true);
    expect(isFollowUpRequest("cricket news", true)).toBe(false);
  });
});

describe("countFromHistory scans ONLY user messages", () => {
  it("ignores counts inside assistant messages", () => {
    const messages = [
      msg("user", "give me 3 inmate stories", "msg_1"),
      msg("assistant", "Here are 3 stories... or should I give you 99 more?", "msg_2"),
    ];
    expect(countFromHistory(messages)).toBe(3);
  });
});

describe("editorial Q&A on loaded stories & Cloudflare text fallback", () => {
  const loaded = [
    story(1, "https://nypost.com/entertainment/1", "Actor celebrates hometown housing project"),
    story(2, "https://www.nbcnews.com/entertainment/2", "Oscars snubs spark industry debate"),
  ];

  it("keeps cross-category suitability questions in contextual_qa with preserved line breaks", async () => {
    const multilineReply =
      "Story #1: Partial Yes — mentions housing project.\n\nStory #2: No — pure awards entertainment, does not fit Real Estate.";
    const plan = await planNewsResearch(
      {
        ...base,
        newspaper: "urban",
        category: "entertainment",
        message: "Can we put these 10 stories in Real Estate? Yes or no with reasons.",
        stories: loaded,
      },
      { client: fakeClient({ mode: "contextual_qa", reply: multilineReply }) },
    );
    expect(plan.kind).toBe("qa");
    if (plan.kind === "qa") {
      expect(plan.reply).toContain("\n\n");
      expect(plan.reply).toContain("Story #2: No");
    }
  });

  it("detects Roman Urdu cross-category suitability questions offline without starting a search", async () => {
    const plan = await planNewsResearch(
      {
        ...base,
        newspaper: "urban",
        category: "entertainment",
        message: "kya yeh 10 news hum Real Estate mein put kar sakte hain ya use kar sakte hain?",
        stories: loaded,
      },
      { client: offline },
    );
    expect(plan.kind).toBe("qa");
  });

  it("falls back to Cloudflare Workers AI when Gemini text fails in chat", async () => {
    const prevModel = process.env.CLOUDFLARE_TEXT_MODEL;
    const prevAcc = process.env.BF_CF_TEXT_ACCOUNT_ID;
    const prevTok = process.env.BF_CF_TEXT_API_TOKEN;
    process.env.CLOUDFLARE_TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
    process.env.BF_CF_TEXT_ACCOUNT_ID = "acc-test-123";
    process.env.BF_CF_TEXT_API_TOKEN = "tok-test-xyz";

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          result: {
            response: JSON.stringify({
              mode: "contextual_qa",
              reply: "Haan, Story #1 Real Estate angle ke saath chal sakti hai; Story #2 entertainment ke liye behtar hai.",
            }),
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const plan = await planNewsResearch(
        {
          ...base,
          newspaper: "urban",
          category: "entertainment",
          message: "kya yeh news real estate mein use kar sakte hain?",
          stories: loaded,
        },
        { client: offline, allowCloudflareFallback: true },
      );
      expect(plan.kind).toBe("qa");
      if (plan.kind === "qa") {
        expect(plan.reply).toContain("Story #1");
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      if (prevModel === undefined) delete process.env.CLOUDFLARE_TEXT_MODEL;
      else process.env.CLOUDFLARE_TEXT_MODEL = prevModel;
      if (prevAcc === undefined) delete process.env.BF_CF_TEXT_ACCOUNT_ID;
      else process.env.BF_CF_TEXT_ACCOUNT_ID = prevAcc;
      if (prevTok === undefined) delete process.env.BF_CF_TEXT_API_TOKEN;
      else process.env.BF_CF_TEXT_API_TOKEN = prevTok;
    }
  });
});
