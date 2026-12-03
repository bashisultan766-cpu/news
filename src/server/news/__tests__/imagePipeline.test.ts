import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorialScene } from "@/lib/news/types";
import { BrandingError } from "@/server/brandingStudio/errors";

const mocks = vi.hoisted(() => ({
  generateBrandImage: vi.fn(),
  describeEditorialScene: vi.fn(),
  describeSceneFromContext: vi.fn(),
}));

vi.mock("@/server/brandingStudio/imageProvider", () => ({
  generateBrandImage: mocks.generateBrandImage,
}));
vi.mock("../sceneVision", () => ({
  describeEditorialScene: mocks.describeEditorialScene,
  describeSceneFromContext: mocks.describeSceneFromContext,
}));

import {
  generateEditorialVisual,
  generateEditorialVisuals,
  type EditorialVisualRequest,
} from "../imagePipeline";

const scene: EditorialScene = {
  scene:
    "A tight eye-level frame of two footballers in red and white kits contesting a loose ball on a rain-slick pitch, with a packed stand blurred behind them.",
  cameraFraming: "Tight eye-level telephoto frame",
  setting: "Floodlit football pitch in light rain",
  lighting: "Cool floodlights with wet highlights",
  subjects: "Two footballers in red and white kits",
  action: "Contesting a loose ball",
  wardrobe: "Red shirts, white shorts, dark boots",
  weather: "Light rain",
  crowd: "Packed stand, out of focus",
  palette: ["red", "white", "green", "slate grey"],
};

const reference = {
  bytes: new Uint8Array([1, 2, 3]),
  mime: "image/jpeg" as const,
  width: 1600,
  height: 900,
};

const baseRequest: EditorialVisualRequest = {
  role: "cover",
  index: 0,
  reference,
  storyId: "story_21c1cab1c74aaa",
  storyHeadline: "Late winner settles a tense cup tie",
  storySummary: "A late goal decided the match after both sides traded chances, according to the report.",
  alt: "Two players challenge for the ball",
  caption: "The decisive moment",
  context: "A rain-soaked cup tie.",
};

const imageOutput = {
  bytes: new Uint8Array([9, 9, 9]),
  mime: "image/jpeg",
  model: "gemini-2.5-flash-image",
  referenceApplied: "native" as const,
};

const bannedSceneTropes = /press[- ]?room|press conference|microphone|\bmics?\b|podium|media briefing|journalist/i;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generateBrandImage.mockResolvedValue(imageOutput);
  mocks.describeEditorialScene.mockResolvedValue({ scene, model: "gemini-text" });
  mocks.describeSceneFromContext.mockResolvedValue({ scene, model: "gemini-text" });
});

describe("editorial reference-edit pipeline", () => {
  it("sends the original photo as the direct reference with a composition lock", async () => {
    const result = await generateEditorialVisual(baseRequest);

    expect(result.mode).toBe("reference_edit");
    expect(result.referenceApplied).toBe("native");
    expect(result.prompt).toContain("COMPOSITION LOCK");
    expect(result.prompt).toContain("Do not add");
    expect(result.prompt).not.toMatch(bannedSceneTropes);

    const [input, deps] = mocks.generateBrandImage.mock.calls[0] as [
      { prompt: string; referenceImage: { base64: string; mimeType: string; role: string } },
      { allowFallback: boolean },
    ];
    expect(input.referenceImage).toEqual({
      base64: "AQID",
      mimeType: "image/jpeg",
      role: "style",
    });
    expect(deps.allowFallback).toBe(false);
    expect(mocks.describeEditorialScene).not.toHaveBeenCalled();
  });

  it("uses vision-guided reconstruction only after a likeness-policy rejection", async () => {
    mocks.generateBrandImage
      .mockRejectedValueOnce(
        new BrandingError("unsupported-reference", "The image editor rejected the reference.", 422),
      )
      .mockResolvedValueOnce({ ...imageOutput, referenceApplied: "none" });

    const result = await generateEditorialVisual(baseRequest);

    expect(result.mode).toBe("vision_fallback");
    expect(result.scene).toEqual(scene);
    expect(mocks.describeEditorialScene).toHaveBeenCalledTimes(1);
    expect(mocks.generateBrandImage).toHaveBeenCalledTimes(2);

    const secondInput = mocks.generateBrandImage.mock.calls[1]?.[0] as {
      prompt: string;
      referenceImage?: unknown;
    };
    expect(secondInput.referenceImage).toBeUndefined();
    expect(secondInput.prompt).toContain(scene.scene);
    expect(secondInput.prompt).toContain("Add nothing");
    expect(secondInput.prompt).not.toMatch(bannedSceneTropes);
  });

  it("transitions reference_edit Gemini-quota exhaustion to vision_fallback via the Cloudflare pool", async () => {
    mocks.generateBrandImage
      .mockRejectedValueOnce(
        new BrandingError("quota", "Gemini quota or rate limit reached.", 429),
      )
      .mockResolvedValueOnce({
        ...imageOutput,
        referenceApplied: "none",
        model: "cloudflare-flux",
        account: { index: 4, label: "Cloudflare 5", accountIndex: 5 },
      });

    const result = await generateEditorialVisual(baseRequest);

    expect(result.mode).toBe("vision_fallback");
    expect(result.fallbackReason).toBe("gemini_quota_exhausted");
    expect(result.cloudflareAccountIndex).toBe(5);
    expect(result.scene).toEqual(scene);
    expect(mocks.describeEditorialScene).toHaveBeenCalledTimes(1);
    expect(mocks.generateBrandImage).toHaveBeenCalledTimes(2);

    const [, firstDeps] = mocks.generateBrandImage.mock.calls[0] as [unknown, { allowFallback: boolean }];
    expect(firstDeps.allowFallback).toBe(false);

    const [secondInput, secondDeps] = mocks.generateBrandImage.mock.calls[1] as [
      { prompt: string; referenceImage?: unknown },
      { provider?: string },
    ];
    expect(secondInput.referenceImage).toBeUndefined();
    expect(secondInput.prompt).toContain(scene.scene);
    expect(secondInput.prompt).not.toMatch(bannedSceneTropes);
    expect(secondDeps.provider).toBe("cloudflare");
  });

  it("treats a raw HTTP 429 on reference_edit as Gemini quota exhaustion", async () => {
    mocks.generateBrandImage
      .mockRejectedValueOnce(new BrandingError("quota", "rate limited", 429))
      .mockResolvedValueOnce({ ...imageOutput, referenceApplied: "none" });

    const result = await generateEditorialVisual(baseRequest);
    expect(result.mode).toBe("vision_fallback");
    expect(result.fallbackReason).toBe("gemini_quota_exhausted");
  });

  it("builds a fact-bound scene brief when the article has no usable image", async () => {
    const result = await generateEditorialVisual({ ...baseRequest, reference: null });

    expect(result.mode).toBe("vision_fallback");
    expect(mocks.describeSceneFromContext).toHaveBeenCalledTimes(1);
    expect(mocks.describeEditorialScene).not.toHaveBeenCalled();
    expect(mocks.generateBrandImage).toHaveBeenCalledTimes(1);
    const input = mocks.generateBrandImage.mock.calls[0]?.[0] as { prompt: string; referenceImage?: unknown };
    expect(input.referenceImage).toBeUndefined();
    expect(input.prompt).toContain(scene.scene);
  });

  it("isolates one failed visual from the rest of the batch", async () => {
    // First visual renders; second visual's reference_edit hits Gemini quota
    // AND its vision_fallback render fails, so only the second is isolated.
    mocks.generateBrandImage
      .mockResolvedValueOnce(imageOutput)
      .mockRejectedValueOnce(new BrandingError("quota", "Gemini quota or rate limit reached.", 429))
      .mockRejectedValueOnce(new BrandingError("quota", "All Gemini keys and all configured Cloudflare accounts are exhausted", 429));

    const batch = await generateEditorialVisuals([
      baseRequest,
      { ...baseRequest, role: "inline", index: 1 },
    ]);

    expect(batch.outputs[0]).not.toBeNull();
    expect(batch.outputs[1]).toBeNull();
    expect(batch.failures).toHaveLength(1);
    expect(batch.failures[0]?.index).toBe(1);
  });
});

