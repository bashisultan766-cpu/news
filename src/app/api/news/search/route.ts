import { NextResponse } from "next/server";
import { evaluateInmateCriteria } from "@/server/news/criteriaEvaluator";
import { searchNews } from "@/server/news/researchClient";
import { newsErrorMessage, newsErrorStatus } from "@/server/news/errors";
import { normalizeNewspaperId } from "@/server/news/normalize";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/news/search — live Top-N stories for newspaper + category/custom query. */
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
  const newspaper = normalizeNewspaperId(root.newspaper);
  const category = text(root.category, "inmate-news", 60) || "inmate-news";
  const region = text(root.region, "", 12);
  const language = text(root.language, "", 8);
  const query = text(root.query, "", 300);
  const limitRaw = Number(root.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(25, Math.floor(limitRaw))) : 10;

  try {
    const result = await searchNews(
      {
        newspaper,
        category,
        ...(region ? { region } : {}),
        ...(language ? { language } : {}),
        ...(query ? { query } : {}),
        limit,
      },
      request.signal,
    );
    const evaluatedStories = await evaluateInmateCriteria(result.stories, {
      newspaper,
      category: result.category,
      signal: request.signal,
    });
    return NextResponse.json({
      ...result,
      stories: evaluatedStories,
    });
  } catch (error) {
    return NextResponse.json(
      { error: newsErrorMessage(error) },
      { status: newsErrorStatus(error) },
    );
  }
}
