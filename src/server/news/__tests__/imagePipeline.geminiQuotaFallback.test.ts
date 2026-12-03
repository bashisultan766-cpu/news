import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const genaiMocks = vi.hoisted(() => ({ generateContent: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: genaiMocks.generateContent };
    constructor(_options: unknown) {}
  },
}));

import { resetRotationState } from "@/server/brandingStudio/cloudflareRotation";
import { resetGeminiRotationState } from "@/server/brandingStudio/geminiRotation";
import { generateEditorialVisual, type EditorialVisualRequest } from "../imagePipeline";

const CF_IDS = Array.from({ length: 15 }, (_, index) => index.toString(16).padStart(2, "0").repeat(16));
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

const SCENE = {
  scene:
    "A tight eye-level frame of two people in red and white shirts contesting a loose ball on a rain-slick pitch, a packed stand blurred behind them.",
  cameraFraming: "Tight eye-level telephoto frame",
  setting: "Floodlit pitch in light rain",
  lighting: "Cool floodlights with wet highlights",
  subjects: "Two people in red and white shirts",
  action: "Contesting a loose ball",
  wardrobe: "Red shirts, white shorts",
  weather: "Light rain",
  crowd: "Packed stand, out of focus",
  palette: ["red", "white", "green"],
};

const request: EditorialVisualRequest = {
  role: "cover",
  index: 0,
  reference: { bytes: Buffer.from(PNG, "base64"), mime: "image/png", width: 1, height: 1 },
  storyId: "story_test",
  storyHeadline: "Late winner settles a tense cup tie",
  storySummary: "A late goal decided the match.",
};

let dir = "";
let savedEnv: Record<string, string | undefined> = {};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "news-quota-"));
  const watched = Object.keys(process.env).filter((k) => k.startsWith("GEMINI_") || k.startsWith("CLOUDFLARE_"));
  savedEnv = Object.fromEntries(watched.map((k) => [k, process.env[k]]));
  for (const key of watched) delete process.env[key];
  process.env.GEMINI_ROTATION_STATE_FILE = path.join(dir, "gemini.json");
  process.env.CLOUDFLARE_ROTATION_STATE_FILE = path.join(dir, "cf.json");
  process.env.GEMINI_API_KEY = "gemini-key";
  for (let index = 2; index <= 15; index += 1) process.env[`GEMINI_API_KEY_${index}`] = `gemini-key-${index}`;
  for (let index = 1; index <= 15; index += 1) {
    process.env[`CLOUDFLARE_ACCOUNT_ID_${index}`] = CF_IDS[index - 1];
    process.env[`CLOUDFLARE_API_TOKEN_${index}`] = `cf-token-${index}`;
  }
  await resetRotationState();
  await resetGeminiRotationState();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await resetRotationState();
  await resetGeminiRotationState();
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("news pipeline: Gemini 15-key reference_edit 429 -> vision_fallback -> Cloudflare 15-account pool", () => {
  it("exhausts all 15 Gemini keys on reference_edit, then renders via Cloudflare sequential pool", async () => {
    const imageModelCalls: string[] = [];
    const cloudflareCalls: string[] = [];

    genaiMocks.generateContent.mockReset();
    genaiMocks.generateContent.mockImplementation(async (args: { model: string; contents: unknown }) => {
      if (args.model === "gemini-2.5-flash-image") {
        imageModelCalls.push(args.model);
        throw Object.assign(new Error("429 quota exceeded"), { status: 429 });
      }
      // Vision/scene analysis on the text model still has quota.
      return { text: JSON.stringify(SCENE) };
    });

    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      cloudflareCalls.push(String(url));
      return new Response(JSON.stringify({ success: true, result: { image: PNG } }), {
        headers: { "content-type": "application/json" },
      });
    }));

    const result = await generateEditorialVisual(request);

    // reference_edit exhausted all 15 Gemini image keys (429)...
    expect(imageModelCalls.length).toBe(15);
    // ...then vision_fallback rendered through the Cloudflare 15-account pool.
    expect(cloudflareCalls.some((url) => url.includes(`/accounts/${CF_IDS[0]}/`))).toBe(true);
    expect(result.mode).toBe("vision_fallback");
    expect(result.fallbackReason).toBe("gemini_quota_exhausted");
    expect(result.scene?.scene).toBe(SCENE.scene);
    expect(result.cloudflareAccountIndex).toBeGreaterThanOrEqual(1);
    expect(result.cloudflareAccountIndex).toBeLessThanOrEqual(15);
  });
});
