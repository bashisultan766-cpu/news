import { NextResponse } from "next/server";
import { requireMutationAuth } from "@/server/auth";
import { createPaperclipTask, paperclipEnabled, paperclipStatus } from "@/server/integrations/paperclip";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public-in-spirit status, but still gated because it describes deployment. */
export async function GET(request: Request) {
  if (!paperclipEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  return NextResponse.json({ paperclip: await paperclipStatus() });
}

/** Queue one low-risk task in Paperclip. Local generation never depends on it. */
export async function POST(request: Request) {
  if (!paperclipEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-paperclip-task:${clientKey(request)}`, 10, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many Paperclip tasks. Wait a moment." }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const title = text(root.title, "", 160);
  const brief = text(root.brief, "", 4000);
  if (!title || !brief) {
    return NextResponse.json({ error: "A task title and brief are required." }, { status: 400 });
  }
  const result = await createPaperclipTask({
    title,
    brief,
    ...(typeof root.brandId === "string" ? { brandId: text(root.brandId, "", 100) } : {}),
    ...(typeof root.chatId === "string" ? { chatId: text(root.chatId, "", 100) } : {}),
  });
  return NextResponse.json(result, { status: result.ok ? 201 : 502 });
}
