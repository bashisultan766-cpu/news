import { NextResponse } from "next/server";
import { saveAsset } from "@/server/brandingStudio/assetStorage";
import { brandingError } from "@/server/brandingStudio/http";
import { harnessOrchestrator, type SaveAssetFn } from "@/server/brandingStudio/harness/orchestrator";
import {
  getChat,
  replaceBrandAsset,
  safeChatId,
} from "@/server/brandingStudio/studioChat/store";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = ["logo", "collateral"] as const;
type RetryKind = (typeof KINDS)[number];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * POST /api/branding/chats/[id]/retry — re-render ONE card in place.
 *
 * No chat turn, no assistant message, no SSE stream. A generous limiter lets a
 * user retry several cards concurrently without hitting the 8/min turn limit.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-card-retry:${clientKey(request)}`, 30, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many retries. Wait a moment before retrying again." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  const { id } = await context.params;
  if (!safeChatId(id)) return NextResponse.json({ error: "Invalid chat id." }, { status: 400 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const brandId = text(root.brandId, "", 100);
  const assetId = text(root.assetId, "", 100);
  const requestedKind = text(root.kind, "", 20);
  if (!ID_PATTERN.test(brandId) || !ID_PATTERN.test(assetId) || !KINDS.includes(requestedKind as RetryKind)) {
    return NextResponse.json({ error: "Invalid retry request." }, { status: 400 });
  }
  const kind = requestedKind as RetryKind;

  try {
    const chat = await getChat(id);
    if (!chat) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
    const brand = chat.brands.find((entry) => entry.id === brandId);
    if (!brand) return NextResponse.json({ error: "That brand is not in this chat." }, { status: 400 });

    const save: SaveAssetFn = (bytes, mime, assetKind, meta) => saveAsset(bytes, mime, assetKind, meta);
    const deps = { save };
    let item;
    if (kind === "logo") {
      const logo = brand.logos.find((entry) => entry.id === assetId);
      if (!logo) return NextResponse.json({ error: "That logo is not in this brand." }, { status: 400 });
      item = await harnessOrchestrator.regenerateLogo(brand, logo, deps);
    } else {
      const collateral = brand.collateral.find((entry) => entry.id === assetId);
      if (!collateral) return NextResponse.json({ error: "That piece is not in this brand." }, { status: 400 });
      item = await harnessOrchestrator.regenerateCollateral(brand, collateral, deps);
    }

    const saved = await replaceBrandAsset(id, brandId, kind, assetId, item);
    if (!saved) return NextResponse.json({ error: "Chat not found." }, { status: 404 });
    return NextResponse.json({ ok: true, kind, brandId, item });
  } catch (error) {
    return brandingError(error);
  }
}
