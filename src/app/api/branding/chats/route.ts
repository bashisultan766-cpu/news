import { NextResponse } from "next/server";
import {
  chatStorageStatus,
  createAndSaveChat,
  listChats,
} from "@/server/brandingStudio/studioChat/store";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/branding/chats — summaries only, newest first. */
export async function GET(request: Request) {
  const guard = rateLimit(`branding-chats-list:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many chat requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const chats = await listChats();
  return NextResponse.json({ chats, storage: chatStorageStatus() });
}

/** POST /api/branding/chats — create one empty chat (optionally titled). */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-chats-create:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many new chats. Wait a moment." },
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
  const title = text(root.title, "", 80) || "Untitled brand chat";
  try {
    const chat = await createAndSaveChat(title);
    return NextResponse.json(chat, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "The chat could not be saved. Check the data directory permissions." },
      { status: 503 },
    );
  }
}
