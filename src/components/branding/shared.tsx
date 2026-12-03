"use client";

/** Small presentational pieces shared by the Branding Studio steps. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { GeneratedAsset, PaletteColor, SocialPost } from "@/lib/brandingStudio/types";

export function CopyButton({ value, label = "value" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className="shrink-0 rounded-full border border-line bg-panel-2 px-2 py-0.5 text-[10px] text-fog transition hover:border-lime/40 hover:text-lime"
      onClick={() => {
        if (!navigator.clipboard?.writeText) return;
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          if (timer.current !== null) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1300);
        }).catch(() => undefined);
      }}
      title={`Copy ${label}`}
      aria-label={`Copy ${label}`}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function assetExt(asset: GeneratedAsset): string {
  if (asset.mime === "image/jpeg" || asset.mime === "image/jpg") return "JPG";
  if (asset.mime === "image/webp") return "WEBP";
  return "PNG";
}

export function DownloadLink({ asset, className = "" }: { asset: GeneratedAsset; className?: string }) {
  return (
    <a
      className={`btn text-[11px] ${className}`}
      href={asset.url}
      download
      target="_blank"
      rel="noreferrer"
      title={`Download ${assetExt(asset)}`}
    >
      Download {assetExt(asset)}
    </a>
  );
}

export function PromptBox({
  prompt,
  label = "Engineered image prompt",
}: {
  prompt: string;
  label?: string;
}) {
  if (!prompt) return null;
  return (
    <details className="mt-2 rounded-lg border border-line bg-panel-2/60 px-3 py-2">
      <summary className="cursor-pointer text-[10px] uppercase tracking-[0.12em] text-dim">
        {label}
      </summary>
      <div className="mt-2 flex items-start gap-2">
        <p className="flex-1 whitespace-pre-wrap text-[10px] leading-relaxed text-fog">{prompt}</p>
        <CopyButton value={prompt} label="prompt" />
      </div>
    </details>
  );
}

export function AgentTraceDrawer({
  prompt,
  source = "gemini",
  trace,
  label = "Harness Prompt & Agent Trace",
}: {
  prompt: string;
  source?: "gemini" | "error";
  trace?: string[];
  label?: string;
}) {
  const steps = trace?.length ? trace : ["Research", "Designer", "Architect", "Critic", "FLUX"];
  return (
    <details className="mt-2 overflow-hidden rounded-xl border border-lime/20 bg-[#080C14]/80 px-3 py-2">
      <summary className="cursor-pointer font-mono text-[10px] uppercase tracking-[0.14em] text-lime/80">
        {label}
      </summary>
      <div className="mt-3 space-y-2">
        <p className="font-mono text-[10px] text-fog">
          {steps.map((step, index) => (
            <span key={step}>
              {index > 0 ? " → " : ""}
              <span className="text-chalk">{step} {index < steps.length - 1 ? "✓" : "●"}</span>
            </span>
          ))}
        </p>
        <p className="font-mono text-[10px] text-dim">
          Prompt Engine: <span className="text-lime">Gemini (gemini-3.5-flash-lite)</span>
        </p>
        {source === "error" ? (
          <p className="rounded-lg border border-red-400/30 bg-red-500/5 px-2 py-1 text-[10px] text-red-300">
            promptSource: error — Gemini did not return a creative prompt. No template was substituted.
          </p>
        ) : null}
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-fog">
          {prompt || "(no prompt returned)"}
        </pre>
      </div>
    </details>
  );
}

/** Brand artwork always renders on a white paper surface, never on app chrome. */
export function PaperImage({
  asset,
  alt,
  ratio = "square",
}: {
  asset: GeneratedAsset;
  alt: string;
  ratio?: "square" | "auto";
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white">
      <img
        src={asset.url}
        alt={alt}
        loading="lazy"
        className={`w-full object-contain ${ratio === "square" ? "aspect-square" : "max-h-96"}`}
      />
    </div>
  );
}

export function AssetMeta({ asset }: { asset: GeneratedAsset }) {
  return (
    <p className="font-mono text-[9px] text-dim">
      {asset.mime} · {Math.max(1, Math.round(asset.bytes / 1024))} KB
      {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}
    </p>
  );
}

export function PaletteSwatch({ color }: { color: PaletteColor }) {
  return (
    <div className="rounded-lg border border-line bg-panel-2 p-2">
      <div className="h-9 w-full rounded border border-black/10" style={{ backgroundColor: color.hex }} />
      <div className="mt-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold text-chalk">{color.role}</p>
          <p className="font-mono text-[10px] text-dim">{color.hex}</p>
        </div>
        <CopyButton value={color.hex} label={`${color.role} hex`} />
      </div>
      {color.name ? <p className="mt-1 text-[10px] text-fog">{color.name}</p> : null}
      {color.usage ? <p className="mt-1 text-[10px] leading-relaxed text-dim">{color.usage}</p> : null}
    </div>
  );
}

export function PostCaption({ post }: { post: SocialPost }) {
  const text = `${post.caption}${post.hashtags.length ? `\n\n${post.hashtags.join(" ")}` : ""}`;
  return (
    <div className="mt-2 rounded-lg border border-line bg-panel-2/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="label mb-0">Ready-to-post caption</p>
        <CopyButton value={text} label="caption and hashtags" />
      </div>
      <p className="mt-2 whitespace-pre-wrap text-[12px] leading-relaxed text-chalk">{post.caption}</p>
      {post.hashtags.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {post.hashtags.map((tag) => (
            <span key={tag} className="rounded-full border border-line px-2 py-0.5 text-[10px] text-fog">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function SectionIntro({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-dim">{eyebrow}</p>
      <h2 className="mt-1 text-lg font-semibold tracking-tight text-chalk sm:text-xl">{title}</h2>
      <p className="mt-1 max-w-3xl text-xs leading-relaxed text-fog">{children}</p>
    </div>
  );
}
