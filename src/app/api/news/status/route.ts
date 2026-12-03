import { NextResponse } from "next/server";
import { configured as geminiConfigured } from "@/server/brandingStudio/gemini";
import { cloudflarePool } from "@/server/brandingStudio/cloudflarePool";
import { researchEngineStatus } from "@/server/news/researchClient";
import { newsChatStorageStatus } from "@/server/news/store";
import { newsAssetStorageStatus } from "@/server/news/assetStore";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/news/status — engine, provider and storage health for the UI. */
export async function GET(request: Request) {
  const guard = rateLimit(`news-status:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many status requests." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const [engine, pool] = await Promise.all([
    researchEngineStatus(),
    cloudflarePool.status().catch(() => null),
  ]);

  return NextResponse.json({
    engine,
    gemini: { configured: geminiConfigured() },
    images: pool
      ? {
          configured: pool.configured,
          healthy: pool.healthy,
          exhausted: pool.exhausted,
          activeLabel: pool.activeLabel,
        }
      : { configured: 0, healthy: 0, exhausted: 0, activeLabel: null },
    storage: {
      ...newsChatStorageStatus(),
      assets: newsAssetStorageStatus().count,
    },
  });
}
