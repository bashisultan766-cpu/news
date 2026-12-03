import { describe, expect, it } from "vitest";
import type { NewsChatContext } from "../chat";
import { classifyNewsIntent, parseNewsIntent } from "../chat";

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

describe("news conversational brain", () => {
  it("answers greetings as chat without a search", async () => {
    const intent = await classifyNewsIntent(
      { ...base, message: "Assalam o Alaikum, kaise ho?" },
      { client: fakeClient({ mode: "conversational_chat", reply: "Wa alaikum salam! Main theek hoon." }) },
    );
    expect(intent.kind).toBe("chat");
    if (intent.kind === "chat") expect(intent.reply).toContain("Wa alaikum salam");
  });

  it("sends only the last six messages so follow-ups inherit the active topic", async () => {
    let prompt = "";
    const client = {
      json: async (args: { prompt: string }) => {
        prompt = args.prompt;
        return { value: { mode: "news_research", topic: "White Americans / US Demographics", limit: 5 }, model: "fake", attempts: 1 };
      },
    } as never;
    const messages = Array.from({ length: 9 }, (_, index) => ({
      id: `msg_${String.fromCharCode(65 + index)}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Historical message ${String.fromCharCode(65 + index)}`,
      at: "2026-11-28T06:00:00Z",
      kind: "text" as const,
    }));

    const intent = await classifyNewsIntent(
      { ...base, message: "send me according to my demands with verified or non-verified tags", messages },
      { client },
    );

    expect(intent).toMatchObject({ kind: "search", limit: 5 });
    expect(prompt).toContain("User: Historical message G");
    expect(prompt).toContain("Historical message I");
    expect(prompt).not.toContain("Historical message A");
    expect(prompt).toContain("SMART MEMORY");
  });

  it("answers follow-up questions from on-screen stories", async () => {
    const intent = await classifyNewsIntent(
      { ...base, message: "are these news fresh?", stories: [{
        id: "story_1234567890abcd",
        rank: 2,
        headline: "Cabinet approves new energy policy",
        summary: "The policy was announced yesterday.",
        category: "global",
        region: "wt-wt",
        sourceName: "Reuters",
        sourceUrl: "https://www.reuters.com/world/energy-policy",
        publishedAt: "2026-11-27T08:00:00Z",
        publishedLabel: "2h ago",
        verification: { verified: true, sourceCount: 2, badge: "Verified: Reuters + BBC News", confidence: 0.9, sources: [] },
      }] },
      { client: fakeClient({ mode: "contextual_qa", reply: "#2 is 2h old and cross-verified by Reuters and BBC." }) },
    );
    expect(intent.kind).toBe("qa");
    if (intent.kind === "qa") expect(intent.reply).toContain("2h old");
  });

  it("extracts an exact count and true topic from natural phrasing", async () => {
    const intent = await classifyNewsIntent(
      { ...base, message: "give me 12 latest sports news" },
      { client: fakeClient({ mode: "news_research", category: "us-sports", topic: "US sports", limit: 12 }) },
    );
    expect(intent).toMatchObject({ kind: "search", category: "us-sports", limit: 12 });
  });

  it("inherits topic and count from history for tag-only follow-ups", async () => {
    const intent = await classifyNewsIntent(
      {
        ...base,
        message: "send me according to my demands with verified or non-verified tags",
        category: "custom",
        messages: [
          {
            id: "msg_previous",
            role: "user",
            content: "5 White Americans / US Demographics news",
            at: "2026-11-28T06:00:00Z",
            kind: "text",
          },
        ],
      },
      { client: fakeClient({ mode: "news_research", topic: "with or", category: "custom", limit: 5 }) },
    );
    expect(intent).toMatchObject({ kind: "search", category: "white-americans", limit: 5 });
    if (intent.kind === "search") expect(intent.query).toBeUndefined();
  });

  it("resolves ordinal revamp requests", async () => {
    const intent = await classifyNewsIntent(
      { ...base, message: "I like the second one, rewrite and make images for it" },
      { client: fakeClient({ mode: "revamp_story", rank: 2 }) },
    );
    expect(intent).toEqual({ kind: "revamp", rank: 2 });
  });

  it("falls back honestly to a deterministic count parser", async () => {
    const intent = await classifyNewsIntent(
      { ...base, message: "15 latest Arab stories" },
      { client: { json: async () => { throw new Error("offline"); } } as never },
    );
    expect(intent).toMatchObject({ kind: "search", category: "arab", limit: 15 });
  });

  it("deterministic parser understands written counts", () => {
    const intent = parseNewsIntent("show me twenty global stories", { category: "global", region: "wt-wt" });
    expect(intent).toMatchObject({ kind: "search", limit: 20, category: "global" });
  });

  it("deterministic parser resolves ordinal revamp requests and QA without search", () => {
    expect(parseNewsIntent("revamp the second one", { category: "global", region: "wt-wt" }))
      .toMatchObject({ kind: "revamp", rank: 2 });
    expect(parseNewsIntent("are these news fresh?", { category: "global", region: "wt-wt" }))
      .toMatchObject({ kind: "qa" });
  });
});
