"use client";

/** Six distinct logo techniques with customise / lock / regenerate / download. */

import { useState } from "react";
import type { ChatBrand, ChatLogo } from "@/lib/brandingStudio/studioTypes";
import { DownloadLink, PromptBox } from "@/components/branding/shared";
import AssetEditBar, { type EditableAsset } from "./AssetEditBar";

type Props = {
  brand: ChatBrand;
  busy: boolean;
  onCustomize: (logoId: string, note: string) => void;
  onLock: (logoId: string) => void;
  onRegenerateSet: () => void;
  expectedLogos?: number;
  selectedId?: string | null;
  activeVersion?: number;
  onSelect?: (id: string | null) => void;
  onVersion?: (index: number) => void;
  onEdit?: (assetId: string, note: string) => void;
  onRetry?: (assetId: string) => void;
  retryingIds?: Record<string, boolean>;
  retryErrors?: Record<string, string>;
  dismissRetryError?: (assetId: string) => void;
};

const CHECKER =
  "linear-gradient(45deg, #e9e9e6 25%, transparent 25%), linear-gradient(-45deg, #e9e9e6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e9e9e6 75%), linear-gradient(-45deg, transparent 75%, #e9e9e6 75%)";

function ScoreBadge({ logo }: { logo: ChatLogo }) {
  const approved = logo.critique.approved;
  return (
    <span
      className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] ${
        approved
          ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
          : "border-amber-400/30 bg-amber-400/10 text-amber-300"
      }`}
      title={approved ? "Approved direction" : "Draft direction"}
    >
      {approved ? "✓" : "•"}
    </span>
  );
}

function LogoCard({
  logo,
  locked,
  busy,
  selected,
  activeVersion,
  onSelect,
  onVersion,
  onEdit,
  onCustomize,
  onRegenerate,
  onLock,
  retrying,
  retryError,
  dismissRetryError,
}: {
  logo: ChatLogo;
  locked: boolean;
  busy: boolean;
  selected: boolean;
  activeVersion: number;
  onSelect: (id: string | null) => void;
  onVersion: (index: number) => void;
  onEdit: (assetId: string, note: string) => void;
  onCustomize: (logoId: string, note: string) => void;
  onRegenerate: (logoId: string) => void;
  onLock: (logoId: string) => void;
  retrying: boolean;
  retryError?: string;
  dismissRetryError: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");

  const submit = () => {
    const clean = note.trim();
    if (clean.length < 3) return;
    onCustomize(logo.id, clean);
    setEditing(false);
    setNote("");
  };

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-xl border bg-panel/60 transition ${
        locked ? "border-lime/45 shadow-[0_0_0_1px_rgba(216,255,79,0.15)]" : "border-line"
      } ${selected ? "ring-1 ring-white/30" : ""}`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-semibold text-chalk">{logo.conceptName}</p>
          <p className="mt-0.5 truncate font-mono text-[8px] uppercase tracking-[0.1em] text-dim">{logo.label}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {locked ? (
            <span className="rounded-full border border-lime/40 bg-lime/15 px-1.5 py-0.5 font-mono text-[8px] text-lime">
              LOCKED
            </span>
          ) : null}
          <ScoreBadge logo={logo} />
        </div>
      </div>

      <div className="relative">
        {logo.asset ? (
          <div
            role="button"
            tabIndex={0}
            onClick={() => onSelect(selected ? null : logo.id)}
            onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect(selected ? null : logo.id); }}
            className="flex aspect-[4/3] cursor-pointer items-center justify-center p-4"
            style={{ backgroundColor: "#f2f1ed", backgroundImage: CHECKER, backgroundSize: "16px 16px", backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0" }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logo.asset.url}
              alt={`${logo.conceptName} — ${logo.label}`}
              className="max-h-full max-w-full object-contain"
              loading="lazy"
            />
          </div>
        ) : (
          <div className="flex aspect-[4/3] flex-col items-center justify-center gap-1 border-b border-line bg-red-500/[0.03] px-4 text-center">
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-red-300">Render failed</span>
            <span className="text-[9px] leading-relaxed text-dim">
              {logo.note ?? "This direction couldn't be rendered. Nothing placeholder was shown."}
            </span>
            {logo.retryable ? (
              <button type="button" className="btn mt-2 px-2 py-1 text-[9px]" onClick={() => onRegenerate(logo.id)} disabled={busy || retrying}>
                {retrying ? "Retrying…" : "Retry"}
              </button>
            ) : null}
          </div>
        )}
        {logo.versions.length > 1 ? (
          <span className="absolute left-2 top-2 rounded-full bg-black/70 px-1.5 py-0.5 font-mono text-[8px] text-fog">
            v{logo.versions.length}
          </span>
        ) : null}
        {retrying ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-canvas/85">
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-chalk" />
            <span className="text-[9px] text-fog">Retrying this direction…</span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col px-3 py-2">
        <p className="text-[10px] leading-relaxed text-fog">{logo.rationale}</p>
        <details className="mt-1.5">
          <summary className="cursor-pointer font-mono text-[8px] uppercase tracking-[0.12em] text-dim">
            Construction
          </summary>
          <div className="mt-1.5 space-y-1 text-[9px] leading-relaxed text-dim">
            <p><span className="text-fog">Silhouette — </span>{logo.concept.silhouette}</p>
            <p><span className="text-fog">Negative space — </span>{logo.concept.negativeSpace}</p>
            <p><span className="text-fog">Colour plan — </span>{logo.concept.colorPlan}</p>
          </div>
        </details>

        {editing ? (
          <div className="mt-2">
            <textarea
              autoFocus
              className="field min-h-[64px] resize-y text-[10px] leading-relaxed"
              value={note}
              maxLength={600}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
                if (event.key === "Escape") setEditing(false);
              }}
              placeholder="Describe the geometry change: merge the stems, erase the notch, bolder weight, rounder corners…"
              aria-label={`Customise ${logo.conceptName}`}
            />
            <div className="mt-1.5 flex items-center justify-end gap-1.5">
              <button type="button" className="btn px-2 py-1 text-[9px]" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary px-2 py-1 text-[9px]"
                onClick={submit}
                disabled={busy || note.trim().length < 3}
              >
                Apply
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-auto flex flex-wrap gap-1.5 pt-2.5">
          <button
            type="button"
            className="btn px-2 py-1 text-[9px]"
            onClick={() => setEditing((value) => !value)}
            disabled={busy || !logo.asset}
          >
            Customize
          </button>
          <button
            type="button"
            className={`btn px-2 py-1 text-[9px] ${locked ? "border-lime/40 bg-lime/10 text-lime" : ""}`}
            onClick={() => onLock(logo.id)}
            disabled={busy || !logo.asset || locked}
          >
            {locked ? "Locked" : "Lock"}
          </button>
          <button
            type="button"
            className="btn px-2 py-1 text-[9px]"
            onClick={() => onRegenerate(logo.id)}
            disabled={busy || retrying}
          >
            {retrying ? "Retrying…" : "Regenerate"}
          </button>
          {logo.asset ? <DownloadLink asset={logo.asset} className="px-2 py-1 text-[9px]" /> : null}
        </div>
        {retryError ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-[9px] leading-relaxed text-red-300">
            <span className="min-w-0 flex-1">{retryError}</span>
            <button type="button" className="shrink-0 text-dim hover:text-chalk" onClick={dismissRetryError} aria-label="Dismiss retry error">✕</button>
          </p>
        ) : null}

        {logo.versions.length > 0 ? (
          <details className="mt-2 border-t border-line/60 pt-1.5">
            <summary className="cursor-pointer font-mono text-[8px] uppercase tracking-[0.12em] text-dim">
              Version history ({logo.versions.length})
            </summary>
            <ol className="mt-1.5 space-y-1">
              {logo.versions.map((version, index) => (
                <li key={version.id} className="flex items-center gap-2 text-[9px] text-dim">
                  <span className="font-mono text-lime/70">v{index + 1}</span>
                  <span className={`h-1 w-1 rounded-full ${version.status === "ok" ? "bg-emerald-400" : "bg-red-400"}`} />
                  <span className="min-w-0 flex-1 truncate" title={version.note}>{version.note}</span>
                </li>
              ))}
            </ol>
          </details>
        ) : null}

        {selected ? (
          <AssetEditBar
            item={{
              id: logo.id,
              title: logo.conceptName,
              asset: logo.asset,
              kind: "logo",
              versions: logo.versions.map((version) => ({ id: version.id, note: version.note, asset: version.asset })),
            }}
            busy={busy}
            activeVersion={Math.min(activeVersion, Math.max(0, logo.versions.length - 1))}
            onClose={() => onSelect(null)}
            onVersion={onVersion}
            onApply={(note) => onEdit(logo.id, note)}
          />
        ) : null}

        <PromptBox prompt={logo.prompt} label="Image direction" />
      </div>
    </article>
  );
}

