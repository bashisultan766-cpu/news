/**
 * Capability-based image provider registry.
 *
 * Model identifiers come from configuration, never from guesswork. Capabilities
 * describe what the wired code can actually do: Gemini receives real reference
 * bytes inline; Cloudflare Flux is text-to-image only, so the locked logo is
 * applied by deterministic Sharp compositing after generation.
 */

import { env } from "@/server/env";
import { imageModel as geminiImageModel, textModel as geminiTextModel } from "./gemini";
import { cloudflareModel, listAccounts } from "./cloudflareAccounts";
import { geminiRotationStatus } from "./geminiRotation";
import { rotationStatus } from "./cloudflareRotation";

export type ImageOperation = "text-to-image" | "reference-conditioned-generation" | "image-editing" | "outpainting";
export type ImageFormat = "png" | "jpeg" | "webp";

export type ProviderCapability = {
  id: "gemini" | "cloudflare";
  model: string;
  role: "primary" | "fallback";
  operations: readonly ImageOperation[];
  supportsReferenceImages: boolean;
  maxReferences: number;
  formats: readonly ImageFormat[];
  /** Supported aspect ratios as documented by the wired implementation. */
  aspectRatios: readonly ("1:1" | "4:5" | "9:16" | "16:9")[];
  timeoutMs: number;
  cost: string;
  quota: string;
  failureClassification: string[];
  metadata: Record<string, string | number | boolean>;
};

const SHARED_RATIOS = ["1:1", "4:5", "9:16", "16:9"] as const;

export function providerRegistry(): ProviderCapability[] {
  const geminiTimeout = Number(env("IMAGE_TIMEOUT_MS") ?? 35_000);
  return [
    {
      id: "gemini",
      model: geminiImageModel(),
      role: "primary",
      operations: ["text-to-image", "reference-conditioned-generation"],
      supportsReferenceImages: true,
      maxReferences: 1,
      formats: ["png", "jpeg", "webp"],
      aspectRatios: SHARED_RATIOS,
      timeoutMs: Number.isFinite(geminiTimeout) && geminiTimeout > 0 ? geminiTimeout : 35_000,
      cost: "Not quoted locally — consult Google Gemini image pricing for the configured model.",
      quota: "Per-key quota and cooldown tracked locally; no cross-account rotation to evade limits.",
      failureClassification: ["auth", "quota", "timeout", "invalid-request", "unsupported-reference", "network", "invalid-response"],
      metadata: {
        textModel: geminiTextModel(),
        configuredKeys: geminiRotationStatusSync(),
        referenceTransmission: "inlineData base64 with validated bytes",
      },
    },
    {
      id: "cloudflare",
      model: cloudflareModel(),
      role: "fallback",
      operations: ["text-to-image"],
      supportsReferenceImages: false,
      maxReferences: 0,
      formats: ["png", "jpeg", "webp"],
      aspectRatios: SHARED_RATIOS,
      timeoutMs: Number.isFinite(geminiTimeout) && geminiTimeout > 0 ? geminiTimeout : 35_000,
      cost: "Workers AI Neurons — consult the account plan; 402 is treated as exhausted, never retried.",
      quota: "Daily Neuron allocation; per-account exhaustion recorded in label-only rotation state.",
      failureClassification: ["auth", "quota", "billing-unavailable", "timeout", "network", "invalid-response"],
      metadata: {
        configuredAccounts: listAccounts().length,
        steps: Number(env("CLOUDFLARE_IMAGE_STEPS") ?? 20),
        lockedLogoStrategy: "deterministic sharp composite after base generation",
        bulkFormData: /flux-2/i.test(cloudflareModel()),
      },
    },
  ];
}

/** Synchronous key count is available without awaiting rotation state. */
function geminiRotationStatusSync(): number {
  return countKeys();
}

function countKeys(): number {
  let count = 0;
  for (let index = 1; index <= 15; index += 1) {
    const name = index === 1 ? "GEMINI_API_KEY" : `GEMINI_API_KEY_${index}`;
    if (env(name)) count += 1;
  }
  return count;
}

/** Full async health view for the status route; contains labels only. */
export async function providerHealth(): Promise<{
  capabilities: ProviderCapability[];
  gemini: Awaited<ReturnType<typeof geminiRotationStatus>>;
  cloudflare: Awaited<ReturnType<typeof rotationStatus>>;
}> {
  return {
    capabilities: providerRegistry(),
    gemini: await geminiRotationStatus(),
    cloudflare: await rotationStatus(),
  };
}
