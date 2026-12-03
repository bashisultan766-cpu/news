/**
 * Pure, client-safe brand book exports.
 *
 * No DOM, no Node modules, no network. The HTML is a single self-contained,
 * printable document with inline CSS and no external references; the JSON is a
 * portable token bundle. All interpolated user/model text is escaped.
 */

import { colorValues, wcagNote } from "./color";
import type { BrandKit } from "./types";

export type BrandBookAsset = {
  label: string;
  url: string;
  prompt?: string;
  name?: string;
};

export type BrandBookExtras = {
  notes?: string;
  sections?: { title: string; body: string }[];
  assets?: {
    logos?: BrandBookAsset[];
    packaging?: BrandBookAsset[];
    social?: BrandBookAsset[];
  };
};

const HEX = /^#[0-9a-f]{6}$/i;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape text used inside a CSS declaration without allowing new rules. */
function cssText(value: string): string {
  return escapeHtml(value.replace(/[;{}]/g, " ").replace(/\s+/g, " ").trim());
}

function safeHex(value: string, fallback: string): string {
  return HEX.test(value) ? value.toUpperCase() : fallback;
}

function list(items: string[]): string {
  if (items.length === 0) return '<p class="muted">None supplied.</p>';
  return `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function rows(entries: [string, string][]): string {
  return `<dl>${entries
    .filter(([, value]) => Boolean(value))
    .map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`)
    .join("")}</dl>`;
}

/** Self-contained printable HTML for a brand kit. */
export function buildBrandBookHtml(kit: BrandKit, extras: BrandBookExtras = {}): string {
  const bg = safeHex(
    kit.palette.find((color) => color.role === "Background")?.hex ?? "",
    "#FFFFFF",
  );
  const dark = safeHex(
    kit.palette.find((color) => color.role === "Dark")?.hex ?? "",
    "#111111",
  );
  const primary = safeHex(
    kit.palette.find((color) => color.role === "Primary")?.hex ?? "",
    "#3355AA",
  );
  const fontDisplay = cssText(kit.fonts.display || "system-ui");
  const fontHeading = cssText(kit.fonts.heading || "system-ui");
  const fontBody = cssText(kit.fonts.body || "system-ui");

  const swatches = kit.palette.map((color) => {
    const hex = safeHex(color.hex, "#888888");
    const values = colorValues(hex) ?? { rgb: { r: 0, g: 0, b: 0 }, cmyk: { c: 0, m: 0, y: 0, k: 100 } };
    const rgb = color.rgb ?? values.rgb;
    const cmyk = color.cmyk ?? values.cmyk;
    const contrast = color.contrast || wcagNote(hex, bg);
    const psychology = color.psychology || `${color.role} establishes a calm, confident tone.`;
    return [
      '<div class="swatch">',
      `<div class="chip" style="background-color:${hex}"></div>`,
      `<div class="swatch-copy"><strong>${escapeHtml(color.role)} · ${escapeHtml(color.name)}</strong>`,
      `<code>${hex}</code><p>${escapeHtml(color.usage)}</p>`,
      `<p class="mono">RGB ${rgb.r}, ${rgb.g}, ${rgb.b} · CMYK ${cmyk.c}/${cmyk.m}/${cmyk.y}/${cmyk.k}</p>`,
      `<p class="mono">${escapeHtml(contrast)}</p><p>${escapeHtml(psychology)}</p></div>`,
      "</div>",
    ].join("");
  }).join("");

  const strategy = kit.strategy
    ? `<section><h2>Strategy</h2>${rows([
        ["Positioning", kit.strategy.positioning],
        ["Story", kit.strategy.story],
        ["Audience", kit.strategy.audience],
      ])}<h3>Pillars</h3>${list(kit.strategy.pillars)}</section>`
    : "";

  const shapes = kit.shapes
    ? `<section><h2>Shape language</h2>${rows([
        ["Motif", kit.shapes.motif],
        ["Geometry", kit.shapes.geometry],
        ["Corners", kit.shapes.corners],
        ["Pattern", kit.shapes.pattern],
        ["Usage", kit.shapes.usage],
      ])}</section>`
    : "";

  const typographyRules = kit.typographyRules
    ? `<section><h2>Typography & casing</h2>${rows([
        ["Display casing", kit.typographyRules.displayCase],
        ["Heading casing", kit.typographyRules.headingCase],
        ["Body casing", kit.typographyRules.bodyCase],
        ["Tracking", kit.typographyRules.tracking],
        ["Weights", `Display ${kit.typographyRules.weights.display} · Heading ${kit.typographyRules.weights.heading} · Body ${kit.typographyRules.weights.body}`],
        ["Hierarchy", kit.typographyRules.hierarchy],
      ])}</section>`
    : "";

  const logoSpecs = kit.logoSpecs
    ? `<section><h2>Logo construction</h2>${rows([
        ["Shape psychology", kit.logoSpecs.shapePsychology],
        ["Clear space", kit.logoSpecs.clearSpace],
        ["Minimum digital", kit.logoSpecs.minimumSizes.digital],
        ["Minimum print", kit.logoSpecs.minimumSizes.print],
        ["Dark surfaces", kit.logoSpecs.usage.dark],
        ["Light surfaces", kit.logoSpecs.usage.light],
        ["Monochrome", kit.logoSpecs.usage.monochrome],
      ])}</section>`
    : "";

  const assetGroups: [string, BrandBookAsset[] | undefined][] = [
    ["Logo suite", extras.assets?.logos],
    ["Packaging & real-world mockups", extras.assets?.packaging],
    ["Social launch kit", extras.assets?.social],
  ];
  const assetSections = assetGroups
    .filter(([, items]) => Boolean(items?.length))
    .map(([title, items]) =>
      `<section><h2>${escapeHtml(title)}</h2><div class="grid">${items!.map((asset) =>
        `<div class="card"><img src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.label)}" style="width:100%;height:auto;border-radius:4px">` +
        `<p><strong>${escapeHtml(asset.label)}</strong></p>${asset.prompt ? `<p class="muted">${escapeHtml(asset.prompt.slice(0, 260))}</p>` : ""}</div>`,
      ).join("")}</div></section>`,
    )
    .join("");

  const sections = (extras.sections ?? [])
    .filter((section) => section && (section.title || section.body))
    .map((section) => `<section><h2>${escapeHtml(section.title)}</h2><p>${escapeHtml(section.body)}</p></section>`)
    .join("");

  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(kit.profile.name)} — Brand Book</title>`,
    "<style>",
    `*{box-sizing:border-box}body{margin:0;background:${bg};color:${dark};font-family:${fontBody},system-ui,sans-serif;line-height:1.5}`,
    `main{max-width:860px;margin:0 auto;padding:48px 32px}h1{font-family:${fontDisplay},system-ui,sans-serif;font-size:46px;margin:0 0 8px}`,
    `h2{font-family:${fontHeading},system-ui,sans-serif;font-size:22px;margin:36px 0 12px;border-bottom:1px solid ${primary};padding-bottom:6px}`,
    "h3{font-size:15px;margin:16px 0 6px}p{margin:6px 0}.muted{opacity:.65}code{font-size:13px}.mono{font-family:ui-monospace,monospace;font-size:12px;opacity:.8}",
    "header{border-bottom:2px solid " + primary + ";padding-bottom:20px}dl{display:grid;grid-template-columns:130px 1fr;gap:6px 12px;margin:8px 0}",
    "dt{font-weight:700}dd{margin:0}ul{margin:8px 0;padding-left:20px}.swatch{display:flex;gap:14px;align-items:flex-start;margin:12px 0}",
    ".chip{width:54px;height:54px;flex:0 0 54px;border:1px solid rgba(0,0,0,.18);border-radius:6px}",
    ".grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.card{border:1px solid rgba(0,0,0,.15);border-radius:6px;padding:14px}",
    ".sample{font-size:38px;line-height:1}.tagline{font-family:" + fontHeading + ",system-ui,sans-serif;font-size:19px;margin:8px 0}",
    "footer{margin-top:48px;border-top:1px solid rgba(0,0,0,.2);padding-top:12px;font-size:12px;opacity:.7}",
    "@media print{body{background:#fff}main{padding:0;max-width:none}h2{break-after:avoid}section,.swatch,.card{break-inside:avoid}}",
    "</style></head><body><main>",
    `<header><h1>${escapeHtml(kit.profile.name)}</h1><p>${escapeHtml(kit.profile.industry)} · ${escapeHtml(kit.profile.vibe)}</p>`,
    `<p class="muted">${escapeHtml(kit.profile.description)}</p></header>`,
    "<section><h2>Taglines</h2>",
    kit.taglines.map((tagline) => `<p class="tagline">${escapeHtml(tagline)}</p>`).join(""),
    "</section>",
    `<section><h2>Voice</h2><p>${escapeHtml(kit.voice)}</p></section>`,
    strategy,
    `<section><h2>Palette</h2>${swatches}</section>`,
    "<section><h2>Typography</h2><div class=\"grid\">",
    `<div class="card"><span class="muted">Display</span><div class="sample" style="font-family:${fontDisplay},system-ui,sans-serif">Aa</div><strong>${escapeHtml(kit.fonts.display)}</strong></div>`,
    `<div class="card"><span class="muted">Heading</span><div class="sample" style="font-family:${fontHeading},system-ui,sans-serif">Aa</div><strong>${escapeHtml(kit.fonts.heading)}</strong></div>`,
    `<div class="card"><span class="muted">Body</span><div class="sample" style="font-family:${fontBody},system-ui,sans-serif">Aa</div><strong>${escapeHtml(kit.fonts.body)}</strong></div>`,
    "</div>",
    kit.fonts.note ? `<p class="muted">${escapeHtml(kit.fonts.note)}</p>` : "",
    "</section>",
    typographyRules,
    shapes,
    logoSpecs,
    assetSections,
    sections,
    extras.notes ? `<section><h2>Notes</h2><p>${escapeHtml(extras.notes)}</p></section>` : "",
    `<footer>${escapeHtml(kit.profile.name)} · Brand book · ${escapeHtml(kit.createdAt)} · ${escapeHtml(kit.model)}</footer>`,
    "</main></body></html>",
  ].join("");
}

