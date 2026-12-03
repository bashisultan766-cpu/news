import { describe, expect, it } from "vitest";
import {
  classifyGroundedConflicts,
  searchGeminiGrounding,
  suggestAlternativeNames,
} from "../geminiSearch";

describe("gemini grounding parsing", () => {
  it("extracts only grounded web chunks and ignores unsafe/duplicate URLs", async () => {
    const result = await searchGeminiGrounding("Acme Labs", "acmelabs", {
      generate: async () => ({
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: "https://acmelabs.example", title: "Acme Labs", domain: "acmelabs.example" } },
                { web: { uri: "https://acmelabs.example", title: "Duplicate", domain: "acmelabs.example" } },
                { web: { uri: "http://127.0.0.1/admin", title: "Bad", domain: "127.0.0.1" } },
                { web: { uri: "javascript:alert(1)", title: "Bad", domain: "" } },
              ],
            },
          },
        ],
      }),
    });

    expect(result.status).toBe("ok");
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.url).toBe("https://acmelabs.example/");
    expect(result.conflicts[0]?.kind).toBe("exact");
  });

  it("reports unconfigured when no key and no injected generator", async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const result = await searchGeminiGrounding("Acme", "acme");
      expect(result.status).toBe("unconfigured");
      expect(result.resultCount).toBe(0);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });

  it("maps quota errors to quota status (never available)", async () => {
    const result = await searchGeminiGrounding("Acme", "acme", {
      generate: async () => {
        throw new Error("429 RESOURCE_EXHAUSTED quota exceeded");
      },
    });
    expect(result.status).toBe("quota");
    expect(result.sources).toEqual([]);
    expect(result.conflicts).toEqual([]);
  });

  it("maps auth errors to error status with safe note", async () => {
    const result = await searchGeminiGrounding("Acme", "acme", {
      generate: async () => {
        throw new Error("401 API key invalid");
      },
    });
    expect(result.status).toBe("error");
    expect(result.note).toContain("GEMINI_API_KEY");
    expect(result.note.toLowerCase()).not.toContain("sk-");
  });
});

describe("grounded conflict classification", () => {
  it("classifies exact and similar sources", () => {
    const conflicts = classifyGroundedConflicts("Acme Labs", "acmelabs", [
      { title: "Acme Labs - Official", url: "https://acme.example", domain: "acme.example", source: "gemini-grounding", category: "brand" },
      { title: "Acme Studio", url: "https://acmestudio.example", domain: "acmestudio.example", source: "gemini-grounding", category: "brand" },
      { title: "Totally Different", url: "https://different.example", domain: "different.example", source: "gemini-grounding", category: "brand" },
    ]);
    expect(conflicts[0]?.kind).toBe("exact");
    expect(conflicts.some((c) => c.domain === "different.example")).toBe(false);
  });
});

describe("suggestAlternativeNames", () => {
  it("parses JSON array, dedupes and excludes the input name", async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "test-key";
    try {
      const names = await suggestAlternativeNames("Stripe", {
        generate: async () => ({ text: '["Striper","FluxPay","Stripe","  FluxPay  ","NovaLane","PayVine","Kora","Minto","Sable","Extra"]' }),
      });
      expect(names).toContain("FluxPay");
      expect(names).not.toContain("Stripe");
      expect(names.length).toBeLessThanOrEqual(8);
      expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
    } finally {
      if (prev === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prev;
    }
  });
});
