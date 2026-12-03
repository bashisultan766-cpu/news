"use client";

/** Right-hand Brand Bible canvas: strategy, logos, colour/type and mockups. */

import { useState } from "react";
import type { AspectRatio, GeneratedAsset } from "@/lib/brandingStudio/types";
import type { ChatBrand, ChatSession } from "@/lib/brandingStudio/studioTypes";
import { colorValues } from "@/lib/brandingStudio/color";
import { workflowCounts, workflowOf } from "@/lib/brandingStudio/workflow";
import { CopyButton, DownloadLink } from "@/components/branding/shared";
import BrandBibleExport from "./BrandBibleExport";
import BrandDnaCard from "./BrandDnaCard";
import ResearchCard from "./ResearchCard";
import LogoGrid from "./LogoGrid";
import CollateralGrid from "./CollateralGrid";
import SocialStudio from "./SocialStudio";
import BrandBookView from "@/components/brandBook/BrandBookView";
import ExportBrandBookButton from "@/components/brandBook/ExportBrandBookButton";

type Props = {
  chat: ChatSession;
  brand: ChatBrand | null;
  busy: boolean;
  progress: { percent: number; label: string; completedLogos: number; totalLogos: number } | null;
  onSelectBrand: (id: string) => void;
  onCustomize: (logoId: string, note: string) => void;
  onLockLogo: (logoId: string) => void;
  onRegenerateSet: () => void;
  onSocial: (ratios: AspectRatio[]) => void;
  selectedAssetId: string | null;
  activeVersion: number;
  onSelectAsset: (id: string | null) => void;
  onVersion: (index: number) => void;
  onEditAsset: (assetId: string, kind: "logo" | "collateral" | "post", note: string) => void;
  onRetryAsset: (brandId: string, kind: "logo" | "collateral", assetId: string) => void;
  onApproval: (action: "confirm-name" | "approve-logo-generation" | "approve-master-logo" | "approve-full-branding", message: string) => void;
  retryingIds: Record<string, boolean>;
  retryErrors: Record<string, string>;
  dismissRetryError: (assetId: string) => void;
};

type TabId = "identity" | "colour" | "mockups" | "brandBook";

const TABS: { id: TabId; label: string }[] = [
  { id: "identity", label: "Identity & Logos" },
  { id: "colour", label: "Color & Typography" },
  { id: "mockups", label: "Packaging & Mockups" },
  { id: "brandBook", label: "Brand Book" },
];

function EmptyCanvas() {
  return (
    <div className="mx-auto flex h-full max-w-sm flex-col items-center justify-center px-6 text-center">
      <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl border border-lime/25 bg-lime/[0.06] text-[16px] text-lime">◇</div>
      <h2 className="text-[15px] font-semibold text-chalk">Your Brand Bible starts here.</h2>
      <p className="mt-2 text-[12px] leading-relaxed text-dim">
        Describe your brand in the conversation. Strategy, marks, colours, typography and mockups will land on this canvas.
      </p>
    </div>
  );
}

function findAsset(brand: ChatBrand, id: string | null): GeneratedAsset | null {
  if (!id) return null;
  for (const logo of brand.logos) {
    if (logo.id === id) return logo.asset;
    for (const version of logo.versions ?? []) if (version.id === id) return version.asset;
  }
  for (const item of brand.collateral) {
    if (item.id === id) return item.asset;
    for (const version of item.versions ?? []) if (version.id === id) return version.asset;
  }
  for (const post of brand.socialPosts) if (post.id === id) return post.asset;
  return null;
}

