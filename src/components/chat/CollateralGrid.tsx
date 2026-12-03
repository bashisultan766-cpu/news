"use client";

import type { ChatBrand, CollateralAsset } from "@/lib/brandingStudio/studioTypes";
import { DownloadLink } from "@/components/branding/shared";
import AssetEditBar, { type EditableAsset } from "./AssetEditBar";

type Props = {
  brand: ChatBrand;
  busy: boolean;
  selectedId: string | null;
  activeVersion: number;
  onSelect: (id: string | null) => void;
  onVersion: (index: number) => void;
  onEdit: (assetId: string, note: string) => void;
  onRetry: (assetId: string) => void;
  retryingIds: Record<string, boolean>;
  retryErrors: Record<string, string>;
  dismissRetryError: (assetId: string) => void;
};

function toEditable(item: CollateralAsset): EditableAsset {
  return {
    id: item.id,
    title: item.label,
    asset: item.asset,
    kind: "collateral",
    versions: item.versions.map((version) => ({ id: version.id, note: version.note, asset: version.asset })),
  };
}

export default function CollateralGrid({ brand, busy, selectedId, activeVersion, onSelect, onVersion, onEdit, onRetry, retryingIds, retryErrors, dismissRetryError }: Props) {
  const items = Array.isArray(brand.collateral) ? brand.collateral : [];
  const ok = items.filter((item) => item.status === "ok").length;

  return (
    <section>
      <div className="mb-2 flex items-end justify-between">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-dim">Packaging & collateral</h3>
          <p className="mt-0.5 text-[10px] text-dim">Real-world applications · {ok}/{items.length || 8} ready</p>
        </div>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {items.length === 0 && busy
          ? Array.from({ length: 8 }, (_, index) => (
              <div key={`col-skeleton-${index}`} className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02]">
                <div className="h-14 w-14 animate-pulse rounded bg-white/[0.06]" />
                <p className="text-[10px] text-dim">Preparing piece {index + 1} of 8...</p>
              </div>
            ))
          : null}
        {items.map((item) => {
          const selected = selectedId === item.id;
          const shown = item.versions[Math.min(activeVersion, item.versions.length - 1)]?.asset ?? item.asset;
          const retrying = Boolean(retryingIds[item.id]);
          return (
            <article key={item.id} className={`glass-panel relative p-2 transition ${selected ? "border-lime/40 glow-lime" : ""}`}>
              <button
                type="button"
                onClick={() => onSelect(selected ? null : item.id)}
                className="aspect-[4/3] w-full overflow-hidden rounded-lg bg-[#f2f1ed]"
                aria-label={`Select ${item.label}`}
              >
                {shown ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={shown.url} alt={item.label} className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full items-center justify-center px-4 text-center text-[10px] text-dim">
                    {item.note ?? "Preparing this piece..."}
                  </span>
                )}
              </button>
              <div className="mt-2 flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-[11px] text-chalk">{item.label}</p>
                <div className="flex shrink-0 gap-1">
                  {shown ? <DownloadLink asset={shown} className="px-1.5 py-0.5 text-[9px]" /> : null}
                  {item.status === "error" && item.retryable ? (
                    <button
                      type="button"
                      className="btn px-1.5 py-0.5 text-[9px]"
                      onClick={() => onRetry(item.id)}
                      disabled={busy || retrying}
                    >
                      {retrying ? "Retrying…" : "Retry"}
                    </button>
                  ) : null}
                </div>
              </div>
              {retrying ? (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-xl bg-canvas/85">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-chalk" />
                  <span className="text-[9px] text-fog">Retrying this piece…</span>
                </div>
              ) : null}
              {retryErrors[item.id] ? (
                <p className="mt-1.5 flex items-start gap-1.5 text-[9px] leading-relaxed text-red-300">
                  <span className="min-w-0 flex-1">{retryErrors[item.id]}</span>
                  <button
                    type="button"
                    className="shrink-0 text-dim hover:text-chalk"
                    onClick={() => dismissRetryError(item.id)}
                    aria-label="Dismiss retry error"
                  >
                    ✕
                  </button>
                </p>
              ) : null}
              {selected ? (
                <AssetEditBar
                  item={toEditable(item)}
                  busy={busy}
                  activeVersion={Math.min(activeVersion, Math.max(0, item.versions.length - 1))}
                  onClose={() => onSelect(null)}
                  onVersion={onVersion}
                  onApply={(note) => onEdit(item.id, note)}
                />
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
