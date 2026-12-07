import { NextResponse } from "next/server";
import { geminiRotationStatus } from "@/server/brandingStudio/geminiRotation";
import { env } from "@/server/env";
import { researchEngineStatus } from "@/server/news/researchClient";
import { newsChatStorageStatus } from "@/server/news/store";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/news/status — research engine, text model & storage health for the UI. */
export async function GET(request: Request) {
  const guard = rateLimit(`news-status:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many status requests." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const [engine, geminiRotation] = await Promise.all([
    researchEngineStatus(),
    geminiRotationStatus(),
  ]);

  const cfModel = env("CLOUDFLARE_TEXT_MODEL");
  const cfConfigured = Boolean(
    cfModel &&
      (env("BF_CF_TEXT_API_TOKEN") ?? env("CLOUDFLARE_API_TOKEN")) &&
      (env("BF_CF_TEXT_ACCOUNT_ID") ?? env("CLOUDFLARE_ACCOUNT_ID")),
  );

  return NextResponse.json({
    engine,
    gemini: {
      configured: geminiRotation.total > 0,
      available: geminiRotation.available,
      total: geminiRotation.total,
    },
    cloudflareText: {
      configured: cfConfigured,
      ...(cfModel ? { model: cfModel } : {}),
    },
    storage: newsChatStorageStatus(),
  });
}
