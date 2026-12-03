import { NextResponse } from "next/server";
import { deleteNewsChat, renameNewsChat, safeNewsChatId } from "@/server/news/store";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** PATCH — rename a research session from the newsroom rail. */
export async function PATCH(request: Request, context: Context) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-chat-patch:${clientKey(request)}`, 40, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many updates. Wait a moment." }, { status: 429 });
  }
  const { id } = await context.params;
  if (!safeNewsChatId(id)) return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  if (typeof root.title !== "string" || !root.title.trim()) {
    return NextResponse.json({ error: "A session title is required." }, { status: 400 });
  }
  try {
    const chat = await renameNewsChat(id, root.title);
    if (!chat) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    return NextResponse.json(chat);
  } catch {
    return NextResponse.json({ error: "The session could not be saved." }, { status: 503 });
  }
}

/** DELETE — remove a research session from the newsroom rail. */
export async function DELETE(request: Request, context: Context) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-chat-delete:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many deletions. Wait a moment." }, { status: 429 });
  }
  const { id } = await context.params;
  if (!safeNewsChatId(id)) return NextResponse.json({ error: "Invalid session id." }, { status: 400 });
  try {
    const removed = await deleteNewsChat(id);
    if (!removed) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "The session could not be deleted." }, { status: 503 });
  }
}
