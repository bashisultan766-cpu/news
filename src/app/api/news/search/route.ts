import { NextResponse } from "next/server";
import { searchNews } from "@/server/news/researchClient";
import { newsErrorMessage, newsErrorStatus } from "@/server/news/errors";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/news/search — verified Top 5 for a category/region/custom query. */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`news-search:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many news searches. Wait a moment." },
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
  const category = text(root.category, "global", 60) || "global";
  const region = text(root.region, "", 12);
  const language = text(root.language, "", 8);
  const query = text(root.query, "", 300);
  const limitRaw = Number(root.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(25, Math.floor(limitRaw))) : 5;

  try {
    const result = await searchNews({
      category,
      ...(region ? { region } : {}),
      ...(language ? { language } : {}),
      ...(query ? { query } : {}),
      limit,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: newsErrorMessage(error) },
      { status: newsErrorStatus(error) },
    );
  }
}
