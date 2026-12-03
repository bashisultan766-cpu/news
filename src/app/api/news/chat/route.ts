import { NextResponse } from "next/server";
import type {
  NewsChatAction,
  NewsChatMessage,
  NewsChatSession,
} from "@/lib/news/types";
import { categoryById } from "@/lib/news/types";
import { classifyNewsIntent } from "@/server/news/chat";
import { newsErrorMessage, newsErrorStatus } from "@/server/news/errors";
import { searchNews } from "@/server/news/researchClient";
import {
  appendNewsMessage,
  createAndSaveNewsChat,
  getNewsChat,
  listNewsChats,
  mutateNewsChat,
  newNewsMessageId,
  newNewsRunId,
  safeNewsChatId,
  truncateNewsChatFrom,
} from "@/server/news/store";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function userMessage(content: string): NewsChatMessage {
  return {
    id: newNewsMessageId(),
    role: "user",
    content: content.slice(0, 2000),
    at: new Date().toISOString(),
    kind: "text",
  };
}

const TITLE_STOPWORDS = new Set([
  "give", "show", "find", "get", "fetch", "pull", "send", "latest", "today", "todays",
  "news", "stories", "story", "headlines", "please", "about", "from", "with", "that",
  "this", "have", "make", "need", "want", "only", "some", "more", "into", "your", "our",
  "just", "more", "very", "after", "before", "over", "under", "what", "which", "where",
]);

/** Client-facing session title derived from the actual topic, not a fallback label. */
function smartNewsTitle(label: string, count: number, query: string | undefined, message: string): string {
  const source = (query || message).replace(/\b\d{1,2}\b/g, " ").toLowerCase();
  const words = source
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !TITLE_STOPWORDS.has(word))
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const topic = words.join(" ");
  const cleanLabel = label.replace(/\s*·\s*verified news\s*/i, "");
  if (!topic || topic.toLowerCase() === cleanLabel.toLowerCase()) {
    return `${cleanLabel} · Top ${count}`;
  }
  return `${cleanLabel} · ${topic}`;
}

function assistantMessage(
  content: string,
  extra: Partial<Pick<NewsChatMessage, "kind" | "stories" | "runId" | "revampTarget">> = {},
): NewsChatMessage {
  return {
    id: newNewsMessageId(),
    role: "assistant",
    content,
    at: new Date().toISOString(),
    ...extra,
  };
}

