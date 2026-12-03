import { beforeEach, describe, expect, it, vi } from "vitest";
import { BrandingError } from "../errors";
import { mapGeminiError } from "../gemini";
import { GeminiClient } from "../geminiClient";
import { resetBreakers } from "@/server/textRouter/breaker";

function reply(value: unknown) {
  return { text: JSON.stringify(value) };
}

const schema = { type: "OBJECT", properties: { value: { type: "STRING" } } };

describe("GeminiClient structured output", () => {
  beforeEach(() => resetBreakers());

  it("opens a breaker on quota exhaustion and stops duplicate key rotation", async () => {
    const generate = vi.fn(async () => { throw new BrandingError("quota", "Gemini quota reached", 429); });
    const client = new GeminiClient({ generate });
    await expect(client.json({ name: "quota", prompt: "x", parse: (raw) => raw })).rejects.toMatchObject({ kind: "quota" });
    await expect(client.json({ name: "quota-2", prompt: "x", parse: (raw) => raw })).rejects.toMatchObject({ message: /cooling down/i });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("returns a validated value with the model name on the first pass", async () => {
    const generate = vi.fn(async (_args: unknown) => reply({ value: "strategy" }));
    const client = new GeminiClient({ generate });

    const result = await client.json({
      name: "test-brief",
      system: "Return JSON only",
      prompt: "give me a brief",
      schema,
      temperature: 0.4,
      parse: (raw) => (typeof (raw as { value?: unknown })?.value === "string" ? (raw as { value: string }) : null),
    });

    expect(result.value.value).toBe("strategy");
    expect(result.attempts).toBe(1);
    expect(result.model).toBeTruthy();
    expect(generate).toHaveBeenCalledTimes(1);
    const args = generate.mock.calls[0]![0] as { config: Record<string, unknown> };
    expect(args.config.responseMimeType).toBe("application/json");
    expect(args.config.responseSchema).toEqual(schema);
    expect(args.config.systemInstruction).toBe("Return JSON only");
  });

  it("retries exactly once when the payload is malformed", async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce(reply({ wrong: true }))
      .mockResolvedValueOnce(reply({ value: "fixed" }));
    const client = new GeminiClient({ generate });

    const result = await client.json({
      name: "test-brief",
      prompt: "x",
      parse: (raw) => (typeof (raw as { value?: unknown })?.value === "string" ? (raw as { value: string }) : null),
    });

    expect(result.value.value).toBe("fixed");
    expect(result.attempts).toBe(2);
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("never fabricates a value after two invalid payloads", async () => {
    const generate = vi.fn(async () => reply({ wrong: true }));
    const client = new GeminiClient({ generate });

    await expect(
      client.json({ name: "test-brief", prompt: "x", parse: () => null }),
    ).rejects.toMatchObject({ message: /invalid test-brief payload/i });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("does not retry quota or auth failures", async () => {
    const generate = vi.fn(async () => {
      throw new BrandingError("quota", "Gemini quota reached", 429);
    });
    const client = new GeminiClient({ generate });

    await expect(
      client.json({ name: "test-brief", prompt: "x", parse: (raw) => raw }),
    ).rejects.toMatchObject({ kind: "quota" });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("classifies 400 invalid keys and 503 outages for instant key failover", () => {
    expect(mapGeminiError(new Error("400 API key not valid. Please pass a valid API key.")).kind).toBe("auth");
    expect(mapGeminiError(new Error("503 Service Unavailable")).kind).toBe("timeout");
  });

  it("returns plain text for prose calls and rejects empty output", async () => {
    const generate = vi
      .fn()
      .mockResolvedValueOnce({ text: "A crafted agency prompt." })
      .mockResolvedValueOnce({ text: "   " });
    const client = new GeminiClient({ generate });

    const result = await client.text({ name: "copy", prompt: "write copy" });
    expect(result.text).toBe("A crafted agency prompt.");
    expect(result.model).toBeTruthy();
    await expect(client.text({ name: "copy", prompt: "write copy" })).rejects.toMatchObject({
      message: /returned no text/i,
    });
  });
});
