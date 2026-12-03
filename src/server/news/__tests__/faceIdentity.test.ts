import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectProminentFaces,
  editorialPromptBuilders,
  faceRefinementConfigured,
  faceSwapProviderId,
  refineFacialIdentity,
  type EditorialVisualRequest,
  type FaceRefinementProvider,
} from "../imagePipeline";

const generated = { bytes: new Uint8Array([9, 9, 9]), mime: "image/png" };
const reference = { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" as const, width: 800, height: 600 };

const FACE_ENV_KEYS = [
  "FACE_SWAP_PROVIDER",
  "FAL_KEY",
  "REPLICATE_API_TOKEN",
  "FACE_SWAP_MODEL",
  "FACE_SWAP_MODEL_ID",
  "FACE_SWAP_TIMEOUT_MS",
  "FAL_BASE_URL",
  "REPLICATE_BASE_URL",
] as const;

let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of FACE_ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of FACE_ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.restoreAllMocks();
});

describe("STRICT FACIAL & IDENTITY LOCK in reference_edit", () => {
  const request: EditorialVisualRequest = {
    role: "cover",
    index: 0,
    reference,
    storyId: "story_test",
    storyHeadline: "Leader speaks at summit",
    storySummary: "A verified summit speech.",
  };

  it("explicitly locks every facial attribute of every person in the reference", () => {
    const prompt = editorialPromptBuilders().referenceEdit(request);
    expect(prompt).toContain("FACIAL & IDENTITY LOCK");
    const lower = prompt.toLowerCase();
    for (const attribute of [
      "facial geometry",
      "bone structure",
      "eyes",
      "nose",
      "mouth",
      "skin tone",
      "age",
      "ethnicity",
      "facial hair",
      "hairstyle",
      "glasses",
      "expression",
    ]) {
      expect(lower).toContain(attribute);
    }
    expect(prompt).toContain("unmistakably the exact same individual");
    // no generic or swapped faces for leaders, athletes, or public figures
    expect(lower).toContain("no generic or swapped faces");
    expect(lower).toContain("swapped");
    expect(lower).toContain("public figures");
  });

  it("keeps rights-safe watermark/broadcaster-bug/agency-logo/trademark stripping without touching identity", () => {
    const prompt = editorialPromptBuilders().referenceEdit(request);
    expect(prompt).toContain("RIGHTS-SAFE RE-RENDER");
    const lower = prompt.toLowerCase();
    expect(lower).toContain("watermark");
    expect(lower).toContain("broadcaster bug");
    expect(lower).toContain("agency");
    expect(lower).toContain("trademark");
    expect(lower).toContain("never touches human faces");
  });

  it("carries the identity lock into vision_fallback renders while stripping only third-party marks", () => {
    const scene = {
      scene:
        "A tight eye-level frame of a prominent person in a dark suit speaking at a podium, striped backdrop, soft stage light.",
      cameraFraming: "Medium close-up",
      setting: "Conference stage",
      lighting: "Soft key light",
      subjects: "One prominent person, apparent age ~60, silver hair, square glasses",
      action: "Speaking",
      wardrobe: "Dark suit",
      weather: "Not visible.",
      crowd: "Blurred audience",
      palette: ["grey", "navy"],
    };
    const prompt = editorialPromptBuilders().visionFallback(scene, { ...request, index: 1, role: "inline" });
    expect(prompt).toContain("FACIAL & IDENTITY LOCK");
    expect(prompt).toContain("STRIP THIRD-PARTY MARKS ONLY");
    expect(prompt).toContain("NEVER substitute a generic, averaged, lookalike or swapped face");
    expect(prompt).toContain(scene.subjects);
    // still no overlaid text / lettering in output
    expect(prompt.toLowerCase()).toContain("no overlaid text");
  });
});

describe("face-refinement provider selection", () => {
  it("is disabled by default and when explicitly turned off", () => {
    expect(faceSwapProviderId()).toBeNull();
    expect(faceRefinementConfigured()).toBe(false);
    process.env.FACE_SWAP_PROVIDER = "none";
    expect(faceSwapProviderId()).toBeNull();
  });

  it("infers fal from FAL_KEY and replicate from REPLICATE_API_TOKEN", () => {
    process.env.FAL_KEY = "fal-secret";
    expect(faceSwapProviderId()).toBe("fal");
    expect(faceRefinementConfigured()).toBe(true);
    delete process.env.FAL_KEY;
    process.env.REPLICATE_API_TOKEN = "rep-secret";
    expect(faceSwapProviderId()).toBe("replicate");
    expect(faceRefinementConfigured()).toBe(true);
  });

  it("requires the matching credential for an explicit provider", () => {
    process.env.FACE_SWAP_PROVIDER = "fal";
    expect(faceSwapProviderId()).toBe("fal");
    expect(faceRefinementConfigured()).toBe(false); // no FAL_KEY
    process.env.FAL_KEY = "fal-secret";
    expect(faceRefinementConfigured()).toBe(true);
  });

  it("skips gracefully on an unknown provider id", () => {
    process.env.FACE_SWAP_PROVIDER = "mystery-swapper";
    process.env.FAL_KEY = "fal-secret";
    expect(faceSwapProviderId()).toBeNull();
    expect(faceRefinementConfigured()).toBe(false);
  });
});