describe("optional facial-identity refinement wiring", () => {
  it("keeps output bytes untouched when no face-refinement provider is configured", async () => {
    const result = await generateEditorialVisual(baseRequest);
    expect(result.mode).toBe("reference_edit");
    expect(Array.from(result.bytes)).toEqual(Array.from(imageOutput.bytes));
    expect(result.notes).toEqual([]);
  });

  it("applies the injected refineFacialIdentity hook after rendering and appends its notes", async () => {
    const refined = new Uint8Array([4, 4, 4, 4]);
    const hook = vi.fn(async (
      generated: { bytes: Uint8Array; mime: string },
      _reference: { bytes: Uint8Array; mime: string } | null,
    ) => ({
      bytes: refined,
      mime: generated.mime,
      applied: true,
      facesDetected: true,
      provider: "test",
      notes: ["Facial identity re-locked."],
    }));

    const result = await generateEditorialVisual(baseRequest, { refineFacialIdentity: hook });

    expect(hook).toHaveBeenCalledTimes(1);
    const [generatedArg, referenceArg] = hook.mock.calls[0] as unknown as [
      { bytes: Uint8Array; mime: string },
      { bytes: Uint8Array; mime: string },
    ];
    expect(Array.from(generatedArg.bytes)).toEqual(Array.from(imageOutput.bytes));
    expect(Array.from(referenceArg.bytes)).toEqual(Array.from(reference.bytes));
    expect(referenceArg.mime).toBe(reference.mime);
    expect(Array.from(result.bytes)).toEqual(Array.from(refined));
    expect(result.notes).toContain("Facial identity re-locked.");
  });

  it("applies refinement on vision_fallback renders against the original reference", async () => {
    mocks.generateBrandImage
      .mockRejectedValueOnce(new BrandingError("quota", "Gemini quota or rate limit reached.", 429))
      .mockResolvedValueOnce({ ...imageOutput, referenceApplied: "none" });
    const hook = vi.fn(async (
      generated: { bytes: Uint8Array; mime: string },
      _reference: { bytes: Uint8Array; mime: string } | null,
    ) => ({
      bytes: generated.bytes,
      mime: generated.mime,
      applied: false,
      facesDetected: false,
      notes: [],
    }));

    const result = await generateEditorialVisual(baseRequest, { refineFacialIdentity: hook });

    expect(result.mode).toBe("vision_fallback");
    expect(hook).toHaveBeenCalledTimes(1);
    const referenceArg = (hook.mock.calls[0] as unknown as [unknown, { bytes: Uint8Array }])[1];
    expect(Array.from(referenceArg.bytes)).toEqual(Array.from(reference.bytes));
  });

  it("never lets a refinement failure break the pipeline", async () => {
    const hook = vi.fn(async () => { throw new Error("refinement exploded"); });
    const result = await generateEditorialVisual(baseRequest, { refineFacialIdentity: hook });
    expect(Array.from(result.bytes)).toEqual(Array.from(imageOutput.bytes));
  });
});
