"use client";

/** Multi-ratio social campaign studio, bound to the locked Brand DNA. */

import { useState } from "react";
import { ASPECT_RATIOS, type AspectRatio } from "@/lib/brandingStudio/types";
import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { CopyButton, DownloadLink } from "@/components/branding/shared";

type Props = {
  brand: ChatBrand;
  busy: boolean;
  onGenerate: (ratios: AspectRatio[]) => void;
};

const RATIO_META: Record<AspectRatio, { label: string; hint: string; frame: string }> = {
  "1:1": { label: "1:1", hint: "Feed", frame: "aspect-square" },
  "4:5": { label: "4:5", hint: "Portrait", frame: "aspect-[4/5]" },
  "9:16": { label: "9:16", hint: "Story / Reel", frame: "aspect-[9/16]" },
  "16:9": { label: "16:9", hint: "Banner", frame: "aspect-video" },
};

export default function SocialStudio({ brand, busy, onGenerate }: Props) {
  const [selected, setSelected] = useState<AspectRatio[]>([...ASPECT_RATIOS]);

  const toggle = (ratio: AspectRatio) => {
    setSelected((prev) => {
      if (prev.includes(ratio)) return prev.length > 1 ? prev.filter((item) => item !== ratio) : prev;
      return [...prev, ratio];
    });
  };

  const posts = Array.isArray(brand.socialPosts) ? brand.socialPosts : [];

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-dim">Social studio</h3>
          <p className="mt-0.5 text-[10px] text-dim">
            Campaign system on the locked DNA · {posts.length} post{posts.length === 1 ? "" : "s"} saved
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-panel/50 p-2.5">
        <div className="flex flex-wrap gap-1.5">
          {ASPECT_RATIOS.map((ratio) => {
            const active = selected.includes(ratio);
            return (
              <button
                key={ratio}
                type="button"
                className="chip px-2.5 py-1 text-[10px]"
                data-active={active}
                onClick={() => toggle(ratio)}
                aria-pressed={active}
              >
                {RATIO_META[ratio].label}
                <span className={active ? "ml-1 opacity-70" : "ml-1 text-dim"}>{RATIO_META[ratio].hint}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="btn btn-primary ml-auto px-3 py-1.5 text-[10px] disabled:opacity-50"
            onClick={() => onGenerate(selected)}
            disabled={busy || selected.length === 0}
          >
            {busy ? "Campaign running…" : `Generate ${selected.length} post${selected.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>

      {posts.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-5 text-center text-[10px] leading-relaxed text-dim">
          No campaign yet. Pick the ratios and the Social Campaign Director will write headlines,
          captions and visuals before rendering each post.
        </p>
      ) : (
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          {posts.map((post) => {
            const meta = RATIO_META[post.ratio] ?? RATIO_META["1:1"];
            return (
              <article key={post.id} className="glass-panel overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
                  <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-lime/80">
                    {meta.label} · {post.layout}
                  </span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${post.status === "ok" ? "bg-emerald-400" : "bg-red-400"}`}
                    title={post.status === "ok" ? "Rendered" : post.note ?? "Render failed"}
                  />
                </div>
                {post.asset ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={post.asset.url}
                    alt={`${brand.profile.name} ${meta.label} campaign post`}
                    className={`w-full bg-black/30 object-cover ${meta.frame}`}
                    loading="lazy"
                  />
                ) : (
                  <div className={`flex ${meta.frame} items-center justify-center bg-red-500/[0.04] px-3 text-center`}>
                    <span className="text-[9px] leading-relaxed text-red-300">
                      {post.note ?? "This post couldn't be rendered. Nothing placeholder was shown."}
                    </span>
                  </div>
                )}
                <div className="space-y-1.5 px-2.5 py-2">
                  <p className="text-[11px] font-semibold leading-snug text-chalk">{post.headline}</p>
                  <p className="text-[10px] leading-relaxed text-fog">{post.subhead}</p>
                  <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-lime/80">{post.cta}</p>
                  <div className="rounded-lg border border-line bg-black/25 px-2 py-1.5">
                    <p className="text-[9px] leading-relaxed text-fog">{post.caption}</p>
                    <p className="mt-1 text-[9px] leading-relaxed text-dim">{post.hashtags.join(" ")}</p>
                    <div className="mt-1 flex items-center justify-end gap-1">
                      <CopyButton value={post.caption} label="caption" />
                      <CopyButton value={`${post.headline}\n\n${post.caption}\n\n${post.hashtags.join(" ")}`} label="full post copy" />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {post.asset ? <DownloadLink asset={post.asset} className="px-2 py-1 text-[9px]" /> : null}
                    <details className="w-full">
                      <summary className="cursor-pointer font-mono text-[8px] uppercase tracking-[0.12em] text-dim">
                        Campaign prompt
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap text-[9px] leading-relaxed text-dim">{post.prompt}</p>
                    </details>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(() => {
        const launches = brand.collateral.filter(
          (item) => item.kind === "social-launch" && item.status === "ok" && item.asset,
        );
        if (launches.length === 0) return null;
        return (
          <div className="mt-4">
            <h4 className="font-mono text-[9px] uppercase tracking-[0.14em] text-dim">Social launch kit</h4>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
              {launches.map((item) => (
                <article key={item.id} className="glass-panel overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.asset!.url} alt={item.label} className="aspect-video w-full object-cover" loading="lazy" />
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                    <p className="truncate text-[10px] text-fog">{item.label}</p>
                    <DownloadLink asset={item.asset!} className="px-2 py-1 text-[9px]" />
                  </div>
                </article>
              ))}
            </div>
          </div>
        );
      })()}
    </section>
  );
}