/** Portable token bundle: no paths, credentials or external references. */
export function buildBrandBookJson(kit: BrandKit, extras: BrandBookExtras = {}): string {
  const tokens = {
    meta: {
      kitId: kit.id,
      generatedAt: kit.createdAt,
      model: kit.model,
    },
    identity: {
      name: kit.profile.name,
      industry: kit.profile.industry,
      audience: kit.profile.audience,
      vibe: kit.profile.vibe,
      colors: kit.profile.colors,
      description: kit.profile.description,
    },
    taglines: [...kit.taglines],
    voice: kit.voice,
    strategy: kit.strategy
      ? {
          positioning: kit.strategy.positioning,
          story: kit.strategy.story,
          audience: kit.strategy.audience,
          pillars: [...kit.strategy.pillars],
        }
      : null,
    palette: kit.palette.map((color) => ({
      role: color.role,
      name: color.name,
      hex: safeHex(color.hex, "#888888"),
      rgb: color.rgb,
      cmyk: color.cmyk,
      psychology: color.psychology,
      contrast: color.contrast,
      usage: color.usage,
    })),
    typography: {
      display: kit.fonts.display,
      heading: kit.fonts.heading,
      body: kit.fonts.body,
      note: kit.fonts.note,
      rules: kit.typographyRules ?? null,
    },
    logoConstruction: kit.logoSpecs ?? null,
    assets: extras.assets ?? null,
    shapes: kit.shapes
      ? {
          motif: kit.shapes.motif,
          geometry: kit.shapes.geometry,
          corners: kit.shapes.corners,
          pattern: kit.shapes.pattern,
          usage: kit.shapes.usage,
        }
      : null,
    ...(extras.notes ? { notes: extras.notes } : {}),
    ...(extras.sections?.length
      ? { sections: extras.sections.map((section) => ({ title: section.title, body: section.body })) }
      : {}),
  };
  return JSON.stringify(tokens, null, 2);
}
