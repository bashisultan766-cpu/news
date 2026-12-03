import { NextResponse } from "next/server";
import { getNewsAsset } from "@/server/news/assetStore";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPE: Record<string, string> = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/webp": "image/webp",
};

/** GET /api/news/assets/[id] — generated revamp visuals. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = rateLimit(`news-asset:${clientKey(request)}`, 120, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many asset requests." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const { id } = await context.params;
  if (!/^asset_[A-Za-z0-9_-]{1,80}$/.test(id)) {
    return NextResponse.json({ error: "Invalid asset id." }, { status: 400 });
  }

  const asset = await getNewsAsset(id);
  if (!asset) return NextResponse.json({ error: "Asset not found." }, { status: 404 });

  return new Response(new Uint8Array(asset.bytes), {
    headers: {
      "content-type": CONTENT_TYPE[asset.mime] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      "content-disposition": `inline; filename="${id}"`,
      "cache-control": "public, max-age=3600",
      "content-length": String(asset.bytes.length),
    },
  });
}
