import { NextResponse } from "next/server";
import { getAsset } from "@/server/brandingStudio/assetStorage";
import { validAssetId } from "@/server/brandingStudio/request";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONTENT_TYPE: Record<string, string> = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/webp": "image/webp",
};

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = rateLimit(`branding-asset:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many asset requests." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!validAssetId(id)) return NextResponse.json({ error: "Invalid asset id." }, { status: 400 });

  const asset = await getAsset(id);
  if (!asset) return NextResponse.json({ error: "Asset not found." }, { status: 404 });

  return new Response(new Uint8Array(asset.bytes), {
    headers: {
      "content-type": CONTENT_TYPE[asset.mime] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=3600",
      "content-length": String(asset.bytes.length),
    },
  });
}
