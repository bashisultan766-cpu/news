import { NextResponse } from "next/server";
import {
  deleteChat,
  getChat,
  safeChatId,
  updateChat,
} from "@/server/brandingStudio/studioChat/store";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const guard = rateLimit(`branding-chat-read:${clientKey(request)}`, 120, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many chat requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const { id } = await context.params;
  if (!safeChatId(id)) return NextResponse.json({ error: "Invalid chat id." }, { status: 400 });
  const chat = await getChat(id);
  if (!chat) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
  return NextResponse.json(chat);
}

/** PATCH — rename, update training instructions or switch the active brand. */
export async function PATCH(request: Request, context: Context) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-chat-patch:${clientKey(request)}`, 40, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many chat updates. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const { id } = await context.params;
  if (!safeChatId(id)) return NextResponse.json({ error: "Invalid chat id." }, { status: 400 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const patch: {
    title?: string;
    customInstructions?: string;
    activeBrandId?: string;
  } = {};
  if (typeof root.title === "string") patch.title = root.title;
  if (typeof root.customInstructions === "string") patch.customInstructions = root.customInstructions;
  if (typeof root.activeBrandId === "string") {
    const brandId = text(root.activeBrandId, "", 100);
    if (!brandId) return NextResponse.json({ error: "Invalid brand id." }, { status: 400 });
    patch.activeBrandId = brandId;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  try {
    const existing = await getChat(id);
    if (!existing) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
    // Validate the relationship BEFORE persisting: a rejected brand must not
    // leave a partially applied patch behind.
    if (patch.activeBrandId && !existing.brands.some((brand) => brand.id === patch.activeBrandId)) {
      return NextResponse.json({ error: "That brand is not in this chat." }, { status: 400 });
    }
    const chat = await updateChat(id, patch);
    if (!chat) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
    return NextResponse.json(chat);
  } catch {
    return NextResponse.json(
      { error: "The chat could not be saved. Check the data directory permissions." },
      { status: 503 },
    );
  }
}

export async function DELETE(request: Request, context: Context) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-chat-delete:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many chat deletions. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const { id } = await context.params;
  if (!safeChatId(id)) return NextResponse.json({ error: "Invalid chat id." }, { status: 400 });
  try {
    const removed = await deleteChat(id);
    if (!removed) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json(
      { error: "The chat could not be deleted. Check the data directory permissions." },
      { status: 503 },
    );
  }
}
