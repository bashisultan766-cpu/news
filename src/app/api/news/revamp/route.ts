import { getNewsChat, reloadNewsChat } from "@/server/news/store";
import { normalizeNewspaperId, normalizeStory } from "@/server/news/normalize";
import { findChatStory } from "@/server/news/storyLookup";
import { revampNewsStory } from "@/server/news/revamp";
import { newsErrorMessage } from "@/server/news/errors";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

const REVAMP_BUDGET_MS = 150_000;
const HEARTBEAT_MS = 3_000;

/**
 * POST /api/news/revamp — Server-Sent Events (text-only Columnist Revamp).
 *
 * stage  : scrape | rewrite
 * article: completed text revamp preview
 * done   : persisted RevampArticle
 * error  : key-free failure
 */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-revamp:${clientKey(request)}`, 10, 60_000);
  if (!guard.allowed) {
    return Response.json(
      { error: "Too many revamps at once. Wait a moment." },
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
  const chatId = text(root.chatId, "", 80);
  if (!chatId) {
    console.warn("news.revamp.rejected", { reason: "missing-field", missing: "chatId" });
    return Response.json({ error: "A news session id is required." }, { status: 400 });
  }

  let chat = await getNewsChat(chatId);
  if (!chat) {
    chat = await reloadNewsChat(chatId);
    if (!chat) {
      console.warn("news.revamp.rejected", { reason: "session-not-found", missing: "session", chatId });
      return Response.json({ error: "That news session no longer exists." }, { status: 404 });
    }
  }

  const storyId = text(root.storyId, "", 80);
  const rawRank = Number(root.rank ?? root.storyIndex);
  const rank = Number.isFinite(rawRank) ? Math.floor(rawRank) : 1;
  const submittedStory = isRecord(root.story) ? normalizeStory(root.story) : null;
  const newspaper = root.newspaper ? normalizeNewspaperId(root.newspaper) : chat.newspaper;

  let story = findChatStory(chat, { storyId: storyId || undefined, rank });
  if (!story) {
    const persisted = await reloadNewsChat(chatId);
    if (persisted) {
      chat = persisted;
      story = findChatStory(chat, { storyId: storyId || undefined, rank });
    }
  }

  if (!story && submittedStory) {
    if (!storyId || submittedStory.id === storyId) {
      story = submittedStory;
    }
  }

  if (!story) {
    return Response.json(
      { error: "That story is no longer in this session. Fetch the category again and retry." },
      { status: 400 },
    );
  }

  const encoder = new TextEncoder();
  const abort = new AbortController();
  const startedAt = Date.now();
  let closed = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  const timer = setTimeout(() => abort.abort(), REVAMP_BUDGET_MS);
  const onRequestAbort = () => abort.abort();
  request.signal.addEventListener("abort", onRequestAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      heartbeat = setInterval(() => {
        send("progress", { type: "progress", elapsedMs: Date.now() - startedAt });
      }, HEARTBEAT_MS);

      try {
        const article = await revampNewsStory({
          chat,
          story,
          newspaper,
          signal: abort.signal,
          onStage: (stage) => send("stage", stage),
          onPreview: (preview) => send("article", preview),
        });
        console.info("news.revamp.completed", {
          story: story.id,
          newspaper: article.newspaper,
          columnist: article.columnistName,
          language: article.language,
        });
        send("done", { article });
      } catch (error) {
        const details =
          error && typeof error === "object" ? (error as { kind?: unknown; status?: unknown }) : {};
        const kind = typeof details.kind === "string" ? details.kind : "error";
        const status = Number(details.status);
        console.warn("news.revamp.failed", {
          story: story.id,
          kind,
          ...(Number.isFinite(status) ? { status } : {}),
        });
        send("error", { message: newsErrorMessage(error) });
      } finally {
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        clearTimeout(timer);
        request.signal.removeEventListener("abort", onRequestAbort);
        try {
          controller.close();
        } catch {
          // closed by browser
        }
      }
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      clearTimeout(timer);
      request.signal.removeEventListener("abort", onRequestAbort);
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
