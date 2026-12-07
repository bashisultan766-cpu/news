import { NextResponse } from "next/server";
import type {
  NewsChatAction,
  NewsChatMessage,
  NewsChatSession,
} from "@/lib/news/types";
import { categoryById, newspaperById } from "@/lib/news/types";
import { planNewsResearch, type NewsResearchPlan } from "@/server/news/chat";
import { evaluateInmateCriteria } from "@/server/news/criteriaEvaluator";
import { newsErrorMessage, newsErrorStatus } from "@/server/news/errors";
import { normalizeNewspaperId } from "@/server/news/normalize";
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

function truncate(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function sessionTitle(
  plan: Extract<NewsResearchPlan, { kind: "search" }>,
  stories: readonly { headline: string }[],
  displayLabel: string,
): string {
  const paper = newspaperById(plan.newspaper)?.shortLabel ?? "Global";
  const label = displayLabel.replace(/\s*·\s*verified news\s*/i, "").trim() || "News research";
  const topic = (plan.topic || plan.query || "").replace(/\s+/g, " ").trim();
  const head =
    topic && topic.toLowerCase() !== label.toLowerCase()
      ? `${paper} · ${truncate(topic, 34)}`
      : `${paper} · ${label}`;
  if (stories.length === 0) return truncate(`${head} · Top ${plan.count}`, 90);
  return truncate(`${head} · ${truncate(stories[0]!.headline, 40)}`, 90);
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

/** POST /api/news/chat — natural-language research, newspaper/category browse, or revamp. */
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

  const newspaperOverride = root.newspaper ? normalizeNewspaperId(root.newspaper) : undefined;
  const categoryOverride = text(root.categoryOverride, "", 60);

  if (!chat) {
    const initialPaper = newspaperOverride ?? "global";
    const paperMeta = newspaperById(initialPaper);
    chat = await createAndSaveNewsChat(
      categoryOverride || "inmate-news",
      text(root.region, paperMeta?.region ?? "us-en", 20) || "us-en",
      initialPaper,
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

  const activeChat = (await appendNewsMessage(chat.id, userMessage(message))) ?? chat;
  const activeNewspaper = newspaperOverride ?? activeChat.newspaper ?? "global";

  const withUserStories = activeChat.latestStories.length
    ? activeChat.latestStories
    : activeChat.runs[0]?.stories ?? [];

  const plan = await planNewsResearch({
    message,
    newspaper: activeNewspaper,
    category: activeChat.category || "inmate-news",
    region: activeChat.region,
    ...(text(root.language, "", 8) ? { language: text(root.language, "", 8) } : {}),
    messages: activeChat.messages,
    stories: withUserStories,
    revamps: activeChat.revamps,
    ...(categoryOverride ? { categoryOverride } : {}),
    ...(activeChat.topic ? { topic: activeChat.topic } : {}),
    ...(activeChat.subQueries?.length ? { subQueries: activeChat.subQueries } : {}),
    ...(activeChat.seenStoryUrls?.length ? { seenStoryUrls: activeChat.seenStoryUrls } : {}),
  });

  if (plan.kind === "chat" || plan.kind === "qa") {
    const answer = assistantMessage(plan.reply, { kind: "text" });
    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      newspaper: activeNewspaper,
      messages: [...current.messages, answer].slice(-120),
    }));
    return NextResponse.json({
      chat: saved ?? activeChat,
      action: { type: "text" } satisfies NewsChatAction,
      engine: { online: true },
    });
  }

  if (plan.kind === "revamp") {
    const stories = withUserStories;
    const story = stories.find((entry) => entry.rank === plan.rank);

    if (!story) {
      const answer = assistantMessage(
        `I don't have story #${plan.rank} in this session yet. Select a newspaper & category first, then say "revamp #${plan.rank}".`,
        { kind: "text" },
      );
      const saved = await mutateNewsChat(activeChat.id, (current) => ({
        ...current,
        messages: [...current.messages, answer].slice(-120),
      }));
      return NextResponse.json({ chat: saved ?? activeChat, action: { type: "text" } satisfies NewsChatAction });
    }

    const answer = assistantMessage(
      `Opening “${story.headline}” in the Columnist Revamp Desk.`,
      {
        kind: "revamp",
        revampTarget: { storyId: story.id, rank: story.rank, headline: story.headline },
      },
    );
    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      newspaper: activeNewspaper,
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

  const explicitRegion = text(root.region, "", 20) || plan.region;
  const explicitLanguage = text(root.language, "", 8) || plan.language;
  const isCustom = plan.category === "custom";
  const category = categoryById(plan.category);
  const requested = plan.count;
  const excludeUrls = plan.seenStoryUrls;

  try {
    const result = await searchNews({
      newspaper: plan.newspaper,
      category: isCustom ? "custom" : plan.category,
      region: explicitRegion,
      language: explicitLanguage,
      ...(plan.query ? { query: plan.query } : {}),
      limit: requested,
      mode: plan.mode,
      ...(plan.subQueries.length ? { subQueries: plan.subQueries } : {}),
      ...(excludeUrls.length ? { excludeUrls } : {}),
      timeframe: plan.timeframe,
    });

    const excluded = new Set(excludeUrls);
    const dedupedStories = result.stories
      .filter((story) => !excluded.has(story.sourceUrl))
      .filter((story, index, all) => all.findIndex((other) => other.sourceUrl === story.sourceUrl) === index)
      .map((story, index) => ({ ...story, newspaper: plan.newspaper, rank: index + 1 }));

    const freshStories = await evaluateInmateCriteria(dedupedStories, {
      newspaper: plan.newspaper,
      category: isCustom ? "custom" : result.category,
      signal: request.signal,
    });

    const runId = newNewsRunId();
    const createdAt = new Date().toISOString();
    const run = {
      id: runId,
      newspaper: plan.newspaper,
      category: isCustom ? "custom" : result.category,
      categoryLabel: isCustom ? "Custom research" : result.categoryLabel,
      region: result.region,
      regionLabel: result.regionLabel,
      language: result.language,
      query: result.query,
      stories: freshStories,
      note: result.note ?? null,
      createdAt,
      elapsedMs: result.elapsedMs,
      stats: result.stats,
    };

    const paperLabel = newspaperById(plan.newspaper)?.label ?? "Global Newspaper";
    const displayLabel = isCustom ? "Custom research" : result.categoryLabel;
    const greenCount = freshStories.filter((story) => story.criteria?.allPassed).length;
    const editorialCount = freshStories.length - greenCount;
    const breakdown = freshStories.length
      ? ` (${greenCount} Green Verified 8/8 · ${editorialCount} Editorial)`
      : "";
    const content = freshStories.length
      ? `${paperLabel} · ${displayLabel}: ${freshStories.length} ${freshStories.length === 1 ? "story" : "stories"} loaded${breakdown}. Click any headline to open the original article, or click Revamp.`
      : `No live stories matched ${paperLabel} · ${displayLabel} right now. ${result.note ?? "Try another category or query."}`;

    const answer = assistantMessage(content, {
      kind: "research",
      runId,
      stories: freshStories,
    });

    const newSeenUrls = [
      ...excluded,
      ...freshStories.flatMap((story) => [story.sourceUrl, ...story.verification.sources.map((source) => source.url)]),
    ]
      .filter((value, index, all) => value && all.indexOf(value) === index)
      .slice(0, 500);

    const saved = await mutateNewsChat(activeChat.id, (current) => ({
      ...current,
      title: sessionTitle(plan, freshStories, category?.shortLabel ?? displayLabel),
      newspaper: plan.newspaper,
      category: isCustom ? "custom" : plan.category,
      region: result.region,
      topic: plan.topic || current.topic || "",
      subQueries: plan.subQueries,
      seenStoryUrls: newSeenUrls,
      runs: [run, ...current.runs.filter((item) => item.id !== runId)].slice(0, 24),
      latestStories: freshStories,
      messages: [...current.messages, answer].slice(-120),
    }));

    return NextResponse.json({
      chat: saved ?? activeChat,
      action: { type: "research", runId, stories: freshStories } satisfies NewsChatAction,
      engine: { online: true },
    });
  } catch (error) {
    const messageText = newsErrorMessage(error);
    const failed = assistantMessage(
      `${messageText}${plan.query ? ` Nothing was fabricated for “${plan.query.slice(0, 120)}”.` : ""}`,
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
