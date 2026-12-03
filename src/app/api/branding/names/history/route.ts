import { NextResponse } from "next/server";
import { listHistory } from "@/server/nameChecker/store";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Last 20 saved name checks, newest first. */
export async function GET(request: Request) {
  const guard = rateLimit(`branding-names-history:${clientKey(request)}`, 30, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many history requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const entries = await listHistory(20);
  return NextResponse.json({ entries, count: entries.length });
}
