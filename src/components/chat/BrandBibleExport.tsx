"use client";

/** One-click client-ready Brand Bible export: HTML, JSON tokens and a full ZIP. */

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import type { BrandBookAsset, BrandBookExtras } from "@/lib/brandingStudio/export";
import { buildBrandBookHtml, buildBrandBookJson } from "@/lib/brandingStudio/export";
import { buildZip, type ZipFile } from "@/lib/brandingStudio/zip";

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "brand";
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function downloadText(filename: string, value: string, type: string): void {
  downloadBlob(filename, new Blob([value], { type }));
}

export default function BrandBibleExport({ brand }: { brand: ChatBrand }) {
  const kit = brand.kit;
  if (!kit) return null;

  const extras = (): BrandBookExtras => {
    const logos: BrandBookAsset[] = brand.logos
      .filter((logo) => logo.status === "ok" && logo.asset)
      .map((logo) => ({ label: logo.conceptName || logo.label, url: logo.asset!.url, prompt: logo.prompt }));
    const packaging: BrandBookAsset[] = brand.collateral
      .filter((item) => item.status === "ok" && item.asset)
      .map((item) => ({ label: item.label, name: item.kind, url: item.asset!.url, prompt: item.prompt }));
    const social: BrandBookAsset[] = brand.socialPosts
      .filter((post) => post.status === "ok" && post.asset)
      .map((post) => ({ label: post.caption.slice(0, 80) || "Social launch visual", url: post.asset!.url, prompt: post.prompt }));
    const sections = [
      { title: "Market research", body: brand.marketResearch?.differentiation || "" },
      { title: "Voice", body: brand.dna.voice },
      {
        title: "Colour specification",
        body: brand.dna.colors
          .map((color) => `${color.role} ${color.hex} · ${color.usage}`)
          .join("\n"),
      },
      {
        title: "Letter casing",
        body: `${brand.dna.typography.casing.display} · ${brand.dna.typography.casing.heading} · ${brand.dna.typography.casing.body}`,
      },
      {
        title: "Logo construction",
        body: `${brand.dna.logoConstruction.shapePsychology} · ${brand.dna.logoConstruction.clearSpace} · ${brand.dna.logoConstruction.usage.monochrome}`,
      },
    ].filter((section) => section.body.trim());
    return { sections, assets: { logos, packaging, social } };
  };

  const base = `brand-bible-${slugify(kit.profile.name)}`;

  const downloadZip = async (): Promise<void> => {
    const encoder = new TextEncoder();
    const detail = extras();
    const files: ZipFile[] = [
      { name: "brand-bible.html", data: encoder.encode(buildBrandBookHtml(kit, detail)) },
      { name: "brand-tokens.json", data: encoder.encode(buildBrandBookJson(kit, detail)) },
    ];
    const assets = [...(detail.assets?.logos ?? []), ...(detail.assets?.packaging ?? []), ...(detail.assets?.social ?? [])];
    const seen = new Set<string>();
    for (const asset of assets) {
      if (seen.has(asset.url)) continue;
      seen.add(asset.url);
      try {
        const response = await fetch(asset.url);
        if (!response.ok) continue;
        const mime = response.headers.get("content-type") ?? "";
        const extension = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
        const folder = detail.assets?.logos?.includes(asset) ? "logos" : detail.assets?.packaging?.includes(asset) ? "mockups" : "social";
        files.push({
          name: `${folder}/${slugify(asset.label)}-${files.length}.${extension}`,
          data: new Uint8Array(await response.arrayBuffer()),
        });
      } catch {
        // A missing asset never blocks the rest of the export.
      }
    }
    downloadBlob(`${base}.zip`, buildZip(files));
  };

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void downloadZip()}
        className="btn btn-primary px-4 py-2 text-[11px]"
      >
        Download Brand Bible (.ZIP)
      </button>
      <button
        type="button"
        onClick={() => downloadText(`${base}.html`, buildBrandBookHtml(kit, extras()), "text/html")}
        className="btn px-3 py-1.5 text-[10px]"
      >
        HTML
      </button>
      <button
        type="button"
        onClick={() => downloadText(`${base}.json`, buildBrandBookJson(kit, extras()), "application/json")}
        className="btn px-3 py-1.5 text-[10px]"
      >
        JSON
      </button>
    </div>
  );
}
