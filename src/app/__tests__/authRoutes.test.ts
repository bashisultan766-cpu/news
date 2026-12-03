import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST as createChat } from "@/app/api/branding/chats/route";
import { POST as promote } from "@/app/api/branding/harness/learn/route";
import { GET as status } from "@/app/api/branding/status/route";
import { POST as newsSearch } from "@/app/api/news/search/route";

const TOKEN = "route-test-token";

function post(url: string, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: "{}",
  });
}

beforeEach(() => {
  vi.stubEnv("BRANDING_AUTH_TOKEN", "");
  vi.stubEnv("BRANDING_ENABLE_SKILL_PROMOTION", "");
  vi.stubEnv("BRANDING_DATA_DIR", mkdtempSync(path.join(tmpdir(), "bf-auth-routes-")));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("mutating route authentication", () => {
  it("keeps mutations available for local development", async () => {
    const response = await createChat(post("http://localhost:3000/api/branding/chats"));
    expect(response.status).not.toBe(401);
    expect(response.status).not.toBe(403);
  });

  it("blocks all tested mutations without a token when one is configured", async () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const responses = await Promise.all([
      createChat(post("http://localhost:3000/api/branding/chats")),
      promote(post("http://localhost:3000/api/branding/harness/learn")),
      newsSearch(post("http://localhost:3000/api/news/search")),
    ]);
    expect(responses.map((response) => response.status)).toEqual([401, 401, 401]);
  });

  it("allows a mutation with the bearer token", async () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const response = await createChat(
      post("http://localhost:3000/api/branding/chats", { authorization: `Bearer ${TOKEN}` }),
    );
    expect(response.status).toBe(201);
  });

  it("requires an explicit flag for source-tree skill promotion", async () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const deniedByAuth = await promote(post("http://localhost:3000/api/branding/harness/learn"));
    expect(deniedByAuth.status).toBe(401);

    const deniedByFlag = await promote(
      post("http://localhost:3000/api/branding/harness/learn", { authorization: `Bearer ${TOKEN}` }),
    );
    expect(deniedByFlag.status).toBe(403);
  });

  it("reports auth state on the public status route", async () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const response = await status(new Request("http://localhost:3000/api/branding/status"));
    const payload = (await response.json()) as { auth: { required: boolean; authenticated: boolean } };
    expect(payload.auth.required).toBe(true);
    expect(payload.auth.authenticated).toBe(false);
  });
});