export default function LogoGrid({ brand, busy, onCustomize, onLock, onRegenerateSet, expectedLogos, selectedId, activeVersion = 0, onSelect = () => undefined, onVersion = () => undefined, onEdit = () => undefined, onRetry = () => undefined, retryingIds = {}, retryErrors = {}, dismissRetryError = () => undefined }: Props) {
  const logos = Array.isArray(brand.logos) ? brand.logos : [];
  const ok = logos.filter((logo) => logo.status === "ok").length;
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-dim">Logo craft</h3>
          <p className="mt-0.5 text-[10px] text-dim">
            {expectedLogos ?? logos.length} distinct directions · {ok}/{expectedLogos ?? logos.length} ready
          </p>
        </div>
        <button type="button" className="btn px-2.5 py-1 text-[10px]" onClick={onRegenerateSet} disabled={busy}>
          Regenerate all
        </button>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {logos.map((logo) => (
          <LogoCard
            key={logo.id}
            logo={logo}
            locked={brand.lockedLogoId === logo.id}
            busy={busy}
            selected={selectedId === logo.id}
            activeVersion={activeVersion}
            onSelect={onSelect}
            onVersion={onVersion}
            onEdit={onEdit}
            onCustomize={onCustomize}
            onRegenerate={onRetry}
            onLock={onLock}
            retrying={Boolean(retryingIds[logo.id])}
            retryError={retryErrors[logo.id]}
            dismissRetryError={() => dismissRetryError(logo.id)}
          />
        ))}
        {busy && Array.from({ length: Math.max(0, (expectedLogos ?? 0) - logos.length) }, (_, index) => (
          <div key={`skeleton-${index}`} className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02]">
            <div className="h-16 w-16 animate-pulse rounded-lg bg-white/[0.06]" />
            <p className="text-[10px] text-dim">Crafting Logo {logos.length + index + 1} of {expectedLogos}...</p>
          </div>
        ))}
      </div>
    </section>
  );
}
