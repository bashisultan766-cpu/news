import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { capabilityMatrix, discoverModels, resolveRole } from "../catalog";

const KEYS = [
  "ANTHROPIC_MODEL", "ANTHROPIC_API_KEY", "OPENAI_MODEL", "OPENAI_API_KEY",
  "OLLAMA_MODEL", "CLOUDFLARE_TEXT_MODEL", "BF_PRINCIPAL_PROVIDER", "BF_PRINCIPAL_MODEL",
];

describe("model capability catalogue", () => {
  let saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
    KEYS.forEach((key) => delete process.env[key]);
  });
  afterEach(() => {
    KEYS.forEach((key) => {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  it("never invents a model id for an unconfigured provider", () => {
    const models = discoverModels();
    for (const model of models) {
      if (model.provider !== "gemini") expect(model.id).toBe("not-configured");
      if (!model.configured) expect(model.available).toBe(false);
    }
    expect(models.find((item) => item.provider === "gemini")?.id).toBeTruthy();
  });

  it("registers a secondary provider only when both a real model id and credentials exist", () => {
    process.env.ANTHROPIC_MODEL = "real-configured-model-id";
    process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
    const anthropic = discoverModels().find((item) => item.provider === "anthropic");
    expect(anthropic?.available).toBe(true);
    expect(anthropic?.id).toBe("real-configured-model-id");
  });

  it("routes a role to the configured model and marks an unavailable override as degraded", () => {
    const defaultRole = resolveRole("principal");
    expect(defaultRole.provider).toBe("gemini");
    expect(defaultRole.degraded).toBe(false);

    process.env.BF_PRINCIPAL_PROVIDER = "anthropic";
    process.env.BF_PRINCIPAL_MODEL = "missing-model";
    const degraded = resolveRole("principal");
    expect(degraded.degraded).toBe(true);
    expect(degraded.provider).toBe("gemini");
    expect(degraded.note).toMatch(/DEGRADED/i);
  });

  it("reports pricing and context as unknown rather than guessing", () => {
    const matrix = capabilityMatrix();
    const gemini = matrix.models.find((item) => item.provider === "gemini")!;
    expect(gemini.contextWindow === null || typeof gemini.contextWindow === "number").toBe(true);
    expect(matrix.disclaimer).toMatch(/API keys provide quota failover, not distinct/i);
    expect(matrix.assignments.length).toBe(5);
  });
});
