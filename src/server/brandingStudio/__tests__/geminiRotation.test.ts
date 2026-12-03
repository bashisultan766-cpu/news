import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  listGeminiKeys,
  markGeminiAuthFailure,
  markGeminiRateLimit,
  markGeminiSuccess,
  resetGeminiRotationState,
  selectGeminiKey,
} from "../geminiRotation";

const ENV_KEYS = ["GEMINI_API_KEY", "GEMINI_API_KEY_1", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_ROTATION_STATE_FILE"];
let savedEnv: Record<string, string | undefined> = {};
let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "gemini-rotation-"));
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.GEMINI_ROTATION_STATE_FILE = path.join(dir, "rotation.json");
  await resetGeminiRotationState();
});

afterEach(async () => {
  await resetGeminiRotationState();
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(dir, { recursive: true, force: true });
});

describe("Gemini key rotation", () => {
  it("discovers deduplicated keys with safe labels", () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    process.env.GEMINI_API_KEY_1 = "primary-secret";
    process.env.GEMINI_API_KEY_2 = "second-secret";
    process.env.GEMINI_API_KEY_3 = "second-secret";
    const keys = listGeminiKeys();
    expect(keys.map((key) => key.label)).toEqual(["gemini-key-1", "gemini-key-2"]);
  });

  it("switches instantly to the next healthy key after a 429", async () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    process.env.GEMINI_API_KEY_2 = "second-secret";
    const first = await selectGeminiKey();
    expect(first?.label).toBe("gemini-key-1");
    await markGeminiRateLimit("gemini-key-1");
    const second = await selectGeminiKey();
    expect(second?.label).toBe("gemini-key-2");
  });

  it("never stores a raw key in rotation state", async () => {
    process.env.GEMINI_API_KEY = "super-secret-value";
    await selectGeminiKey();
    await markGeminiRateLimit("gemini-key-1");
    const raw = await readFile(path.join(dir, "rotation.json"), "utf8");
    expect(raw).not.toContain("super-secret-value");
    expect(raw).toContain("gemini-key-1");
  });

  it("refuses image keys when every key is cooling down", async () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    await markGeminiRateLimit("gemini-key-1");
    expect(await selectGeminiKey(false)).toBeNull();
    expect((await selectGeminiKey(true))?.label).toBe("gemini-key-1");
  });

  it("lets text calls recover when every key is marked daily exhausted", async () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    process.env.GEMINI_API_KEY_2 = "second-secret";
    await markGeminiAuthFailure("gemini-key-1");
    await markGeminiAuthFailure("gemini-key-2");
    const selected = await selectGeminiKey(true);
    expect(selected).not.toBeNull();
    expect(["gemini-key-1", "gemini-key-2"]).toContain(selected?.label);
  });

  it("permanently restores a key after a live success", async () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    await markGeminiAuthFailure("gemini-key-1");
    await markGeminiSuccess("gemini-key-1");
    const raw = JSON.parse(await readFile(path.join(dir, "rotation.json"), "utf8")) as {
      dailyExhausted: Record<string, boolean>;
    };
    expect(raw.dailyExhausted["gemini-key-1"]).toBeUndefined();
    expect((await selectGeminiKey(false))?.label).toBe("gemini-key-1");
  });

  it("clears stale daily exhaustion from a previous UTC day on load", async () => {
    process.env.GEMINI_API_KEY = "primary-secret";
    await writeFile(
      path.join(dir, "rotation.json"),
      JSON.stringify({
        schema: 1,
        activeIndex: 0,
        cooldowns: {},
        dailyExhausted: { "gemini-key-1": true },
        dailyExhaustedDay: { "gemini-key-1": "2020-01-01" },
        lastSuccessAt: null,
        totalRequests: 0,
      }),
    );
    expect((await selectGeminiKey(false))?.label).toBe("gemini-key-1");
    const raw = JSON.parse(await readFile(path.join(dir, "rotation.json"), "utf8")) as {
      dailyExhausted: Record<string, boolean>;
    };
    expect(raw.dailyExhausted["gemini-key-1"]).toBeUndefined();
  });
});
