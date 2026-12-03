import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activeImageModel,
  generateBrandImage,
  imageProvider,
  imageProviderConfigured,
} from "../imageProvider";
import { resetRotationState } from "../cloudflareRotation";
import { resetGeminiRotationState } from "../geminiRotation";

const genaiMocks = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: genaiMocks.generateContent };
    constructor(_options: unknown) {}
  },
}));

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

const ENV_KEYS = [
  "IMAGE_PROVIDER", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_IMAGE_MODEL", "CLOUDFLARE_IMAGE_STEPS", "CLOUDFLARE_ROTATION_STATE_FILE",
  "CLOUDFLARE_2_ACCOUNT_ID", "CLOUDFLARE_2_API_TOKEN", "CLOUDFLARE_2_IMAGE_MODEL",
  "GEMINI_API_KEY", "GEMINI_API_KEY_1", "GEMINI_IMAGE_MODEL", "GEMINI_ROTATION_STATE_FILE",
  ...Array.from({ length: 14 }, (_, index) => `GEMINI_API_KEY_${index + 2}`),
];
let savedEnv: Record<string, string | undefined> = {};
let stateDir = "";

beforeEach(async () => {
  stateDir = await mkdtemp(path.join(tmpdir(), "unified-image-"));
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.CLOUDFLARE_ROTATION_STATE_FILE = path.join(stateDir, "rotation.json");
  process.env.GEMINI_ROTATION_STATE_FILE = path.join(stateDir, "gemini-rotation.json");
  await resetRotationState();
  await resetGeminiRotationState();
});

afterEach(async () => {
  await resetRotationState();
  await resetGeminiRotationState();
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.restoreAllMocks();
  await rm(stateDir, { recursive: true, force: true });
});

function configureCloudflare(): void {
  process.env.CLOUDFLARE_ACCOUNT_ID = ACCOUNT;
  process.env.CLOUDFLARE_API_TOKEN = "token";
}

function jsonImageResponse(): Response {
  return new Response(JSON.stringify({ success: true, result: { image: PNG_BASE64 } }), {
    headers: { "content-type": "application/json" },
  });
}

function geminiImageResponse() {
  return {
    candidates: [
      { content: { parts: [{ inlineData: { mimeType: "image/png", data: PNG_BASE64 } }] } },
    ],
  };
}

describe("unified image provider routing", () => {
  it("defaults to Gemini even when Cloudflare is configured", () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    expect(imageProvider()).toBe("gemini");
    expect(activeImageModel()).toBe("gemini-2.5-flash-image");
    expect(imageProviderConfigured()).toBe(true);
  });

  it("keeps Gemini primary even when the env asks for Cloudflare", () => {
    configureCloudflare();
    process.env.IMAGE_PROVIDER = "cloudflare";
    expect(imageProvider()).toBe("gemini");
    expect(activeImageModel()).toBe("gemini-2.5-flash-image");
  });

  it("reports unconfigured when neither pool has credentials", () => {
    process.env.IMAGE_PROVIDER = "cloudflare";
    expect(imageProviderConfigured()).toBe(false);
  });
});

