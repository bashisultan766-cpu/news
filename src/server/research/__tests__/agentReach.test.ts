import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exploreNicheCompetitors,
  isNonBrandMediaUrl,
  isResearchEngineAvailable,
  verifyBrandPresence,
  webRead,
  webSearch,
} from "../agentReach";

const originalCacheDir = process.env.RESEARCH_CACHE_DIR;
let cacheDir: string;
let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => payload } as Response;
}

beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(os.tmpdir(), "brand-forge-research-"));
  process.env.RESEARCH_CACHE_DIR = cacheDir;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(cacheDir, { recursive: true, force: true });
  if (originalCacheDir === undefined) delete process.env.RESEARCH_CACHE_DIR;
  else process.env.RESEARCH_CACHE_DIR = originalCacheDir;
});

function errorResponse(status: number, detail: string, requestId = "req_test") {
  return {
    ok: false, status,
    text: async () => JSON.stringify({ detail }),
    headers: { get: (name: string) => name === "x-request-id" ? requestId : null },
  } as unknown as Response;
}

describe("FastAPI research bridge", () => {
  it("returns actionable read-400 diagnostics instead of hiding the body", async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(400, "URL scheme is unsupported: file:///etc/passwd", "req_bad_url"));
    const result = await webRead("file:///etc/passwd", { timeoutMs: 1000 });
    expect(result.ok).toBe(false);
    expect(result.failureClass).toBe("unsupported-url");
    expect(result.detail).toContain("URL scheme is unsupported");
    expect(result.detail).toContain("req_bad_url");
    expect(result.detail).toContain("file:///etc/passwd");

    fetchMock.mockResolvedValueOnce(errorResponse(400, "max_chars must be at least 1000", "req_bad_chars"));
    const chars = await webRead("https://example.com", { timeoutMs: 1000 });
    expect(chars.failureClass).toBe("invalid-max-chars");

    fetchMock.mockResolvedValueOnce(errorResponse(422, '{"code":"invalid-url","fields":[{"field":"body.url"}]}', "req_422"));
    const invalid = await webRead("ab", { timeoutMs: 1000 });
    expect(invalid.failureClass).toBe("invalid-url");
    expect(invalid.detail).toContain("req_422");

    fetchMock.mockResolvedValueOnce(errorResponse(403, "blocked source", "req_blocked"));
    const blocked = await webSearch("birds pakistan", { limit: 3 });
    expect(blocked.failureClass).toBe("blocked-source");
    expect(blocked.detail).toContain("req_blocked");
  });

  it("reports engine availability from /health", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));
    await expect(isResearchEngineAvailable()).resolves.toBe(true);
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: false }));
    await expect(isResearchEngineAvailable()).resolves.toBe(false);
  });

  it("maps search results and caches repeated queries", async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      results: [
        { title: "Zong", url: "https://example.com/zong", snippet: "Telecom brand", source: "example.com" },
        { title: "bad", url: "not-a-url", snippet: "" },
      ],
      resultCount: 2,
    }));

    const first = await webSearch("zong competitors", { limit: 5 });
    expect(first.ok).toBe(true);
    expect(first.source).toBe("live-web");
    expect(first.results).toHaveLength(1);
    expect(first.results[0]).toMatchObject({
      title: "Zong", url: "https://example.com/zong", snippet: "Telecom brand",
      publisher: "example.com", domain: "example.com", query: "zong competitors",
      searchProvider: "ddgs", retrievedAt: expect.any(String),
    });

    const second = await webSearch("zong competitors", { limit: 5 });
    expect(second.results).toEqual(first.results);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads clean page text", async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      title: "Jazz — official",
      text: "A telecom brand.\n\nWith a bold identity.",
      finalUrl: "https://example.com/jazz",
      wordCount: 8,
    }));
    const result = await webRead("https://example.com/jazz");
    expect(result.ok).toBe(true);
    expect(result.source).toBe("live-web");
    expect(result.text).toContain("A telecom brand.");
  });

  it("returns unverified results when the engine is down", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const result = await webSearch("anything");
    expect(result.ok).toBe(false);
    expect(result.source).toBe("unverified");
  });

  it("verifies brand presence from concurrent queries", async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      results: [{ title: "Zong official website", url: "https://zong.example", snippet: "Pakistan telecom" }],
      resultCount: 1,
    }));
    const result = await verifyBrandPresence({ brandName: "Zong", niche: "telecom", market: "Pakistan" });
    expect(result.ok).toBe(true);
    expect(result.channels.web).toBe("live-web");
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.evidence.every((hit) => hit.url === "https://zong.example")).toBe(true);
  });

  it("explores competitors with proof URLs", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        results: [{ title: "Competitor", url: "https://competitor.example", snippet: "minimal packaging" }],
      }))
      .mockResolvedValue(jsonResponse({
        title: "Competitor | Official",
        text: "We use minimal recyclable packaging and typography.",
        finalUrl: "https://competitor.example",
      }));
    const result = await exploreNicheCompetitors({ niche: "telecom", products: "mobile plans", market: "Pakistan" });
    expect(result.ok).toBe(true);
    expect(result.competitors).toHaveLength(1);
    expect(result.competitors[0]?.proofUrls).toEqual(["https://competitor.example"]);
    expect(result.trends2026.packaging).toContain("recyclable");
  });

  it("excludes music pages from brand conflicts", () => {
    expect(isNonBrandMediaUrl("https://open.spotify.com/track/abc")).toBe(true);
    expect(isNonBrandMediaUrl("https://example.com/about")).toBe(false);
  });
});
