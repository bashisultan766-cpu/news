import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetRotationState } from "../cloudflareRotation";
import { CloudflareAccountPool } from "../cloudflarePool";
import { encodePng } from "../ratioFrame";

const PNG = Buffer.from(
  encodePng({ width: 1, height: 1, rgba: new Uint8Array([24, 32, 56, 255]) }),
).toString("base64");

const IDS = Array.from({ length: 15 }, (_, index) =>
  index.toString(16).padStart(2, "0").repeat(16),
);

let dir = "";
let keys: string[] = [];
let saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-pool-"));
  keys = Object.keys(process.env).filter((key) => key.startsWith("CLOUDFLARE_"));
  saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env.CLOUDFLARE_ROTATION_STATE_FILE = path.join(dir, "rotation.json");
  process.env.CLOUDFLARE_ACCOUNT_ID = IDS[0];
  process.env.CLOUDFLARE_API_TOKEN = "token-primary";
  for (let index = 2; index <= 15; index += 1) {
    process.env[`CLOUDFLARE_${index}_ACCOUNT_ID`] = IDS[index - 1];
    process.env[`CLOUDFLARE_${index}_API_TOKEN`] = `token-${index}`;
  }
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

function neuronExhausted(): Response {
  return new Response(
    JSON.stringify({ success: false, errors: [{ code: 4006, message: "daily free allocation used up" }] }),
    { status: 429, headers: { "content-type": "application/json" } },
  );
}

describe("CloudflareAccountPool", () => {
  it("fails over from account 1 through 15 on neuron exhaustion in one request", async () => {
    const pool = new CloudflareAccountPool();
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(IDS[14]!) ? imageResponse() : neuronExhausted();
    };

    const output = await pool.generate({ prompt: "flat vector logo" }, { fetch: fetchImpl });

    expect(urls).toHaveLength(15);
    expect(output.mime).toBe("image/png");
    expect(output.account).toEqual({ index: 14, label: "Cloudflare 15", accountIndex: 15 });
    const status = await pool.status();
    expect(status).toMatchObject({ total: 15, available: 1, coolingDown: 0, exhausted: 14, activeIndex: 14 });
  });

  it("reports one explicit quota error only after all 15 accounts are depleted", async () => {
    const pool = new CloudflareAccountPool();
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return neuronExhausted();
    };

    const promise = pool.generate({ prompt: "flat vector logo" }, { fetch: fetchImpl });
    await expect(promise).rejects.toMatchObject({ kind: "quota" });
    await expect(promise).rejects.toThrow(/15 configured/);
    expect(calls).toBe(15);
  });

  it("never stores an account id or token in rotation state", async () => {
    const pool = new CloudflareAccountPool();
    await pool.generate({ prompt: "flat vector logo" }, { fetch: async () => neuronExhausted() }).catch(() => undefined);
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(path.join(dir, "rotation.json"), "utf8");
    expect(raw).not.toContain(IDS[0]!);
    expect(raw).not.toContain("token-primary");
  });

  it("sends exact 9:16 dimensions to the high-detail fallback model", async () => {
    const pool = new CloudflareAccountPool();
    let body: Record<string, unknown> = {};
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return imageResponse();
    };

    const output = await pool.generate(
      { prompt: "social poster" },
      { fetch: fetchImpl, aspectRatio: "9:16" },
    );

    expect(body).toMatchObject({ prompt: "social poster", steps: 20, width: 720, height: 1280 });
    expect(output.aspectRatio).toBe("9:16");
    expect(output.framed).toBe(true);
  });

  it("sends exact width/height for models that support dimension parameters", async () => {
    process.env.CLOUDFLARE_IMAGE_MODEL = "@cf/stabilityai/stable-diffusion-xl-base-1.0";
    const pool = new CloudflareAccountPool();
    let body: Record<string, unknown> = {};
    await pool.generate(
      { prompt: "banner" },
      {
        fetch: async (_url, init) => {
          body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          return imageResponse();
        },
        aspectRatio: "16:9",
      },
    );
    expect(body).toMatchObject({ width: 1280, height: 720, steps: 20 });
  });
});