describe("generateBrandImage", () => {
  it("renders through Gemini without touching Cloudflare", async () => {
    process.env.GEMINI_API_KEY = "gemini-key";
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async (_args: { config: Record<string, unknown> }) => geminiImageResponse());

    const result = await generateBrandImage(
      { prompt: "a logo", aspectRatio: "1:1" },
      { provider: "gemini", fetch: fetchImpl, generate },
    );

    expect(result.mime).toBe("image/png");
    expect(generate).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    const call = generate.mock.calls[0]?.[0] as { config: Record<string, unknown> };
    expect(call.config.responseModalities).toEqual(["IMAGE"]);
  });

  it("sends the original image as inlineData for multimodal reference editing", async () => {
    process.env.GEMINI_API_KEY = "gemini-key";
    const generate = vi.fn(async (_args: { contents: unknown }) => geminiImageResponse());

    await generateBrandImage(
      {
        prompt: "re-compose the scene",
        referenceImage: { base64: PNG_BASE64, mimeType: "image/png" },
      },
      { provider: "gemini", generate },
    );

    const call = generate.mock.calls[0]?.[0] as { contents: unknown };
    expect(call.contents).toEqual([
      { text: "re-compose the scene" },
      { inlineData: { mimeType: "image/png", data: PNG_BASE64 } },
    ]);
  });

  it("falls back to the Cloudflare pool when every Gemini key is exhausted", async () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async () => { throw new Error("429 quota exceeded"); });

    const result = await generateBrandImage(
      { prompt: "a logo" },
      { fetch: fetchImpl, generate },
    );

    expect(result.mime).toBe("image/png");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("starts the fallback with a fresh deadline after the Gemini budget is spent", async () => {
    configureCloudflare();
    process.env.CLOUDFLARE_API_TOKEN = "super-secret-cloudflare-token";
    process.env.GEMINI_API_KEY = "gemini-key";
    const warnings: unknown[][] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args);
    });

    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      // The old shared deadline left this signal aborted, so every Cloudflare
      // account failed instantly and was wrongly cooled down.
      expect(init?.signal?.aborted).toBe(false);
      return jsonImageResponse();
    });
    // Simulate a quota walk that outlives the 10ms Gemini budget.
    const generate = vi.fn(async (args: { config: { abortSignal?: AbortSignal } }) => {
      await new Promise<void>((resolve) => {
        const fallback = setTimeout(resolve, 200);
        args.config.abortSignal?.addEventListener(
          "abort",
          () => {
            clearTimeout(fallback);
            resolve();
          },
          { once: true },
        );
      });
      throw new Error("429 quota exceeded");
    });

    const result = await generateBrandImage(
      { prompt: "a logo" },
      { fetch: fetchImpl, generate, timeoutMs: 10, fallbackTimeoutMs: 1_000 },
    );

    expect(result.mime).toBe("image/png");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warnings);
    expect(logged).toContain("\"from\":\"gemini\"");
    expect(logged).toContain("\"to\":\"cloudflare\"");
    expect(logged).not.toContain("super-secret-cloudflare-token");
    expect(logged).not.toContain(ACCOUNT);
  });

  it("falls back when Gemini reports a 503/unavailable outage", async () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async () => { throw new Error("503 Service Unavailable"); });

    const result = await generateBrandImage({ prompt: "a logo" }, { fetch: fetchImpl, generate });

    expect(result.mime).toBe("image/png");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("checks the per-account model before applying FLUX.2 multipart formatting", async () => {
    configureCloudflare();
    process.env.CLOUDFLARE_2_ACCOUNT_ID = "11111111111111111111111111111111";
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    process.env.CLOUDFLARE_2_IMAGE_MODEL = "@cf/stabilityai/stable-diffusion-xl-base-1.0";
    process.env.GEMINI_API_KEY = "gemini-key";

    const bodies: unknown[] = [];
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(url);
      bodies.push(init?.body);
      if (url.includes(ACCOUNT)) {
        return new Response(
          JSON.stringify({ success: false, errors: [{ code: 4006 }] }),
          { status: 429, headers: { "content-type": "application/json" } },
        );
      }
      return jsonImageResponse();
    });
    const generate = vi.fn(async () => { throw new Error("429 quota exceeded"); });

    const result = await generateBrandImage(
      {
        prompt: "a logo",
        referenceImage: { base64: PNG_BASE64, mimeType: "image/png" },
      },
      { fetch: fetchImpl, generate },
    );

    expect(result.mime).toBe("image/png");
    expect(urls[1]).toContain("stable-diffusion-xl-base-1.0");
    expect(bodies[0]).toBeInstanceOf(FormData); // global flux-2 model
    expect(typeof bodies[1]).toBe("string"); // overridden model stays JSON
    expect(JSON.parse(String(bodies[1]))).not.toHaveProperty("input_image_0");
  });

  it("routes directly to Cloudflare under an explicit test override", async () => {
    configureCloudflare();
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async (_args: { config: Record<string, unknown> }) => geminiImageResponse());

    await generateBrandImage(
      { prompt: "a mockup" },
      { provider: "cloudflare", fetch: fetchImpl, generate },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
  });

  it("attaches a role-labelled locked logo to Gemini as an inline image part", async () => {
    process.env.GEMINI_API_KEY = "gemini-key";
    const generate = vi.fn(async (_args: { contents: unknown }) => geminiImageResponse());

    await generateBrandImage(
      {
        prompt: "apply the exact mark to the cup",
        referenceImage: { base64: PNG_BASE64, mimeType: "image/png", role: "logo" },
      },
      { provider: "gemini", generate },
    );

    const call = generate.mock.calls[0]?.[0] as { contents: unknown };
    expect(call.contents).toEqual([
      { text: "apply the exact mark to the cup" },
      { inlineData: { mimeType: "image/png", data: PNG_BASE64 } },
    ]);
  });

  it("marks an image-safety block as an unsupported reference", async () => {
    process.env.GEMINI_API_KEY = "gemini-key";
    const generate = vi.fn(async () => ({ candidates: [{ finishReason: "IMAGE_SAFETY" }] }));

    await expect(
      generateBrandImage(
        {
          prompt: "preserve the reference composition",
          referenceImage: { base64: PNG_BASE64, mimeType: "image/png", role: "style" },
        },
        { provider: "gemini", generate },
      ),
    ).rejects.toMatchObject({ kind: "unsupported-reference" });
  });

  it("honours allowFallback:false so a reference edit never becomes a text-only render", async () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async () => { throw new Error("429 quota exceeded"); });

    await expect(
      generateBrandImage(
        {
          prompt: "preserve the reference composition",
          referenceImage: { base64: PNG_BASE64, mimeType: "image/png", role: "style" },
        },
        { fetch: fetchImpl, generate, allowFallback: false },
      ),
    ).rejects.toBeInstanceOf(Error);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not paste a style reference onto the Cloudflare text-to-image fallback", async () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    const fetchImpl = vi.fn(async () => jsonImageResponse());
    const generate = vi.fn(async () => { throw new Error("429 quota exceeded"); });

    const result = await generateBrandImage(
      {
        prompt: "preserve the reference composition",
        referenceImage: { base64: PNG_BASE64, mimeType: "image/png", role: "style" },
      },
      { fetch: fetchImpl, generate },
    );

    expect(result.mime).toBe("image/png");
    expect(result.referenceApplied).toBe("none");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("safely strips the binary reference on the Cloudflare text-to-image fallback", async () => {
    configureCloudflare();
    process.env.GEMINI_API_KEY = "gemini-key";
    let form: FormData | null = null;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      form = init?.body as FormData;
      return jsonImageResponse();
    });
    const generate = vi.fn(async () => { throw new Error("429 quota exceeded"); });

    const result = await generateBrandImage(
      {
        prompt: "re-compose the scene using the exact logo described in the prompt",
        referenceImage: { base64: PNG_BASE64, mimeType: "image/png", role: "logo" },
      },
      { fetch: fetchImpl, generate },
    );

    expect(result.mime).toBe("image/png");
    expect(form).toBeInstanceOf(FormData);
    expect(form!.get("prompt")).toBe("re-compose the scene using the exact logo described in the prompt");
    expect(form!.get("steps")).toBe("20");
    expect(form!.has("input_image_0")).toBe(false);
    expect(JSON.stringify([...form!.entries()])).not.toContain(PNG_BASE64);
  });

  it("throws the single terminal quota error only after ALL 15 Gemini keys AND all 15 Cloudflare accounts are exhausted", async () => {
    const CF_IDS = Array.from({ length: 15 }, (_, index) => index.toString(16).padStart(2, "0").repeat(16));
    process.env.GEMINI_API_KEY = "gemini-key";
    for (let index = 2; index <= 15; index += 1) process.env[`GEMINI_API_KEY_${index}`] = `gemini-key-${index}`;
    for (let index = 1; index <= 15; index += 1) {
      process.env[`CLOUDFLARE_ACCOUNT_ID_${index}`] = CF_IDS[index - 1];
      process.env[`CLOUDFLARE_API_TOKEN_${index}`] = `cf-token-${index}`;
    }

    genaiMocks.generateContent.mockReset();
    genaiMocks.generateContent.mockRejectedValue(new Error("429 quota exceeded"));
    const cloudflareCalls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      cloudflareCalls.push(url);
      return new Response(
        JSON.stringify({ success: false, errors: [{ code: 4006, message: "daily free allocation reached" }] }),
        { status: 429, headers: { "content-type": "application/json" } },
      );
    });

    let error: unknown;
    try {
      await generateBrandImage({ prompt: "a logo" }, { fetch: fetchImpl });
    } catch (caught) {
      error = caught;
    }

    expect(error).toMatchObject({ kind: "quota", status: 429 });
    expect((error as Error).message).toBe("All Gemini keys and all configured Cloudflare accounts are exhausted");
    // Every Gemini key tried first...
    expect(genaiMocks.generateContent.mock.calls.length).toBe(15);
    // ...then every Cloudflare account sequentially.
    expect(cloudflareCalls).toHaveLength(15);
    for (let index = 0; index < 15; index += 1) {
      expect(cloudflareCalls[index]).toContain(`/accounts/${CF_IDS[index]}/`);
    }
  });
});
