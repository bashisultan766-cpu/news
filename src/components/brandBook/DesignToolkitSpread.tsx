/** Spread 04 — pure SVG patterns, editorial dividers and iconography styles. */

import { useId } from "react";
import type { BrandDNA } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex } from "./shared";

type Variant = "geometric" | "monogram" | "arch" | "botanical";

function PatternTile({ variant, id, ink, accent, ground, initial }: {
  variant: Variant; id: string; ink: string; accent: string; ground: string; initial: string;
}) {
  const art = {
    geometric: <><rect x="4" y="4" width="12" height="12" fill="none" stroke={ink} strokeWidth="2" /><circle cx="30" cy="10" r="6" fill={accent} /></>,
    monogram: <text x="20" y="27" textAnchor="middle" fontFamily="monospace" fontSize="18" fill={ink}>{initial}</text>,
    arch: <path d="M2 38 A18 18 0 0 1 38 38 V40 H2 Z" fill={accent} />,
    botanical: <><circle cx="12" cy="12" r="7" fill="none" stroke={ink} strokeWidth="1.5" /><circle cx="12" cy="12" r="2" fill={accent} /></>,
  }[variant];
  return (
    <figure>
      <svg viewBox="0 0 120 120" role="img" aria-label={`${variant} seamless pattern`} className="w-full border border-[#161811]/10">
        <defs>
          <pattern id={id} width="40" height="40" patternUnits="userSpaceOnUse">{art}</pattern>
        </defs>
        <rect width="120" height="120" fill={ground} />
        <rect width="120" height="120" fill={`url(#${id})`} />
      </svg>
      <figcaption className="mt-2 font-mono text-[9px] uppercase tracking-[0.14em] text-[#161811]/55">{variant} · seamless</figcaption>
    </figure>
  );
}

function Divider({ motif, ink }: { motif: "circle" | "diamond" | "square" | "arc"; ink: string }) {
  const centre = {
    circle: <circle cx="150" cy="12" r="5" fill="none" stroke={ink} strokeWidth="1.5" />,
    diamond: <path d="M150 6 L156 12 L150 18 L144 12 Z" fill={ink} />,
    square: <rect x="145" y="7" width="10" height="10" fill="none" stroke={ink} strokeWidth="1.5" />,
    arc: <path d="M143 18 A7 7 0 0 1 157 18" fill="none" stroke={ink} strokeWidth="1.5" />,
  }[motif];
  return (
    <svg viewBox="0 0 300 24" role="img" aria-label={`${motif} divider`} className="w-full">
      <path d="M0 12 H138 M162 12 H300" stroke={ink} strokeOpacity="0.45" />
      {centre}
    </svg>
  );
}

function IconStyle({ style, ink, accent }: { style: "outline" | "filled" | "solid-circle" | "outlined-circle"; ink: string; accent: string }) {
  const mark = "M20 6 L24 16 L34 17 L26 23 L28 33 L20 27 L12 33 L14 23 L6 17 L16 16 Z";
  return (
    <figure className="flex items-center gap-3 border border-[#161811]/10 p-3">
      <svg viewBox="0 0 40 40" width="40" height="40" role="img" aria-label={`${style} icon`}>
        {style === "solid-circle" ? <circle cx="20" cy="20" r="18" fill={accent} /> : null}
        {style === "outlined-circle" ? <circle cx="20" cy="20" r="18" fill="none" stroke={accent} strokeWidth="1.5" /> : null}
        <path
          d={mark}
          fill={style === "filled" || style === "solid-circle" ? (style === "solid-circle" ? "#FFFFFF" : accent) : "none"}
          stroke={style === "filled" || style === "solid-circle" ? "none" : ink}
          strokeWidth="1.5"
        />
      </svg>
      <figcaption className="font-mono text-[9px] uppercase tracking-[0.12em] text-[#161811]/60">{style.replace("-", " ")}</figcaption>
    </figure>
  );
}

export default function DesignToolkitSpread({ dna }: { dna: BrandDNA }) {
  const uid = useId().replace(/:/g, "");
  const ink = paletteHex(dna, /primary|dark/i, "#161811");
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const ground = paletteHex(dna, /background/i, "#F5F2EA");
  const initial = (dna.strategy.visualMetaphors[0] || dna.shapes.motif || "B").slice(0, 1).toUpperCase();

  return (
    <Spread id="bb-design-toolkit" index="06" title="Design toolkit">
      <div>
        <Label>Seamless brand patterns</Label>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(["geometric", "monogram", "arch", "botanical"] as const).map((variant) => (
            <PatternTile key={variant} variant={variant} id={`${uid}-${variant}`} ink={ink} accent={accent} ground={ground} initial={initial} />
          ))}
        </div>
      </div>
      <div>
        <Label>Editorial dividers</Label>
        <div className="mt-3 space-y-2">
          {(["circle", "diamond", "square", "arc"] as const).map((motif) => <Divider key={motif} motif={motif} ink={ink} />)}
        </div>
      </div>
      <div>
        <Label>Iconography · four styles</Label>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(["outline", "filled", "solid-circle", "outlined-circle"] as const).map((style) => (
            <IconStyle key={style} style={style} ink={ink} accent={accent} />
          ))}
        </div>
        <p className="mt-3 text-[10px] leading-relaxed text-[#161811]/60">
          One geometric module, one construction rule: {dna.shapes.grid || dna.shapes.usage || "snap every crop to the base module."}
        </p>
      </div>
    </Spread>
  );
}
