"use client";

/** Floating glass composer with real image references, logo count and live steps. */

import { useEffect, useRef } from "react";
import type { ReferenceImage } from "@/lib/brandingStudio/studioTypes";
import type { StudioStep } from "./useChatStudio";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  onStop: () => void;
  steps: StudioStep[];
  logoCount: number;
  onLogoCount: (count: number) => void;
  referenceImage: ReferenceImage | null;
  onReferenceImage: (image: ReferenceImage | null) => void;
};

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const LOGO_COUNTS = [4, 6, 8];

/** Distinct, honest markers: a correction is not the same as a failure. */
const STEP_MARK: Record<StudioStep["status"], string> = {
  running: "●",
  done: "✓",
  success: "✓",
  approved: "★",
  warning: "⚠",
  revision: "↻",
  retrying: "⟳",
  pending: "○",
  failed: "✕",
  error: "✕",
};

const STEP_CLASS: Record<StudioStep["status"], string> = {
  running: "text-fog",
  done: "text-lime",
  success: "text-lime",
  approved: "text-emerald-300",
  warning: "text-amber-300",
  revision: "text-amber-300",
  retrying: "text-sky-300",
  pending: "text-dim",
  failed: "text-red-300",
  error: "text-red-300",
};

export default function Composer({
  value,
  onChange,
  onSend,
  busy,
  onStop,
  steps,
  logoCount,
  onLogoCount,
  referenceImage,
  onReferenceImage,
}: Props) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 180)}px`;
  }, [value]);

  const submit = () => {
    if (!value.trim() && !referenceImage) return;
    onSend();
  };

  const attach = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > MAX_FILE_BYTES) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== "string") return;
      const comma = dataUrl.indexOf(",");
      if (comma < 0) return;
      onReferenceImage({ base64: dataUrl.slice(comma + 1), mimeType: file.type });
    };
    reader.readAsDataURL(file);
  };

  const visibleSteps = steps.slice(-4);

  return (
    <div className="shrink-0 px-3 pb-5 sm:px-8">
      <div className="mx-auto w-full max-w-3xl">
        {visibleSteps.length > 0 ? (
          <div className="mb-2 space-y-1 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2" aria-live="polite">
            {visibleSteps.map((step, index) => (
              <p key={`${step.stage}:${step.label}:${index}`} className="flex items-start gap-2 text-[10.5px] text-fog">
                <span className={STEP_CLASS[step.status]} title={step.status.toUpperCase()}>
                  {STEP_MARK[step.status]}
                </span>
                <span className="min-w-0">
                  <span className="block truncate">{step.label}</span>
                  {step.detail ? (
                    <span className={`mt-0.5 block break-words text-[9.5px] ${STEP_CLASS[step.status]}`} title={step.detail}>
                      {step.detail.slice(0, 180)}
                    </span>
                  ) : null}
                </span>
              </p>
            ))}
          </div>
        ) : null}

        {referenceImage ? (
          <div className="mb-2 inline-flex items-center gap-2 rounded-xl border border-lime/25 bg-lime/[0.06] p-1.5 pr-2">
            <img
              src={`data:${referenceImage.mimeType};base64,${referenceImage.base64}`}
              alt="Visual reference"
              className="h-9 w-9 rounded-lg object-cover"
            />
            <span className="text-[10.5px] text-fog">Visual reference attached</span>
            <button
              type="button"
              onClick={() => onReferenceImage(null)}
              className="ml-1 text-[12px] text-dim hover:text-chalk"
              aria-label="Remove reference image"
            >
              ✕
            </button>
          </div>
        ) : null}

        <div className="flex items-end gap-2 rounded-2xl border border-white/[0.1] bg-[rgba(18,20,28,0.82)] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-xl transition focus-within:border-lime/40 focus-within:shadow-[0_0_32px_rgba(200,255,61,0.1)]">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-hidden="true"
            onChange={attach}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            title="Attach a reference image (PNG, JPEG or WebP, up to 4 MB)"
            aria-label="Attach reference image"
            className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[13px] text-dim transition hover:border-lime/30 hover:text-lime"
          >
            ＋
          </button>
          <label htmlFor="composer" className="sr-only">Message Brand Forge</label>
          <textarea
            id="composer"
            ref={ref}
            rows={1}
            value={value}
            maxLength={4000}
            disabled={busy}
            placeholder="Describe the brand you want to build…"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            className="max-h-[180px] min-h-[36px] flex-1 resize-none bg-transparent px-1 py-2 text-[13px] leading-relaxed text-chalk outline-none placeholder:text-dim/80 disabled:opacity-60"
          />
          <div className="mb-0.5 hidden items-center gap-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-1 sm:flex" aria-label="Logo count">
            {LOGO_COUNTS.map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => onLogoCount(count)}
                aria-pressed={logoCount === count}
                className={`h-7 w-7 rounded-lg text-[11px] transition ${
                  logoCount === count ? "bg-lime text-[#090a0f]" : "text-dim hover:text-chalk"
                }`}
              >
                {count}
              </button>
            ))}
          </div>
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              className="mb-0.5 flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-3 text-[11px] text-red-200 transition hover:bg-red-500/20"
            >
              <span aria-hidden="true">■</span> Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!value.trim() && !referenceImage}
              aria-label="Send message"
              className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lime text-[#090a0f] shadow-[0_6px_20px_rgba(200,255,61,0.2)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <span aria-hidden="true" className="text-[15px] leading-none">↑</span>
            </button>
          )}
        </div>
        <p className="mt-2 flex items-center justify-center gap-2 text-center mono-code text-dim/70">
          <span className="rounded border border-white/10 px-1 py-0.5">Enter</span>
          to send · Shift+Enter for a new line
        </p>
      </div>
    </div>
  );
}
