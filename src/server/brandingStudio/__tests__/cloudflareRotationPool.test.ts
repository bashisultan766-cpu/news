import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listAccounts, MAX_CLOUDFLARE_ACCOUNTS } from "../cloudflareAccounts";
import { cloudflarePool } from "../cloudflarePool";
import { resetRotationState, rotationStatus } from "../cloudflareRotation";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";

const IDS = Array.from({ length: 15 }, (_, index) => index.toString(16).padStart(2, "0").repeat(16));

let dir = "";
let savedCf: Record<string, string | undefined> = {};

function imageResponse(): Response {
  return new Response(JSON.stringify({ success: true, result: { image: PNG } }), {
    headers: { "content-type": "application/json" },
  });
}

function quotaResponse(): Response {
  return new Response(
    JSON.stringify({ success: false, errors: [{ code: 4006, message: "daily free allocation reached" }] }),
    { status: 429, headers: { "content-type": "application/json" } },
  );
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-pool-"));
  savedCf = Object.fromEntries(
    Object.keys(process.env).filter((k) => k.startsWith("CLOUDFLARE_")).map((k) => [k, process.env[k]]),
  );
  for (const key of Object.keys(savedCf)) delete process.env[key];
  process.env.CLOUDFLARE_ROTATION_STATE_FILE = path.join(dir, "rotation.json");
  await resetRotationState();
});

afterEach(async () => {
  for (const [key, value] of Object.entries(savedCf)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  delete process.env.CLOUDFLARE_ROTATION_STATE_FILE;
  await resetRotationState();
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function configureNumbered15(): void {
  for (let index = 1; index <= 15; index += 1) {
    process.env[`CLOUDFLARE_ACCOUNT_ID_${index}`] = IDS[index - 1];
    process.env[`CLOUDFLARE_API_TOKEN_${index}`] = `token-${index}`;
  }
}

describe("15-account Cloudflare env loading", () => {
  it("loads up to 15 numbered CLOUDFLARE_ACCOUNT_ID_N / CLOUDFLARE_API_TOKEN_N pairs", () => {
    configureNumbered15();
    const accounts = listAccounts();
    expect(accounts).toHaveLength(15);
    expect(accounts.map((a) => a.accountId)).toEqual(IDS);
    expect(MAX_CLOUDFLARE_ACCOUNTS).toBe(15);
  });

  it("treats unnumbered CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN as slot 1", () => {
    process.env.CLOUDFLARE_ACCOUNT_ID = IDS[0];
    process.env.CLOUDFLARE_API_TOKEN = "token-1";
    expect(listAccounts()).toHaveLength(1);
    expect(listAccounts()[0]?.accountId).toBe(IDS[0]);
  });

  it("supports comma-separated aligned lists", () => {
    process.env.CLOUDFLARE_ACCOUNT_IDS = `${IDS[0]},${IDS[1]},${IDS[2]}`;
    process.env.CLOUDFLARE_API_TOKENS = "t1,t2,t3";
    expect(listAccounts()).toHaveLength(3);
  });

  it("supports a JSON array of credential pairs", () => {
    process.env.CLOUDFLARE_ACCOUNTS = JSON.stringify([
      { accountId: IDS[0], apiToken: "a" },
      [IDS[1], "b"],
    ]);
    const accounts = listAccounts();
    expect(accounts).toHaveLength(2);
    expect(accounts.map((a) => a.accountId)).toEqual([IDS[0], IDS[1]]);
  });
});

describe("sequential rotation 1 -> 2 -> ... -> 15 on quota exhaustion", () => {
  it("rotates sequentially across all 15 accounts and emits cloudflare.key.failover", async () => {
    configureNumbered15();
    const failovers: Record<string, unknown>[] = [];
    vi.spyOn(console, "warn").mockImplementation((event: unknown, meta?: unknown) => {
      if (event === "cloudflare.key.failover") failovers.push(meta as Record<string, unknown>);
    });

    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return url.includes(IDS[14]!) ? imageResponse() : quotaResponse();
    };

    const result = await cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl });

    expect(result.mime).toBe("image/png");
    expect(urls).toHaveLength(15);
    for (let index = 0; index < 15; index += 1) {
      expect(urls[index]).toContain(`/accounts/${IDS[index]}/`);
    }
    expect(result.account.accountIndex).toBe(15);

    // 14 exhausted accounts each log a structured, key-free failover...
    expect(failovers).toHaveLength(14);
    for (let index = 0; index < 14; index += 1) {
      expect(failovers[index]).toMatchObject({
        accountIndex: index + 1,
        status: 429,
        kind: "quota",
        nextAccountIndex: index + 2,
      });
    }
    // ...and never a token or account id.
    const serialized = JSON.stringify(failovers);
    expect(serialized).not.toContain("token-");
    for (const id of IDS) expect(serialized).not.toContain(id);

    const status = await rotationStatus();
    expect(status).toMatchObject({ total: 15, exhausted: 14, coolingDown: 0, available: 1 });
  });

  it("throws one explicit quota error only after ALL 15 accounts are exhausted", async () => {
    configureNumbered15();
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return quotaResponse();
    };

    await expect(cloudflarePool.generate({ prompt: "draw" }, { fetch: fetchImpl })).rejects.toMatchObject({
      kind: "quota",
    });
    expect(calls).toBe(15);
  });
});
