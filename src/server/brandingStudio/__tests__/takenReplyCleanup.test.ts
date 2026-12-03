import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/nameChecker", () => ({
  runNameCheck: vi.fn(async () => { throw new Error("live runNameCheck must not run in this test"); }),
}));

import type { GeneratedAsset } from "@/lib/brandingStudio/types";
import type { GeminiClient } from "../geminiClient";
import { harnessOrchestrator } from "../harness/orchestrator";
import { createChat, resetChatStore, saveChat } from "../studioChat/store";
import { runChatTurn } from "../studioChat/turn";

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "taken-reply-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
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

const client = {
  json: async (call: { name: string; parse: (raw: unknown) => unknown }) => {
    const raw =
      call.name === "intent-router"
        ? { action: "create-brand", confidence: "high", rationale: "Build" }
        : call.name === "brand-brief"
          ? { brands: [{ name: "Acme", industry: "Paints", audience: "Painters", vibe: "Bold", description: "Archival pigment paints." }], note: "" }
          : call.name === "chat-title"
            ? { title: "Acme check" }
            : undefined;
    if (raw === undefined) throw new Error(`Unexpected agent call: ${call.name}`);
    return { value: call.parse(raw), model: "test", attempts: 1 };
  },
} as unknown as GeminiClient;

function takenVerification() {
  return {
    verdict: "taken" as const,
    summary: "An active company already trades under this name.",
    reasons: ["Exact live web match."],
    domains: [
      {
        domain: "free.example", tld: "com" as const, status: "available" as const,
        method: "rdap" as const, confirmed: true,
        registrarUrl: "https://registrar.example/free", checkedAt: new Date().toISOString(),
      },
      {
        domain: "taken.example", tld: "com" as const, status: "registered" as const,
        method: "rdap" as const, confirmed: true, registrar: "Example Registrar",
        registrarUrl: "https://registrar.example/taken", checkedAt: new Date().toISOString(),
      },
    ],
    web: {
      conflicts: [{
        title: "Acme Inc", url: "https://taken.example/about", snippet: "Active company",
        source: "Google", domain: "taken.example", kind: "exact" as const,
      }],
      sources: [{
        title: "Unrelated search result", url: "https://unrelated.example/article",
        domain: "unrelated.example", source: "Google", category: "other" as const,
      }],
    } as never,
    presence: {
      ok: true,
      // Same URL as the web conflict — must be de-duplicated in the reply.
      evidence: [{
        url: "https://taken.example/about", title: "Acme contact", snippet: "", matchStrength: "exact" as const,
      }],
      channels: { web: "live-web" as const, socialDirect: "unverified" as const },
      checkedAt: new Date().toISOString(),
    },
    registries: [{
      id: "github", label: "GitHub account", kind: "registry" as const, status: "clear" as const,
      automated: true, url: "https://github.com/acme", checkedAt: new Date().toISOString(),
    }],
  };
}

describe("taken chat reply formatting", () => {
  it("shows only real conflicts, de-duplicates proof URLs and drops the raw blob", async () => {
    const chat = await saveChat(createChat());
    const createSpy = vi.spyOn(harnessOrchestrator, "createBrand").mockRejectedValue(new Error("must not build"));

    const result = await runChatTurn(
      chat.id,
      { message: "Build Acme, a paint brand", action: "create-brand", fullBrandingAuthorized: true },
      { save: noopSave, client, verifyBrand: async () => takenVerification() },
    );

    const reply = result.message.content;
    expect(createSpy).not.toHaveBeenCalled();
    // Real conflicts are still shown with their exact proof URLs.
    expect(reply).toContain("taken.example");
    expect(reply).toContain("https://registrar.example/taken");
    expect(reply).toContain("https://taken.example/about");
    // Duplicate URL appears exactly once; unrelated/available items are hidden.
    expect(reply.match(/https:\/\/taken\.example\/about/g)).toHaveLength(1);
    expect(reply).not.toContain("https://registrar.example/free");
    expect(reply).not.toContain("https://unrelated.example/article");
    expect(reply).not.toContain("Web source");
    expect(reply).not.toContain("Proof URLs:");
    expect(reply).toContain("give me another name");
  });
});
