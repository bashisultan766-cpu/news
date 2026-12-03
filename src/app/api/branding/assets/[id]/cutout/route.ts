import { NextResponse } from "next/server";
import { linkCutout, saveAsset } from "@/server/brandingStudio/assetStorage";
import { validAssetId } from "@/server/brandingStudio/request";
import { brandingError } from "@/server/brandingStudio/http";
import { validateBase64Image, ImageValidationError } from "@/server/imageValidation";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BASE64 = 20_000_000;

/** Stores a browser-generated transparent PNG derived from an existing asset. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-cutout:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many cutout requests. Wait a moment." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!validAssetId(id)) return NextResponse.json({ error: "Invalid asset id." }, { status: 400 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const base64 = text(root.png, "", MAX_BASE64);
  if (!base64) return NextResponse.json({ error: "No PNG data was provided." }, { status: 400 });

  try {
    // The browser supplies a transparent PNG. Verify the signature, MIME and
    // dimensions rather than trusting four magic bytes.
    const image = validateBase64Image(base64, "image/png", {
      maxBytes: 12_000_000,
      maxWidth: 6000,
      maxHeight: 6000,
      allowAnimated: false,
    });

    const asset = await saveAsset(image.bytes, "image/png", "other", {
      cutoutFor: id,
      label: "Transparent cutout",
      ...(image.width !== undefined ? { width: image.width } : {}),
      ...(image.height !== undefined ? { height: image.height } : {}),
    });
    await linkCutout(id, asset.id);
    return NextResponse.json({ asset });
  } catch (error) {
    if (error instanceof ImageValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return brandingError(error);
  }
}
