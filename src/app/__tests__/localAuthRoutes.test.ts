import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Avoid any real research call while still exercising the route guard.
vi.mock("@/server/news/researchClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/news/researchClient")>();
  return {
    ...original,
    searchNews: vi.fn(async () => ({ stories: [], category: "global", categoryLabel: "Global", region: "wt-wt", regionLabel: "Worldwide", language: "en", query: "", checkedAt: new Date().toISOString(), elapsedMs: 1 })),
  };
});

import { POST as chatsPost } from "@/app/api/branding/chats/route";
import { PATCH as chatPatch, DELETE as chatDelete } from "@/app/api/branding/chats/[id]/route";
import { POST as turnPost } from "@/app/api/branding/chats/[id]/turn/route";
import { POST as retryPost } from "@/app/api/branding/chats/[id]/retry/route";
import { POST as cutoutPost } from "@/app/api/branding/assets/[id]/cutout/route";
import { POST as kitPost } from "@/app/api/branding/kit/route";
import { POST as namesCheck } from "@/app/api/branding/names/check/route";
import { POST as namesSuggest } from "@/app/api/branding/names/suggest/route";
import { PUT as projectPut } from "@/app/api/branding/project/route";
import { POST as learnPost } from "@/app/api/branding/harness/learn/route";
import { POST as paperclipPost } from "@/app/api/branding/integrations/paperclip/route";
import { POST as newsChatPost } from "@/app/api/news/chat/route";
import { PATCH as newsChatPatch, DELETE as newsChatDelete } from "@/app/api/news/chat/[id]/route";
import { POST as newsRevamp } from "@/app/api/news/revamp/route";
import { POST as newsScrape } from "@/app/api/news/scrape/route";
import { POST as newsSearch } from "@/app/api/news/search/route";

type Handler = (request: Request, context?: unknown) => Promise<Response>;

const DEV_HEADERS = {
  "content-type": "application/json",
  "x-forwarded-host": "localhost:3000",
  "x-forwarded-for": "::1",
};

function req(url: string, body: unknown = {}): Request {
  return new Request(`http://localhost:3000${url}`, {
    method: "POST",
    headers: DEV_HEADERS,
    body: JSON.stringify(body),
  });
}

function ctx(id = "invalid!") {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.stubEnv("BRANDING_AUTH_TOKEN", "");
  vi.stubEnv("BRANDING_ENABLE_SKILL_PROMOTION", "");
  vi.stubEnv("BRANDING_PAPERCLIP_ENABLED", "");
  const dir = mkdtempSync(path.join(tmpdir(), "bf-local-auth-"));
  vi.stubEnv("BRANDING_DATA_DIR", dir);
  vi.stubEnv("NEWS_DATA_DIR", dir);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("local loopback bypass on every mutating route", () => {
  const routes: { name: string; run: () => Promise<Response> }[] = [
    { name: "branding.chats.create", run: () => chatsPost(req("/api/branding/chats")) },
    { name: "branding.chats.patch", run: () => chatPatch(req("/api/branding/chats/invalid!"), ctx()) },
    { name: "branding.chats.delete", run: () => chatDelete(req("/api/branding/chats/invalid!"), ctx()) },
    { name: "branding.chats.turn", run: () => turnPost(req("/api/branding/chats/invalid!/turn", { message: "hi" }), ctx()) },
    { name: "branding.chats.retry", run: () => retryPost(req("/api/branding/chats/invalid!/retry"), ctx()) },
    { name: "branding.assets.cutout", run: () => cutoutPost(req("/api/branding/assets/asset_bad/cutout"), ctx()) },
    { name: "branding.kit", run: () => kitPost(req("/api/branding/kit")) },
    { name: "branding.names.check", run: () => namesCheck(req("/api/branding/names/check")) },
    { name: "branding.names.suggest", run: () => namesSuggest(req("/api/branding/names/suggest")) },
    { name: "branding.project.put", run: () => projectPut(req("/api/branding/project")) },
    { name: "branding.harness.learn", run: () => learnPost(req("/api/branding/harness/learn")) },
    { name: "branding.paperclip.task", run: () => paperclipPost(req("/api/branding/integrations/paperclip/task")) },
    { name: "news.chat.create", run: () => newsChatPost(req("/api/news/chat")) },
    { name: "news.chat.patch", run: () => newsChatPatch(req("/api/news/chat/invalid!"), ctx()) },
    { name: "news.chat.delete", run: () => newsChatDelete(req("/api/news/chat/invalid!"), ctx()) },
    { name: "news.revamp", run: () => newsRevamp(req("/api/news/revamp")) },
    { name: "news.scrape", run: () => newsScrape(req("/api/news/scrape")) },
    { name: "news.search", run: () => newsSearch(req("/api/news/search")) },
  ];

  it("never returns an auth failure for a loopback request", async () => {
    const results: string[] = [];
    for (const route of routes) {
      const response = await route.run() as Response;
      results.push(`${route.name}:${response.status}`);
      // 401 = not authenticated, 503 = production fail-closed. Neither may
      // appear for a local dev request with no token configured.
      expect([401, 503], route.name).not.toContain(response.status);
    }
    expect(results).toHaveLength(18);
  });

  it("reports local auth mode on the status route with dev headers", async () => {
    const { GET } = await import("@/app/api/branding/status/route");
    const response = await GET(new Request("http://localhost:3000/api/branding/status", { headers: DEV_HEADERS }));
    const payload = (await response.json()) as { auth: { mode: string; required: boolean; authenticated: boolean } };
    expect(payload.auth.mode).toBe("local");
    expect(payload.auth.required).toBe(false);
    expect(payload.auth.authenticated).toBe(true);
  });

  it("still requires a token on the same routes in production mode", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const guarded: Handler[] = [chatsPost as Handler, newsChatPost as Handler];
    for (const handler of guarded) {
      const response = await handler(new Request("http://localhost:3000/api/branding/chats", {
        method: "POST",
        headers: DEV_HEADERS,
        body: "{}",
      }));
      expect(response.status).toBe(503);
    }
  });
});
