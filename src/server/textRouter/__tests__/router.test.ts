import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { breakerSnapshot, isAvailable, recordFailure, resetBreakers } from "../breaker";
import { classifyFailure } from "../failure";
import { executeTextWithFailover, selectCandidates, TextModelUnavailableError } from "../router";
import type { ModelAssignment } from "@/server/intelligence/catalog";

const previousKey = process.env.GEMINI_API_KEY;
beforeEach(() => {
  resetBreakers();
  process.env.GEMINI_API_KEY = "test-only-key";
});
afterAll(() => {
  if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = previousKey;
});

function fakeAssignment(provider: string, model: string): ModelAssignment {
  return {
    role: "principal", provider: provider as ModelAssignment["provider"], model,
    registration: {
      id: model, provider: provider as ModelAssignment["provider"], displayName: model,
      configured: true, available: true, reasoning: "standard", thinkingLevelSupport: false,
      toolCalling: false, jsonSchema: true, contextWindow: null, multimodal: false,
      imageAnalysis: false, inputPricePerMillion: null, outputPricePerMillion: null,
      rateLimit: "test", timeoutMs: 1000, fallback: null, note: "test double",
    },
    available: true, degraded: false, overridden: false, note: "test double",
  };
}

describe("failure classification", () => {
  it("distinguishes quota, rate limit, overload, auth, billing, invalid, timeout and network", () => {
    expect(classifyFailure(429, "RESOURCE_EXHAUSTED quota exceeded").kind).toBe("QUOTA_EXHAUSTED");
    expect(classifyFailure(429, "rate limit exceeded", { "retry-after": "2" }).kind).toBe("RATE_LIMITED");
    expect(classifyFailure(503, "model overloaded: high demand").kind).toBe("MODEL_OVERLOADED");
    expect(classifyFailure(401, "invalid api key").kind).toBe("AUTHENTICATION");
    expect(classifyFailure(403, "billing not enabled").kind).toBe("BILLING_PERMISSION");
    expect(classifyFailure(400, "invalid request").kind).toBe("INVALID_REQUEST");
    expect(classifyFailure(504, "upstream timeout").kind).toBe("TIMEOUT");
    expect(classifyFailure(undefined, "network unreachable").kind).toBe("NETWORK_FAILURE");
    expect(classifyFailure(429, "rate limit", { "retry-after": "2" }).retryAfterMs).toBe(2000);
  });
});

describe("text provider router", () => {
  it("opens a breaker on repeated project-level quota failures", () => {
    const key = "gemini:gemini-3.5-flash-lite";
    recordFailure(key, "QUOTA_EXHAUSTED");
    expect(isAvailable(key)).toBe(false);
    expect(breakerSnapshot()[key]?.lastFailure).toBe("QUOTA_EXHAUSTED");
  });

  it("never routes complex strategy to an unconfigured local model", () => {
    const candidates = selectCandidates("principal");
    expect(candidates.every((item) => item.provider !== "ollama")).toBe(true);
    expect(candidates.some((item) => item.provider === "gemini")).toBe(true);
    // The Cloudflare image model is never a text candidate.
    expect(candidates.every((item) => !/flux|image/i.test(item.model))).toBe(true);
  });

  it("fails over to a real alternate provider after a rate-limited primary", async () => {
    const assignments = [fakeAssignment("gemini", "test-primary"), fakeAssignment("anthropic", "test-alternate")];
    const attempted: string[] = [];
    const result = await executeTextWithFailover({
      role: "principal", label: "failover-test", prompt: "unique prompt", correlationId: "test-turn",
      candidates: assignments,
      invoke: async (assignment) => {
        attempted.push(assignment.provider);
        if (assignment.provider === assignments[0]?.provider) {
          throw Object.assign(new Error("rate limit exceeded"), { status: 429 });
        }
        return { value: { ok: true }, attempts: 1 };
      },
    });
    expect(attempted.length).toBeGreaterThan(1);
    expect(result.result).toEqual({ ok: true });
    expect(attempted[0]).toBe(assignments[0]?.provider);
  });

  it("stops after quota exhaustion and preserves an unavailable status", async () => {
    await expect(executeTextWithFailover({
      role: "principal", label: "quota-test", prompt: "another unique prompt", correlationId: "test-turn-2",
      candidates: [fakeAssignment("gemini", "gemini-3.5-flash-lite"), fakeAssignment("anthropic", "test-alternate")],
      invoke: async () => { throw Object.assign(new Error("RESOURCE_EXHAUSTED quota exceeded"), { status: 429 }); },
    })).rejects.toBeInstanceOf(TextModelUnavailableError);
    expect(isAvailable("gemini:gemini-3.5-flash-lite")).toBe(false);
  });

  it("skips a provider whose breaker is open", async () => {
    recordFailure("gemini:gemini-3.5-flash-lite", "QUOTA_EXHAUSTED");
    const attempted: string[] = [];
    await executeTextWithFailover({
      role: "principal", label: "skip-test", prompt: "skip prompt", correlationId: "test-turn-3",
      candidates: [fakeAssignment("gemini", "gemini-3.5-flash-lite"), fakeAssignment("anthropic", "test-alternate")],
      invoke: async (assignment) => { attempted.push(assignment.provider); return { value: "ok" }; },
    });
    expect(attempted).not.toContain("gemini");
  });
});
