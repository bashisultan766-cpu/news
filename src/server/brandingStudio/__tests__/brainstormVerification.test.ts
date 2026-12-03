import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// verifyNames() calls runNameCheck directly — mock it so no live research call
// and no live network call can ever be spawned from this test.
vi.mock("@/server/nameChecker", () => ({ runNameCheck: vi.fn() }));

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import { runNameCheck } from "@/server/nameChecker";
import type { GeminiClient } from "../geminiClient";
import { createChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "brainstorm-verify-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
  vi.mocked(runNameCheck).mockReset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await rm(dir, { recursive: true, force: true });
});

const noopSave = async (): Promise<GeneratedAsset> => ({
  id: "asset_x", url: "/api/branding/assets/asset_x", mime: "image/png",
  bytes: 10, createdAt: new Date().toISOString(), kind: "logo",
});

function brainstormClient(): GeminiClient {
  return {
    json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
      const raw =
        call.name === "intent-router"
          ? { action: "brainstorm-names", confidence: "high", rationale: "Naming" }
          : call.name === "brand-name-brainstorm"
            ? { names: [{ name: "Nova", positioning: "Precise pigment tools." }], reply: "Here is one name." }
            : call.name === "chat-title"
              ? { title: "Naming chat" }
              : undefined;
      if (raw === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
      return { value: call.parse(raw), model: "test", attempts: 1 };
    },
  } as unknown as GeminiClient;
}

async function brainstorm() {
  const chat = await saveChat(createChat());
  return runChatTurn(
    chat.id,
    { message: "Give me one unique brand name", action: "brainstorm-names" },
    { save: noopSave, client: brainstormClient() },
  );
}

describe("brainstorm verifyNames verdict handling", () => {
  it("marks a 'No conflicts were found' clear report as verified-unique", async () => {
    vi.mocked(runNameCheck).mockResolvedValueOnce({
      verdict: "clear",
      summary: "No conflicts were found across 3 checked domains and live web presence. Trademark clearance is not included.",
      reasons: [
        "All 3 domain checks returned live answers with no registered or reserved match.",
        "Live web presence search responded with no exact-name conflict.",
      ],
      domains: [], web: {}, presence: {}, registries: [], coverage: {},
    } as never);

    const result = await brainstorm();
    const candidates = result.chat.nameCandidates ?? [];
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ name: "Nova", verification: "verified-unique" });
    expect(candidates[0]!.reason).not.toContain("Potential market overlap");
    expect(candidates[0]!.reason).not.toContain("No conflicts were found");
    expect(result.message.content).toContain("Verified Unique");
    expect(result.message.content).not.toContain("Unverified / Needs Review");
  });

  it("labels an unverified report honestly instead of inventing a market overlap", async () => {
    vi.mocked(runNameCheck).mockResolvedValueOnce({
      verdict: "unverified",
      summary: "No conflicts were found, but coverage is incomplete: Live web presence check failed (timed out).",
      reasons: ["Live web presence check failed (timed out)"],
      domains: [], web: {}, presence: {}, registries: [], coverage: {},
    } as never);

    const result = await brainstorm();
    const candidate = (result.chat.nameCandidates ?? [])[0]!;
    expect(candidate.verification).toBe("unverified-review");
    expect(candidate.reason).toMatch(/^Live verification incomplete:/);
    expect(candidate.reason).not.toContain("Potential market overlap: No conflicts were found");
    expect(result.message.content).toContain("Unverified / Needs Review");
  });

  it("still flags a genuinely taken report as an overlap", async () => {
    vi.mocked(runNameCheck).mockResolvedValueOnce({
      verdict: "taken",
      summary: "Nova is an active company.",
      reasons: ["Nova is an active company in the same market."],
      domains: [], web: {}, presence: {}, registries: [], coverage: {},
    } as never);

    const result = await brainstorm();
    const candidate = (result.chat.nameCandidates ?? [])[0]!;
    expect(candidate.verification).toBe("unverified-review");
    expect(candidate.reason).toContain("Potential market overlap:");
  });
});
