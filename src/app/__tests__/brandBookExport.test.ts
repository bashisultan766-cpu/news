import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatBrand, ChatSession } from "@/lib/brandingStudio/studioTypes";
import { createChat, resetChatStore, saveChat } from "@/server/brandingStudio/studioChat/store";
import BrandBookPrintPage from "@/app/branding/book/[chatId]/[brandId]/page";
import { GET } from "@/app/api/branding/chats/[id]/brands/[brandId]/pdf/route";

const CHAT_ID = "chat_brandbook1";
const BRAND_ID = "brand_serein1";

function brand(): ChatBrand {
  return {
    id: BRAND_ID,
    profile: {
      name: "Maison Serein", industry: "Hair salon", audience: "Busy professionals",
      vibe: "Minimalist", colors: "#101820", description: "A calm precise salon.",
    },
    dna: {
      id: "dna_test",
      strategy: {
        archetype: "The Nurturer", archetypeRationale: "Care.", positioning: "Exact calm.",
        audience: "Professionals", emotionalTriggers: ["Calm"], clichesToAvoid: ["Swoosh"],
        visualMetaphors: ["Arc"], brandStory: "A measured salon.", pillars: ["Craft"], tone: "Warm",
      },
      colors: [{ role: "Primary", hex: "#101820", name: "Ink", usage: "Marks" }],
      colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "60-30-10" },
      typography: {
        display: "Space Grotesk", heading: "Manrope", body: "Inter", displayRules: "Tight", bodyRules: "1.5",
        letteringCharacter: "One cut", tone: "Technical",
        casing: { display: "ALL-CAPS", heading: "Title", body: "sentence", tracking: "0%" },
        weights: { display: 700, heading: 600, body: 400 }, hierarchy: "72/36/16",
      },
      shapes: { motif: "Notch", geometry: "Circles", corners: "Sharp", pattern: "Bands", usage: "Signage", supergraphic: "Arc", grid: "12-unit" },
      logoConstruction: {
        shapePsychology: "Precision", clearSpace: "1x", minimumSizes: { digital: "25 px", print: "7 mm" },
        usage: { dark: "Light", light: "Dark", monochrome: "One colour" },
      },
      voice: "Calm and exact.",
      rationale: { palette: "Ink", fonts: "Grotesk", shapes: "Notch", voice: "Exact" },
      model: "test", createdAt: "2026-01-01T00:00:00.000Z",
    },
    kit: {} as ChatBrand["kit"],
    dossier: {} as ChatBrand["dossier"],
    logos: [], collateral: [], socialPosts: [], lockedLogoId: undefined,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function context(id: string, brandId: string) {
  return { params: Promise.resolve({ id, brandId }) };
}

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "brandbook-export-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  resetChatStore();
  const chat: ChatSession = { ...createChat("Serein"), id: CHAT_ID, brands: [brand()] };
  await saveChat(chat);
});

afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  resetChatStore();
  await rm(dir, { recursive: true, force: true });
});

describe("Brand Book PDF route", () => {
  it("rejects malformed ids and unknown chats or brands", async () => {
    expect((await GET(new Request("http://localhost/pdf"), context("bad-id", BRAND_ID))).status).toBe(400);
    expect((await GET(new Request("http://localhost/pdf"), context(CHAT_ID, "bad"))).status).toBe(400);
    expect((await GET(new Request("http://localhost/pdf"), context("chat_missing", BRAND_ID))).status).toBe(404);
    expect((await GET(new Request("http://localhost/pdf"), context(CHAT_ID, "brand_missing"))).status).toBe(404);
  });

  it("returns the print fallback contract when no Playwright browser is available", async () => {
    const response = await GET(new Request("http://localhost/pdf"), context(CHAT_ID, BRAND_ID));
    // Server-side PDF is active only when Playwright and a browser binary exist.
    if (response.status === 501) {
      expect(response.headers.get("content-type")).toContain("application/json");
      const body = (await response.json()) as { fallbackPrintUrl?: string };
      expect(body.fallbackPrintUrl).toBe(`/branding/book/${CHAT_ID}/${BRAND_ID}?autoprint=1`);
    } else {
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(response.headers.get("content-disposition")).toContain("maison-serein-brand-guidelines.pdf");
    }
  }, 30_000);
});

describe("zero-chrome print route", () => {
  it("renders only the Brand Book with print-exact CSS and no app shell", async () => {
    const element = await BrandBookPrintPage({
      params: Promise.resolve({ chatId: CHAT_ID, brandId: BRAND_ID }),
      searchParams: Promise.resolve({ autoprint: "1" }),
    });
    const markup = renderToStaticMarkup(element);
    expect(markup).toContain("Maison Serein");
    expect(markup).toContain("break-after-page");
    expect(markup).toContain("@page { size: A4 landscape; margin: 0; }");
    expect(markup).toContain("print-color-adjust: exact");
    expect(markup).toContain(".brand-book-nav, .brand-book-export { display: none !important; }");
    expect(markup).not.toContain("Brand Forge");
  });
});
