import { describe, expect, it } from "vitest";
import { friendlyError } from "../api";

describe("friendlyError", () => {
  it("surfaces provider-specific quota detail for 429s", () => {
    expect(friendlyError(429, "Cloudflare Workers AI quota reached (the free daily Neuron limit may be exhausted). Retry later or check your plan."))
      .toContain("daily Neuron limit");
    expect(friendlyError(429, "Too many revision requests. Wait a moment."))
      .toBe("Too many revision requests. Wait a moment.");
    expect(friendlyError(429, ""))
      .toContain("Rate limit or quota reached");
  });
});
