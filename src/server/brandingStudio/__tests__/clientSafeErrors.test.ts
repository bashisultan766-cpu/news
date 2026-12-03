import { describe, expect, it } from "vitest";
import { BrandingError } from "../errors";
import { brandingError } from "../http";

async function body(error: BrandingError): Promise<{ error: string; kind: string }> {
  const response = brandingError(error);
  return (await response.json()) as { error: string; kind: string };
}

const FORBIDDEN = /gemini|cloudflare|harness|prime agent|payload|logo-craft-lane/i;

describe("client-safe error boundary", () => {
  it("never exposes provider or harness plumbing in an error banner", async () => {
    const cases = [
      new BrandingError("error", "Gemini returned an invalid logo-craft-lane payload. Nothing was fabricated.", 502),
      new BrandingError("error", "Concept lane interlocking could not be completed: Gemini invalid payload", 502),
      new BrandingError("unconfigured", "GEMINI_API_KEY is not configured. Add it to .env.", 503),
      new BrandingError("timeout", "Gemini is temporarily unavailable.", 504),
      new BrandingError("quota", "Gemini quota or rate limit reached.", 429),
      new BrandingError("error", "Cloudflare pool harness critic rejected the payload.", 502),
    ];
    for (const error of cases) {
      const payload = await body(error);
      expect(FORBIDDEN.test(payload.error)).toBe(false);
      expect(payload.error.length).toBeGreaterThan(10);
      expect(payload.kind).toBe(error.kind);
    }
  });

  it("keeps ordinary client-safe messages unchanged", async () => {
    const payload = await body(new BrandingError("error", "That logo has no rendered asset to lock.", 400));
    expect(payload.error).toBe("That logo has no rendered asset to lock.");
  });
});
