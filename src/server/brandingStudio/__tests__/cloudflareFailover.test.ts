import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listAccounts } from "../cloudflareAccounts";
import { cloudflarePool } from "../cloudflarePool";
import { resetRotationState, rotationStatus } from "../cloudflareRotation";

const A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const C = "cccccccccccccccccccccccccccccccc";
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

let dir = "";
let keys: string[] = [];
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-rotation-"));
  keys = Object.keys(process.env).filter((key) => key.startsWith("CLOUDFLARE_"));
  saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.CLOUDFLARE_ROTATION_STATE_FILE = path.join(dir, "rotation.json");
  process.env.CLOUDFLARE_ACCOUNT_ID = A;
  process.env.CLOUDFLARE_API_TOKEN = "token-primary";
  await resetRotationState();
});

afterEach(async () => {
  for (const key of keys) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await resetRotationState();
  await rm(dir, { recursive: true, force: true });
});

function imageResponse(): Response {
  return new Response(JSON.stringify({ success: true, result: { image: PNG } }), {
    headers: { "content-type": "application/json" },
  });
}

function quotaResponse(): Response {
  return new Response(
    JSON.stringify({ success: false, errors: [{ code: 4006, message: "daily free allocation used up" }] }),
    { status: 429, headers: { "content-type": "application/json" } },
  );
}

describe("account discovery", () => {
  it("accepts the numbered CLOUDFLARE_1_* primary alias", () => {
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    process.env.CLOUDFLARE_1_ACCOUNT_ID = A;
    // token remains in the legacy CLOUDFLARE_API_TOKEN set by beforeEach
    const accounts = listAccounts();
    expect(accounts.map((account) => account.label)).toEqual(["primary"]);
    expect(accounts[0]?.accountId).toBe(A);
  });

  it("orders accounts and skips invalid, duplicate and incomplete entries", () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    process.env.CLOUDFLARE_2_IMAGE_MODEL = "@cf/stabilityai/stable-diffusion-xl-base-1.0";
    process.env.CLOUDFLARE_2_IMAGE_STEPS = "6";
    process.env.CLOUDFLARE_3_ACCOUNT_ID = "not-hex";
    process.env.CLOUDFLARE_3_API_TOKEN = "token-3";
    process.env.CLOUDFLARE_4_ACCOUNT_ID = B; // duplicate
    process.env.CLOUDFLARE_4_API_TOKEN = "token-4";
    process.env.CLOUDFLARE_5_ACCOUNT_ID = C;
    // no token for 5

    const accounts = listAccounts();
    expect(accounts.map((account) => account.label)).toEqual(["primary", "Cloudflare 2"]);
    expect(accounts[1]?.model).toBe("@cf/stabilityai/stable-diffusion-xl-base-1.0");
    expect(accounts[1]?.steps).toBe(6);
  });
});

describe("per-request failover", () => {
  it("uses the next account in the SAME call after a 4006 quota error", async () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";

    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(A) ? quotaResponse() : imageResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });

    expect(result.mime).toBe("image/png");
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain(`/accounts/${A}/`);
    expect(urls[1]).toContain(`/accounts/${B}/`);

    const status = await rotationStatus();
    expect(status.total).toBe(2);
    expect(status.exhausted).toBe(1);
    expect(status.activeIndex).toBe(1);
  });

  it("walks all 15 accounts one by one and succeeds on the last one", async () => {
    const ids = Array.from({ length: 15 }, (_, index) =>
      index.toString(16).padStart(2, "0").repeat(16),
    );
    process.env.CLOUDFLARE_ACCOUNT_ID = ids[0];
    for (let index = 2; index <= 15; index += 1) {
      process.env[`CLOUDFLARE_${index}_ACCOUNT_ID`] = ids[index - 1];
      process.env[`CLOUDFLARE_${index}_API_TOKEN`] = `token-${index}`;
    }

    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(ids[14]!) ? imageResponse() : quotaResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });

    expect(result.mime).toBe("image/png");
    expect(urls).toHaveLength(15);
    const status = await rotationStatus();
    expect(status.total).toBe(15);
    expect(status.exhausted).toBe(14);
    expect(status.activeIndex).toBe(14);
  });

  it("returns one honest quota error after all accounts are exhausted", async () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return quotaResponse();
    };

    const promise = cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });
    await expect(promise).rejects.toMatchObject({ kind: "quota" });
    let error: Error = new Error("unreachable");
    try {
      await promise;
    } catch (caught) {
      error = caught as Error;
    }
    expect(calls).toBe(2);
    expect(error.message).toContain("2 configured");
    expect(error.message).toContain("10,000");
  });

  it("marks a 402 Payment Required account exhausted instead of cooling it down", async () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(A)
        ? new Response(JSON.stringify({ error: "payment required" }), { status: 402 })
        : imageResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });
    expect(result.mime).toBe("image/png");
    expect(urls).toHaveLength(2);
    const status = await rotationStatus();
    expect(status.exhausted).toBe(1);
    expect(status.activeIndex).toBe(1);
  });

  it("skips a rejected account and succeeds on the next one", async () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(A)
        ? new Response("{}", { status: 403 })
        : imageResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });
    expect(result.mime).toBe("image/png");
    expect(urls).toHaveLength(2);
  });

  it("does not cool down accounts when the caller cancelled before the fallback", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return imageResponse();
    };

    await expect(
      cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl, signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "timeout" });

    expect(calls).toBe(0);
    const status = await rotationStatus();
    expect(status.exhausted).toBe(0);
    expect(status.coolingDown).toBe(0);
  });

  it("falls through a timeout to the next account", async () => {
    process.env.CLOUDFLARE_2_ACCOUNT_ID = B;
    process.env.CLOUDFLARE_2_API_TOKEN = "token-2";
    const fetchImpl = async (url: string) => {
      if (url.includes(A)) {
        const abort = new Error("aborted");
        abort.name = "AbortError";
        throw abort;
      }
      return imageResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });
    expect(result.mime).toBe("image/png");
  });
});

describe("rotation state safety", () => {
  it("forgets yesterday's exhaustion after the UTC quota reset", async () => {
    const file = path.join(dir, "rotation.json");
    const yesterday = new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString();
    await (await import("node:fs/promises")).writeFile(
      file,
      JSON.stringify({
        schema: 1,
        activeIndex: 0,
        exhausted: { primary: { at: yesterday, reason: "quota" } },
        cooldowns: {},
        lastSuccessAt: null,
        totalRequests: 1,
      }),
      "utf8",
    );

    const status = await rotationStatus();
    expect(status.exhausted).toBe(0);
  });

  it("persists exhaustion and never stores tokens or account ids", async () => {
    await cloudflarePool.generate(
      { prompt: "draw" },
      { fetch: async () => quotaResponse() },
    ).catch(() => undefined);

    const raw = await readFile(path.join(dir, "rotation.json"), "utf8");
    expect(raw).toContain("primary");
    expect(raw).not.toContain(A);
    expect(raw).not.toContain("token-primary");
  });
});
