import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPaperclipTask, paperclipEnabled, paperclipStatus } from "../paperclip";

beforeEach(() => {
  vi.stubEnv("BRANDING_PAPERCLIP_ENABLED", "true");
  vi.stubEnv("BRANDING_PAPERCLIP_URL", "http://127.0.0.1:3100");
  vi.stubEnv("BRANDING_PAPERCLIP_TOKEN", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("optional Paperclip bridge", () => {
  it("is disabled by default", () => {
    vi.stubEnv("BRANDING_PAPERCLIP_ENABLED", "");
    expect(paperclipEnabled()).toBe(false);
  });

  it("refuses non-loopback URLs and embedded credentials", async () => {
    vi.stubEnv("BRANDING_PAPERCLIP_URL", "https://paperclip.example.com");
    const status = await paperclipStatus();
    expect(status.configured).toBe(false);
    expect(status.detail).toMatch(/loopback/i);

    vi.stubEnv("BRANDING_PAPERCLIP_URL", "http://user:pass@127.0.0.1:3100");
    expect((await paperclipStatus()).configured).toBe(false);
    const task = await createPaperclipTask({ title: "t", brief: "b" });
    expect(task.ok).toBe(false);
  });

  it("queues a task without leaking the token and reports honest failure", async () => {
    vi.stubEnv("BRANDING_PAPERCLIP_TOKEN", "paperclip-secret");
    const calls: { url: string; headers: Record<string, unknown>; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, unknown>,
        body: String(init?.body ?? ""),
      });
      return { ok: true, status: 201, json: async () => ({ id: "task_1" }) } as Response;
    }));

    const result = await createPaperclipTask({ title: "Research", brief: "Analyse the sector", chatId: "chat_1" });
    expect(result).toEqual({ ok: true, id: "task_1" });
    expect(calls[0]!.url).toContain("127.0.0.1:3100");
    expect(calls[0]!.body).not.toContain("paperclip-secret");
    expect(JSON.stringify(calls[0]!.headers)).toContain("paperclip-secret");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const failed = await createPaperclipTask({ title: "Research", brief: "Analyse the sector" });
    expect(failed.ok).toBe(false);
  });
});