describe("refineFacialIdentity(generatedImage, referenceImage)", () => {
  it("returns the generated image unchanged when no face-refinement key is configured", async () => {
    const result = await refineFacialIdentity(generated, reference, { detectProminentFaces: async () => true });
    expect(result.applied).toBe(false);
    expect(result.bytes).toBe(generated.bytes);
    expect(result.mime).toBe(generated.mime);
    expect(result.skippedReason).toBe("no_face_refinement_provider_configured");
  });

  it("returns the generated image unchanged without a reference image", async () => {
    process.env.FACE_SWAP_PROVIDER = "fal";
    process.env.FAL_KEY = "fal-secret";
    const result = await refineFacialIdentity(generated, null, { detectProminentFaces: async () => true });
    expect(result.applied).toBe(false);
    expect(result.skippedReason).toBe("no_reference_image");
    expect(result.bytes).toBe(generated.bytes);
  });

  it("skips gracefully when FACE_SWAP_PROVIDER=none even with keys present", async () => {
    process.env.FACE_SWAP_PROVIDER = "none";
    process.env.FAL_KEY = "fal-secret";
    const result = await refineFacialIdentity(generated, reference, { detectProminentFaces: async () => true });
    expect(result.applied).toBe(false);
    expect(result.skippedReason).toBe("no_face_refinement_provider_configured");
  });

  it("returns unchanged when the reference has no prominent human faces", async () => {
    process.env.FACE_SWAP_PROVIDER = "fal";
    process.env.FAL_KEY = "fal-secret";
    const detect = vi.fn(async () => false);
    const result = await refineFacialIdentity(generated, reference, { detectProminentFaces: detect });
    expect(result.applied).toBe(false);
    expect(result.facesDetected).toBe(false);
    expect(result.skippedReason).toBe("no_prominent_faces_in_reference");
    expect(detect).toHaveBeenCalledTimes(1);
    expect(result.bytes).toBe(generated.bytes);
  });

  it("treats face-detection failure as no faces (never breaks the pipeline)", async () => {
    process.env.FACE_SWAP_PROVIDER = "replicate";
    process.env.REPLICATE_API_TOKEN = "rep-secret";
    const result = await refineFacialIdentity(generated, reference, {
      detectProminentFaces: async () => { throw new Error("vision down"); },
    });
    expect(result.applied).toBe(false);
    expect(result.facesDetected).toBe(false);
  });

  it("applies a modular custom provider when prominent faces are detected", async () => {
    const refinedBytes = new Uint8Array([7, 7, 7, 7]);
    const provider: FaceRefinementProvider = {
      id: "test-swapper",
      refine: vi.fn(async () => ({ bytes: refinedBytes, mime: "image/png" })),
    };
    const result = await refineFacialIdentity(generated, reference, {
      provider,
      detectProminentFaces: async () => true,
    });
    expect(result.applied).toBe(true);
    expect(result.facesDetected).toBe(true);
    expect(result.provider).toBe("test-swapper");
    expect(result.bytes).toBe(refinedBytes);
    expect(provider.refine).toHaveBeenCalledTimes(1);
    const call = (provider.refine as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(call.generatedImage).toEqual(generated);
    expect(call.referenceImage).toEqual(reference);
  });

  it("keeps the original render when the provider returns null or throws", async () => {
    const nullProvider: FaceRefinementProvider = { id: "n", refine: async () => null };
    const throwingProvider: FaceRefinementProvider = { id: "t", refine: async () => { throw new Error("boom"); } };
    for (const provider of [nullProvider, throwingProvider]) {
      const result = await refineFacialIdentity(generated, reference, { provider, detectProminentFaces: async () => true });
      expect(result.applied).toBe(false);
      expect(result.bytes).toBe(generated.bytes);
      expect(result.skippedReason).toBe("provider_refinement_failed");
      expect(result.notes.length).toBeGreaterThan(0);
    }
  });

  it("rejects a refined image with an unusable mime type", async () => {
    const provider: FaceRefinementProvider = { id: "weird", refine: async () => ({ bytes: new Uint8Array([1]), mime: "image/svg+xml" }) };
    const result = await refineFacialIdentity(generated, reference, { provider, detectProminentFaces: async () => true });
    expect(result.applied).toBe(false);
    expect(result.bytes).toBe(generated.bytes);
  });
});

describe("built-in fal provider", () => {
  it("transfers identity via fal with the configured model and key, then downloads the result", async () => {
    process.env.FACE_SWAP_PROVIDER = "fal";
    process.env.FAL_KEY = "fal-secret";
    process.env.FACE_SWAP_MODEL = "fal-ai/flux-pulid";

    const pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).startsWith("https://fal.run/")) {
        return new Response(JSON.stringify({ image: { url: "https://cdn.fal.test/result.png" } }), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(Buffer.from(pngB64, "base64"), { headers: { "content-type": "image/png" } });
    });

    const result = await refineFacialIdentity(generated, reference, {
      fetch: fetchMock as unknown as typeof fetch,
      detectProminentFaces: async () => true,
    });

    expect(result.applied).toBe(true);
    expect(result.provider).toBe("fal");
    expect(result.model).toBe("fal-ai/flux-pulid");
    const providerCall = calls.find((call) => call.url.startsWith("https://fal.run/"));
    expect(providerCall?.url).toBe("https://fal.run/fal-ai/flux-pulid");
    expect((providerCall?.init?.headers as Record<string, string>).Authorization).toBe("Key fal-secret");
    const body = JSON.parse(String(providerCall?.init?.body));
    expect(body.target_image_url).toContain("data:image/png;base64,");
    expect(body.source_image_url).toContain("data:image/jpeg;base64,");
    expect(body.reference_image_url).toContain("data:image/jpeg;base64,");
    // download of provider result
    expect(calls.some((call) => call.url === "https://cdn.fal.test/result.png")).toBe(true);
    // result bytes are real image bytes
    expect(result.bytes.length).toBeGreaterThan(16);
    expect(result.mime).toBe("image/png");
  });

  it("keeps the original render when the fal call fails", async () => {
    process.env.FACE_SWAP_PROVIDER = "fal";
    process.env.FAL_KEY = "fal-secret";
    const fetchMock = vi.fn(async () => new Response("nope", { status: 500 }));
    const result = await refineFacialIdentity(generated, reference, {
      fetch: fetchMock as unknown as typeof fetch,
      detectProminentFaces: async () => true,
    });
    expect(result.applied).toBe(false);
    expect(result.bytes).toBe(generated.bytes);
  });
});

