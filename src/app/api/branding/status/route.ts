import { NextResponse } from "next/server";
import { listAssets, storageStatus } from "@/server/brandingStudio/assetStorage";
import { configured, textModel } from "@/server/brandingStudio/gemini";
import {
  activeImageModel,
  imageProvider,
  imageProviderConfigured,
  sharpAvailable,
} from "@/server/brandingStudio/imageProvider";
import { cloudflarePool } from "@/server/brandingStudio/cloudflarePool";
import { geminiRotationStatus } from "@/server/brandingStudio/geminiRotation";
import { authStatus } from "@/server/auth";
import { providerRegistry } from "@/server/brandingStudio/providerRegistry";
import { capabilityMatrix } from "@/server/intelligence/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public readiness only: booleans, provider/model names and asset counts. */
export async function GET(request: Request) {
  // Prime the index so the count is accurate on a fresh process.
  await listAssets(20);
  return NextResponse.json({
    configured: configured(),
    auth: authStatus(request),
    textProvider: "gemini",
    textModel: textModel(),
    textConfigured: configured(),
    geminiKeys: await geminiRotationStatus(),
    imageProvider: imageProvider(),
    imageModel: activeImageModel(),
    imageConfigured: imageProviderConfigured(),
    imageAccounts: await cloudflarePool.status(),
    /** Capability registry: model ids, reference support, limits and quotas. */
    imageCapabilities: providerRegistry(),
    /** Text model capability catalogue: configured models, roles, honest gaps. */
    modelCapabilities: capabilityMatrix(),
    referenceMode: sharpAvailable() ? "native+composite" : "native",
    sharp: sharpAvailable(),
    assetStorage: storageStatus(),
  });
}