export default function BrandWorkspace({
  chat,
  brand,
  busy,
  progress,
  onSelectBrand,
  onCustomize,
  onLockLogo,
  onRegenerateSet,
  onSocial,
  selectedAssetId,
  activeVersion,
  onSelectAsset,
  onVersion,
  onEditAsset,
  onRetryAsset,
  onApproval,
  retryingIds,
  retryErrors,
  dismissRetryError,
}: Props) {
  const [tab, setTab] = useState<TabId>("identity");
  const [lightbox, setLightbox] = useState<string | null>(null);
  const locked = brand ? brand.logos.find((logo) => logo.id === brand.lockedLogoId) ?? null : null;
  const lightboxAsset = brand ? findAsset(brand, lightbox) : null;

  return (
    <section className="flex h-full min-h-0 flex-col border-l border-white/[0.08] bg-[rgba(9,10,15,0.55)]">
      {busy && progress ? (
        <div className="shrink-0 border-b border-white/[0.08] px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="text-fog">{progress.label}</span>
            <span className="mono-code text-lime">{progress.percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full bg-gradient-to-r from-lime to-emerald-400 transition-all duration-500" style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }} />
          </div>
          {progress.totalLogos > 0 ? (
            <p className="mono-code mt-1.5 text-dim">{progress.completedLogos} of {progress.totalLogos} logo lanes ready</p>
          ) : null}
        </div>
      ) : null}

      <div className="shrink-0 border-b border-white/[0.08] px-4 py-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="label">Brand Bible · live canvas</p>
            <p className="mt-1 truncate text-[13px] font-semibold text-chalk">{brand ? brand.profile.name : "Getting started"}</p>
          </div>
          {brand ? (
            <span className="mono-code rounded-full border border-white/10 bg-white/[0.04] px-2 py-1 text-dim">
              {brand.logos.filter((logo) => logo.status === "ok").length}/6 marks
            </span>
          ) : null}
        </div>

        {brand ? (() => {
          const workflow = workflowOf(brand);
          const counts = workflowCounts(workflow);
          const canApprove = {
            logo: workflow.stage === "LOGO_PERMISSION_PENDING",
            master: workflow.stage === "LOGO_APPROVAL_PENDING",
            full: workflow.stage === "FULL_BRANDING_PERMISSION_PENDING",
          };
          return (
            <div className="mt-3 rounded-xl border border-white/[0.08] bg-black/20 px-2.5 py-2" data-stage={workflow.stage}>
              <div className="flex items-center justify-between gap-2">
                <p className="label">Approval workflow</p>
                <span className="mono-code text-[9px] text-lime">{workflow.stage.replaceAll("_", " ")}</span>
              </div>
              <div className="mono-code mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9px] text-dim">
                <span>{counts.completed} done</span>
                <span>{counts.active} active</span>
                <span>{counts.retrying} retrying</span>
                <span className={counts.failed ? "text-red-300" : ""}>{counts.failed} failed</span>
                <span>{counts.approved} approved</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full bg-sky-300/70" style={{ width: `${Math.min(100, counts.percent)}%` }} />
              </div>
              {canApprove.logo || canApprove.master || canApprove.full ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {canApprove.logo ? (
                    <button type="button" disabled={busy} onClick={() => onApproval("approve-logo-generation", "Yes, proceed with six logo concepts.")} className="btn px-2 py-1 text-[9px]">Approve 6 concepts</button>
                  ) : null}
                  {canApprove.master ? (
                    <button type="button" disabled={busy} onClick={() => onApproval("approve-master-logo", "Yes, lock this as my master identity.")} className="btn px-2 py-1 text-[9px]">Lock master identity</button>
                  ) : null}
                  {canApprove.full ? (
                    <button type="button" disabled={busy} onClick={() => onApproval("approve-full-branding", "Yes, proceed with the full brand identity.")} className="btn px-2 py-1 text-[9px]">Approve full branding</button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })() : null}

        {chat.brands.length > 1 ? (
          <div className="studio-rail mt-3 flex gap-1.5 overflow-x-auto">
            {chat.brands.map((item) => {
              const active = item.id === brand?.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectBrand(item.id)}
                  disabled={busy}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] transition ${active ? "border-lime/40 bg-lime/10 font-semibold text-lime" : "border-white/10 text-fog hover:text-chalk"}`}
                >
                  {item.profile.name}
                </button>
              );
            })}
          </div>
        ) : null}

        {brand?.kit ? (
          <div className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-2.5">
            <p className="label mb-1.5">Export full Brand Bible</p>
            <BrandBibleExport brand={brand} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <ExportBrandBookButton chatId={chat.id} brand={brand} />
            </div>
          </div>
        ) : null}

        {brand && locked?.asset ? (
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-lime/25 bg-lime/[0.05] px-2.5 py-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={locked.asset.url} alt={`${locked.conceptName} mark`} className="h-8 w-8 rounded-lg bg-[#f2f1ed] object-contain p-0.5" />
            <div className="min-w-0">
              <p className="truncate text-[11px] font-medium text-chalk">Official mark · {locked.conceptName}</p>
              <p className="text-[10px] text-dim">Your campaigns use this direction.</p>
            </div>
          </div>
        ) : null}
      </div>

      {brand ? (
        <>
          <nav aria-label="Brand Bible sections" className="studio-rail flex shrink-0 gap-1 overflow-x-auto border-b border-white/[0.08] px-3 py-2">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold transition ${tab === item.id ? "bg-white/[0.09] text-chalk glow-lime" : "text-dim hover:text-chalk"}`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="studio-rail min-h-0 flex-1 overflow-y-auto px-4 py-5">
            <div className="space-y-5 studio-enter">
              {tab === "identity" ? (
                <>
                  {brand.marketResearch ? <ResearchCard brand={brand} /> : null}
                  <BrandDnaCard brand={brand} />
                  <div className="glass-panel p-4">
                    <p className="label">Logo construction</p>
                    <p className="text-[11px] leading-relaxed text-fog">{brand.dna.logoConstruction.shapePsychology}</p>
                    <div className="mono-code mt-2 flex flex-wrap gap-x-4 gap-y-1 text-dim">
                      <span>Clear space: {brand.dna.logoConstruction.clearSpace}</span>
                      <span>Digital: {brand.dna.logoConstruction.minimumSizes.digital}</span>
                      <span>Print: {brand.dna.logoConstruction.minimumSizes.print}</span>
                    </div>
                  </div>
                  <LogoGrid
                    brand={brand}
                    busy={busy}
                    onCustomize={onCustomize}
                    onLock={onLockLogo}
                    onRegenerateSet={onRegenerateSet}
                    expectedLogos={progress?.totalLogos}
                    selectedId={selectedAssetId}
                    activeVersion={activeVersion}
                    onSelect={(id) => { onSelectAsset(id); if (id) setLightbox(id); }}
                    onVersion={onVersion}
                    onEdit={(assetId, note) => onEditAsset(assetId, "logo", note)}
                    retryingIds={retryingIds}
                    retryErrors={retryErrors}
                    onRetry={(assetId) => onRetryAsset(brand.id, "logo", assetId)}
                    dismissRetryError={dismissRetryError}
                  />
                </>
              ) : null}

              {tab === "colour" ? (
                <>
                  <p className="label">Palette · {brand.dna.colorUsage.primaryShare} / {brand.dna.colorUsage.secondaryShare} / {brand.dna.colorUsage.accentShare}</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {brand.dna.colors.map((color) => {
                      const values = colorValues(color.hex) ?? { rgb: { r: 0, g: 0, b: 0 }, cmyk: { c: 0, m: 0, y: 0, k: 100 } };
                      const rgb = `rgb(${values.rgb.r}, ${values.rgb.g}, ${values.rgb.b})`;
                      const cmyk = `cmyk(${values.cmyk.c}%, ${values.cmyk.m}%, ${values.cmyk.y}%, ${values.cmyk.k}%)`;
                      return (
                        <div key={`${color.role}-${color.hex}`} className="glass-panel overflow-hidden">
                          <div className="h-14 w-full" style={{ backgroundColor: color.hex }} aria-hidden="true" />
                          <div className="p-3">
                            <p className="text-[11px] font-semibold text-chalk">{color.role} · {color.name}</p>
                            <p className="mt-1 text-[10px] leading-relaxed text-fog">{color.usage}</p>
                            <div className="mono-code mt-2 flex flex-wrap gap-1.5">
                              <CopyButton value={color.hex} label={color.hex} />
                              <CopyButton value={rgb} label="RGB" />
                              <CopyButton value={cmyk} label="CMYK" />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="glass-panel mt-4 p-4">
                    <p className="label">Typography specimen</p>
                    <p className="text-[36px] leading-tight text-chalk" style={{ fontFamily: `"${brand.dna.typography.display}", sans-serif` }}>
                      Aa Bb Cc
                    </p>
                    <p className="mt-1 text-[12px] text-fog" style={{ fontFamily: `"${brand.dna.typography.heading}", sans-serif` }}>
                      {brand.profile.name} · {brand.dna.typography.casing.heading}
                    </p>
                    <p className="mt-2 text-[11px] leading-relaxed text-fog" style={{ fontFamily: `"${brand.dna.typography.body}", sans-serif` }}>
                      The quick brown fox jumps over the lazy dog. {brand.dna.typography.casing.body}
                    </p>
                    <div className="mono-code mt-3 flex flex-wrap gap-x-4 gap-y-1 text-dim">
                      <span>Display · {brand.dna.typography.casing.display}</span>
                      <span>Tracking · {brand.dna.typography.casing.tracking}</span>
                      <span>Weights · {brand.dna.typography.weights.display}/{brand.dna.typography.weights.heading}/{brand.dna.typography.weights.body}</span>
                    </div>
                    <p className="mt-2 text-[10px] leading-relaxed text-dim">{brand.dna.typography.hierarchy}</p>
                  </div>
                </>
              ) : null}

              {tab === "mockups" ? (
                <>
                  <CollateralGrid
                    brand={brand}
                    busy={busy}
                    selectedId={selectedAssetId}
                    activeVersion={activeVersion}
                    onSelect={(id) => { onSelectAsset(id); if (id) setLightbox(id); }}
                    onVersion={onVersion}
                    onEdit={(assetId, note) => onEditAsset(assetId, "collateral", note)}
                    onRetry={(assetId) => onRetryAsset(brand.id, "collateral", assetId)}
                    retryingIds={retryingIds}
                    retryErrors={retryErrors}
                    dismissRetryError={dismissRetryError}
                  />
                  <SocialStudio brand={brand} busy={busy} onGenerate={onSocial} />
                </>
              ) : null}

              {tab === "brandBook" ? <BrandBookView brand={brand} chatId={chat.id} /> : null}
            </div>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1"><EmptyCanvas /></div>
      )}

      {lightboxAsset ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={() => setLightbox(null)} aria-label="Close preview" />
          <div className="glass-panel relative z-10 w-full max-w-3xl overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightboxAsset.url} alt="Asset preview" className="max-h-[70vh] w-full object-contain" />
            <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-3">
              <p className="truncate text-[11px] text-fog">{lightboxAsset.label ?? "Generated asset"}</p>
              <div className="flex items-center gap-2">
                <DownloadLink asset={lightboxAsset} className="px-3 py-1.5 text-[10px]" />
                <button type="button" className="btn px-3 py-1.5 text-[10px]" onClick={() => setLightbox(null)}>Close</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
