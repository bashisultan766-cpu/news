import { describe, expect, it } from "vitest";
import type { BrandKit } from "@/lib/brandingStudio/types";
import { buildBrandBookHtml, buildBrandBookJson } from "@/lib/brandingStudio/export";

const kit: BrandKit = {
  id: "kit_export1",
  profile: {
    name: "Aurora <Field>",
    industry: "Outdoor apparel",
    audience: "Urban hikers",
    vibe: "Bold Tech",
    colors: "#101820",
    description: "Technical outerwear for city-to-trail commutes.",
  },
  taglines: ["One", "Two", "Three", "Four", "Five"],
  palette: [
    { role: "Primary", hex: "#101820", name: "Midnight", usage: "Buttons only" },
    { role: "Secondary", hex: "#253B4A", name: "Slate", usage: "Panels" },
    { role: "Accent", hex: "#35D0BA", name: "Aurora", usage: "CTAs" },
    { role: "Background", hex: "#F2F5F8", name: "Paper", usage: "Backgrounds" },
    { role: "Dark", hex: "#0B0F14", name: "Ink", usage: "Copy" },
    { role: "Highlight", hex: "#FFB347", name: "Ember", usage: "Badges" },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "Geometric + neutral" },
  voice: "Confident, practical and never shouty.",
  strategy: {
    positioning: "Technical commuter outerwear.",
    story: "Built for the journey between street and summit.",
    audience: "City hikers.",
    pillars: ["Utility", "Weather", "Quiet confidence"],
  },
  shapes: {
    motif: "Aurora arc",
    geometry: "Soft circles",
    corners: "12px radius",
    pattern: "Wide diagonals",
    usage: "Headers and packaging only.",
  },
  model: "test-model",
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("brand book export", () => {
  it("produces self-contained printable HTML with all kit fields", () => {
    const html = buildBrandBookHtml(kit, { notes: "Print at 100%.", sections: [{ title: "Usage", body: "Keep margins wide." }] });
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("@media print");
    expect(html).toContain("Space Grotesk");
    expect(html).toContain("Manrope");
    expect(html).toContain("Inter");
    expect(html).toContain("Buttons only");
    expect(html).toContain("Technical commuter outerwear.");
    expect(html).toContain("Aurora arc");
    expect(html).toContain("Print at 100%.");

    for (const needle of ["http://", "https://", "<link", "@import", "url(", "CLOUDFLARE", "GEMINI_API_KEY"]) {
      expect(html).not.toContain(needle);
    }
  });

  it("escapes model-provided text instead of emitting markup", () => {
    const hostile: BrandKit = {
      ...kit,
      taglines: ['<script>alert("x")</script>', ...kit.taglines.slice(1)],
    };
    const html = buildBrandBookHtml(hostile);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Aurora &lt;Field&gt;");
  });

  it("produces a portable token JSON with no external references", () => {
    const tokens = JSON.parse(buildBrandBookJson(kit, { notes: "Internal draft." })) as Record<string, unknown>;
    expect(tokens).toMatchObject({
      meta: { kitId: kit.id, model: "test-model" },
      typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter" },
      notes: "Internal draft.",
    });
    expect((tokens.palette as unknown[])[0]).toMatchObject({
      role: "Primary", hex: "#101820", usage: "Buttons only",
    });
    expect(tokens.palette).toHaveLength(6);
    expect((tokens.taglines as string[])).toHaveLength(5);
    expect(JSON.stringify(tokens)).not.toContain("http://");
    expect(JSON.stringify(tokens)).not.toContain("https://");
  });
});
