import { NextResponse } from "next/server";
import { listAssets, listKits } from "@/server/brandingStudio/assetStorage";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { intIn } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Asset gallery + saved kits, metadata only. */
export async function GET(request: Request) {
  const guard = rateLimit(`branding-gallery:${clientKey(request)}`, 30, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many gallery requests." }, { status: 429 });
  }
  const url = new URL(request.url);
  const limit = intIn(url.searchParams.get("limit"), 1, 50, 20);
  return NextResponse.json({ assets: await listAssets(limit), kits: await listKits(10) });
}