/** GET /api/news/chat — newest session (or one by id) plus summaries. */
export async function GET(request: Request) {
  const guard = rateLimit(`news-chat-load:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many chat requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const chats = await listNewsChats();
  const requested = new URL(request.url).searchParams.get("chatId") ?? "";
  let chat: NewsChatSession | null = null;
  if (safeNewsChatId(requested)) {
    chat = await getNewsChat(requested);
  }
  if (!chat && chats[0]) {
    chat = await getNewsChat(chats[0].id);
  }
  return NextResponse.json({ chat, chats });
}

/** POST /api/news/chat — natural-language research or "revamp #4". */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-chat:${clientKey(request)}`, 30, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many news chat requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const root = isRecord(body) ? body : {};
  const message = text(root.message, "", 2000);
  if (!message) {
    return NextResponse.json({ error: "Type a news request first." }, { status: 400 });
  }

  const requestedId = text(root.chatId, "", 80);
  let chat = safeNewsChatId(requestedId) ? await getNewsChat(requestedId) : null;

  if (!chat) {
    chat = await createAndSaveNewsChat(
      text(root.category, "global", 60) || "global",
      text(root.region, "wt-wt", 20) || "wt-wt",
    );
  }
  if (!chat) {
    return NextResponse.json(
      { error: "The news session could not be saved. Check the data directory permissions." },
      { status: 503 },
    );
  }

  const editMessageId = text(root.editMessageId, "", 80);
  if (editMessageId) {
    const truncated = await truncateNewsChatFrom(chat.id, editMessageId);
    if (truncated) chat = truncated;
  }

  const forcedCategory = text(root.category, "", 60);
  const fallbackCategory = forcedCategory || chat.category;

  const withUserMessage = await appendNewsMessage(chat.id, userMessage(message));
  const activeChat = withUserMessage ?? chat;

  const intent = await classifyNewsIntent({
    message,
    category: fallbackCategory,
    region: activeChat.region,
    ...(text(root.language, "", 8) ? { language: text(root.language, "", 8) } : {}),
    messages: activeChat.messages,
    stories: activeChat.latestStories.length
      ? activeChat.latestStories
      : activeChat.runs[0]?.stories ?? [],
    revamps: activeChat.revamps,
  });

  if (intent.kind === "chat" || intent.kind === "qa") {
    const answer = assistantMessage(intent.reply, { kind: "text" });
    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      messages: [...current.messages, answer].slice(-120),
    }));
    return NextResponse.json({
      chat: saved ?? activeChat,
      action: { type: "text" } satisfies NewsChatAction,
      engine: { online: true },
    });
  }

  if (intent.kind === "revamp") {
    const stories = activeChat.latestStories.length
      ? activeChat.latestStories
      : activeChat.runs[0]?.stories ?? [];
    const story = stories.find((entry) => entry.rank === intent.rank);

    if (!story) {
      const answer = assistantMessage(
        `I don't have a verified story #${intent.rank} in this session yet. Pull a category first, then say "revamp #${intent.rank}".`,
        { kind: "text" },
      );
      const saved = await mutateNewsChat(activeChat.id, (current) => ({
        ...current,
        messages: [...current.messages, answer].slice(-120),
      }));
      return NextResponse.json({ chat: saved ?? activeChat, action: { type: "text" } satisfies NewsChatAction });
    }

    const answer = assistantMessage(
      `Opening “${story.headline}” in the media studio. I'll pull the full article, rewrite it and rebuild its visual set.`,
      {
        kind: "revamp",
        revampTarget: { storyId: story.id, rank: story.rank, headline: story.headline },
      },
    );
    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      category: story.category || current.category,
      region: story.region || current.region,
      messages: [...current.messages, answer].slice(-120),
    }));
    return NextResponse.json({
      chat: saved ?? activeChat,
      action: {
        type: "revamp",
        target: { storyId: story.id, rank: story.rank, headline: story.headline },
      } satisfies NewsChatAction,
    });
  }

  const explicitRegion = text(root.region, "", 20) || intent.region;
  const explicitLanguage = text(root.language, "", 8) || intent.language;
  const isCustom = intent.category === "custom";
  const category = categoryById(intent.category);
  const requested = intent.limit;

  try {
    const result = await searchNews({
      category: isCustom ? "global" : intent.category,
      region: explicitRegion,
      language: explicitLanguage,
      ...(intent.query ? { query: intent.query } : {}),
      limit: requested,
    });
    const runId = newNewsRunId();
    const createdAt = new Date().toISOString();
    const run = {
      id: runId,
      category: isCustom ? "custom" : result.category,
      categoryLabel: isCustom ? "Custom research" : result.categoryLabel,
      region: result.region,
      regionLabel: result.regionLabel,
      language: result.language,
      query: result.query,
      stories: result.stories,
      note: result.note ?? null,
      createdAt,
      elapsedMs: result.elapsedMs,
      stats: result.stats,
    };

    const displayLabel = isCustom ? "Custom research" : result.categoryLabel;
    const content = result.stories.length
      ? `Here are ${result.stories.length}${result.stories.length < requested ? ` of the ${requested} requested` : ""} ${displayLabel} ${
          result.stories.length === 1 ? "story" : "stories"
        }${isCustom ? ` on “${intent.query ?? message.slice(0, 80)}”` : ""}. Cross-verified stories carry at least two independent reputable outlets; single-source fills are badged with their outlet and age. Open any source to read the original, or tell me which one to revamp.${
          result.note ? ` ${result.note}` : ""
        }`
      : `I couldn't verify any independent stories for ${displayLabel} right now. ${
          result.note ?? "Try a broader topic or a custom query."
        }`;

    const answer = assistantMessage(content, {
      kind: "research",
      runId,
      stories: result.stories,
    });

    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      title:
        current.messages.length <= 1
          ? smartNewsTitle(category?.shortLabel ?? displayLabel, requested, intent.query, message)
          : current.title,
      category: isCustom ? "custom" : intent.category,
      region: result.region,
      runs: [run, ...current.runs.filter((item) => item.id !== runId)].slice(0, 24),
      latestStories: result.stories,
      messages: [...current.messages, answer].slice(-120),
    }));

    return NextResponse.json({
      chat: saved ?? activeChat,
      action: { type: "research", runId, stories: result.stories } satisfies NewsChatAction,
      engine: { online: true },
    });
  } catch (error) {
    const messageText = newsErrorMessage(error);
    const failed = assistantMessage(
      `${messageText}${intent.query ? ` Nothing was fabricated for “${intent.query.slice(0, 120)}”.` : ""}`,
      { kind: "error" },
    );
    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      messages: [...current.messages, failed].slice(-120),
    }));
    return NextResponse.json(
      { error: messageText, chat: saved ?? activeChat },
      { status: newsErrorStatus(error) },
    );
  }
}
