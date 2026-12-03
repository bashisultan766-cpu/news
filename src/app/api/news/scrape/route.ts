import { NextResponse } from "next/server";
import { scrapeNews } from "@/server/news/researchClient";
import { newsErrorMessage, newsErrorStatus } from "@/server/news/errors";
import { safeUrl } from "@/server/news/normalize";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/news/scrape — full article + cover/inline image context. */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-scrape:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many article requests. Wait a moment." },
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
  const url = safeUrl(root.url);
  if (!url) {
    return NextResponse.json(
      { error: "Provide a public http(s) article URL." },
      { status: 400 },
    );
  }

  try {
    const article = await scrapeNews(url, undefined, text(root.title_hint, "", 300) || undefined);
    return NextResponse.json(article);
  } catch (error) {
    return NextResponse.json(
      { error: newsErrorMessage(error) },
      { status: newsErrorStatus(error) },
    );
  }
}
