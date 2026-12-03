"use client";

/** Inline modification bar shown beneath the selected visual. */

import { useState } from "react";
import type { GeneratedAsset } from "@/lib/brandingStudio/types";

export type EditableAsset = {
  id: string;
  title: string;
  asset: GeneratedAsset | null;
  versions: { id: string; note: string; asset: GeneratedAsset | null }[];
  kind: "logo" | "collateral" | "post";
};

type Props = {
  item: EditableAsset;
  busy: boolean;
  onApply: (text: string) => void;
  onClose: () => void;
  onVersion: (index: number) => void;
  activeVersion: number;
};

const CHIPS: Record<EditableAsset["kind"], string[]> = {
  logo: ["Remove text", "Interlock initials only", "Make bolder & sharper", "Change color/shape"],
  collateral: ["Switch to matte black", "Make logo larger", "Change box style"],
  post: ["Stronger headline", "Cleaner layout", "Warmer palette"],
};

export default function AssetEditBar({ item, busy, onApply, onClose, onVersion, activeVersion }: Props) {
  const [text, setText] = useState("");
  const submit = () => {
    if (!text.trim() || busy) return;
    onApply(text.trim());
    setText("");
  };

  return (
    <div className="mt-2 rounded-xl border border-white/20 bg-white/[0.06] p-2.5" aria-label={`Edit ${item.title}`}>
      <div className="flex items-center gap-2.5">
        {item.asset ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.asset.url} alt="" className="h-9 w-9 rounded bg-[#f2f1ed] object-contain p-0.5" />
        ) : (
          <span className="h-9 w-9 rounded bg-white/10" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-medium text-chalk">{item.title}</p>
          <p className="text-[9px] text-dim">Selected · version {activeVersion + 1}</p>
        </div>
        {item.versions.length > 1 ? (
          <div className="flex gap-1">
            {item.versions.map((version, index) => (
              <button
                key={version.id}
                type="button"
                onClick={() => onVersion(index)}
                className={`rounded px-1.5 py-0.5 text-[9px] ${index === activeVersion ? "bg-chalk text-canvas" : "border border-white/15 text-fog"}`}
              >
                v{index + 1}
              </button>
            ))}
          </div>
        ) : (
          <span className="rounded border border-white/10 px-1.5 py-0.5 text-[9px] text-dim">v1</span>
        )}
        <button type="button" onClick={onClose} className="text-fog hover:text-chalk" aria-label="Deselect">✕</button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {CHIPS[item.kind].map((chip) => (
          <button
            key={chip}
            type="button"
            className="rounded-full border border-white/10 px-2 py-0.5 text-[9px] text-fog transition hover:border-white/25 hover:text-chalk"
            onClick={() => setText(chip)}
          >
            {chip}
          </button>
        ))}
      </div>

      <div className="mt-2 flex gap-2">
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") submit(); }}
          placeholder="Describe your changes — e.g. Remove text, keep only S and M, distort and interlock the letters into a bold geometric mark…"
          className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 text-[11px] text-chalk outline-none placeholder:text-dim focus:border-white/30"
          disabled={busy}
          aria-label={`Change request for ${item.title}`}
        />
        <button
          type="button"
          onClick={submit}
          disabled={!text.trim() || busy}
          className="shrink-0 rounded-lg bg-chalk px-3 py-1.5 text-[10px] font-medium text-canvas disabled:opacity-40"
        >
          {busy ? "Working…" : "Apply Changes"}
        </button>
      </div>
    </div>
  );
}