describe("built-in replicate provider", () => {
  it("transfers identity via a Replicate official-model prediction with Prefer: wait", async () => {
    process.env.FACE_SWAP_PROVIDER = "replicate";
    process.env.REPLICATE_API_TOKEN = "rep-secret";

    const pngB64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
    const dataUrl = `data:image/png;base64,${pngB64}`;
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/predictions")) {
        return new Response(JSON.stringify({ status: "succeeded", output: [dataUrl] }), {
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(Buffer.from(pngB64, "base64"), { headers: { "content-type": "image/png" } });
    });

    const result = await refineFacialIdentity(generated, reference, {
      fetch: fetchMock as unknown as typeof fetch,
      detectProminentFaces: async () => true,
    });

    expect(result.applied).toBe(true);
    expect(result.provider).toBe("replicate");
    const providerCall = calls.find((call) => call.url.includes("/predictions"));
    expect(providerCall?.url).toMatch(/^https:\/\/api\.replicate\.com\/v1\/models\/.+\/predictions$/);
    const headers = providerCall?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer rep-secret");
    expect(headers.Prefer).toBe("wait");
  });

  it("keeps the original render when the prediction is not succeeded", async () => {
    process.env.FACE_SWAP_PROVIDER = "replicate";
    process.env.REPLICATE_API_TOKEN = "rep-secret";
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ status: "failed", output: null }), { headers: { "content-type": "application/json" } }),
    );
    const result = await refineFacialIdentity(generated, reference, {
      fetch: fetchMock as unknown as typeof fetch,
      detectProminentFaces: async () => true,
    });
    expect(result.applied).toBe(false);
    expect(result.bytes).toBe(generated.bytes);
  });
});

describe("detectProminentFaces", () => {
  it("returns false when vision analysis cannot run", async () => {
    // No Gemini key in this test environment → detection fails closed.
    const keys = Object.keys(process.env).filter((k) => k.startsWith("GEMINI_API_KEY"));
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const key of keys) delete process.env[key];
    delete process.env.GEMINI_API_KEY;
    try {
      expect(await detectProminentFaces(reference)).toBe(false);
    } finally {
      for (const [key, value] of Object.entries(saved)) process.env[key] = value;
    }
  });
});
