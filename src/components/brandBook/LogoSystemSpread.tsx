/** Spread 02 — logo variants, programmatic construction diagrams and don'ts. */

import type { CSSProperties } from "react";
import type { BrandDNA } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex, type BookLogo } from "./shared";

function Mark({ logo, name, style }: { logo: BookLogo; name: string; style?: CSSProperties }) {
  return logo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={logo.url} alt={logo.label} style={style} className="max-h-16 max-w-[85%] object-contain" />
  ) : (
    <span style={style} className="font-mono text-[10px] uppercase tracking-[0.16em]">{name}</span>
  );
}

export default function LogoSystemSpread({ dna, brandName, logo }: { dna: BrandDNA; brandName: string; logo: BookLogo }) {
  const light = paletteHex(dna, /background/i, "#F5F2EA");
  const dark = paletteHex(dna, /dark/i, "#121418");
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const ink = paletteHex(dna, /primary/i, "#161811");
  const donts: { label: string; style: CSSProperties; surface?: string }[] = [
    { label: "Stretched", style: { transform: "scaleX(1.9) scaleY(0.7)" } },
    { label: "Rotated", style: { transform: "rotate(16deg)" } },
    { label: "Drop shadow", style: { filter: "drop-shadow(6px 6px 2px rgba(0,0,0,.65))" } },
    { label: "Low opacity", style: { opacity: 0.3 } },
    { label: "Cluttered background", style: {}, surface: "repeating-linear-gradient(45deg,#8884 0 6px,transparent 6px 12px)" },
    { label: "Unapproved color", style: { filter: "grayscale(1) sepia(1) hue-rotate(205deg) saturate(5)" } },
  ];

  return (
    <Spread id="bb-logo-system" index="04" title="Logo system & construction">
      <div>
        <Label>Primary variations</Label>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[
            ["On light", light, ink], ["On dark", dark, "#FFFFFF"], ["On brand accent", accent, "#FFFFFF"],
          ].map(([title, surface, color]) => (
            <div key={title} className="brand-book-avoid-break">
              <div className="flex aspect-[4/3] items-center justify-center border border-[#161811]/10" style={{ backgroundColor: surface, color }}>
                <Mark logo={logo} name={brandName} />
              </div>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.14em] text-[#161811]/55">{title}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label>Clear space diagram</Label>
          <svg viewBox="0 0 320 180" role="img" aria-label="Clear space diagram" className="mt-3 w-full border border-[#161811]/10">
            <rect x="10" y="10" width="300" height="160" fill="none" stroke={ink} strokeOpacity="0.25" strokeDasharray="4 4" />
            <rect x="70" y="45" width="180" height="90" fill={light} stroke={ink} strokeOpacity="0.18" />
            <text x="160" y="98" textAnchor="middle" fontFamily="monospace" fontSize="13" fill={ink}>{brandName.slice(0, 22)}</text>
            <path d="M70 155 H250 M70 150 V160 M250 150 V160" stroke={accent} strokeWidth="1.5" />
            <text x="160" y="172" textAnchor="middle" fontFamily="monospace" fontSize="10" fill={accent}>x</text>
            <path d="M290 45 V135 M285 45 H295 M285 135 H295" stroke={accent} strokeWidth="1.5" />
            <text x="300" y="94" fontFamily="monospace" fontSize="10" fill={accent}>x</text>
          </svg>
          <p className="mt-2 text-[10px] leading-relaxed text-[#161811]/65">{dna.logoConstruction.clearSpace || "1x mark height on all sides."}</p>
        </div>
        <div>
          <Label>Golden ratio construction (1.618)</Label>
          <svg viewBox="0 0 320 180" role="img" aria-label="Golden ratio construction overlay" className="mt-3 w-full border border-[#161811]/10">
            <rect x="10" y="10" width="300" height="160" fill="none" stroke={ink} strokeOpacity="0.3" />
            <line x1="195.5" y1="10" x2="195.5" y2="170" stroke={accent} strokeOpacity="0.65" />
            <line x1="10" y1="108.9" x2="310" y2="108.9" stroke={accent} strokeOpacity="0.65" />
            <rect x="114.5" y="10" width="81" height="98.9" fill="none" stroke={ink} strokeOpacity="0.2" />
            <circle cx="195.5" cy="108.9" r="36" fill="none" stroke={accent} strokeOpacity="0.35" />
            <text x="200" y="25" fontFamily="monospace" fontSize="9" fill={accent}>1.618</text>
            <text x="14" y="166" fontFamily="monospace" fontSize="9" fill={ink} opacity="0.55">{dna.shapes.grid || "modular grid"}</text>
          </svg>
          <p className="mt-2 text-[10px] leading-relaxed text-[#161811]/65">Primary masses align to the 61.8% / 38.2% divisions; one optical correction per axis.</p>
        </div>
      </div>

      <div>
        <Label>Minimum size specification</Label>
        <p className="mt-3 border border-[#161811]/10 px-4 py-3 font-mono text-[11px]">
          Print: 7mm | Digital: 25px
        </p>
        <p className="mt-1 text-[10px] text-[#161811]/60">
          Brand guide · Print: {dna.logoConstruction.minimumSizes.print} · Digital: {dna.logoConstruction.minimumSizes.digital}
        </p>
      </div>

      <div>
        <Label>Logo don'ts</Label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {donts.map((dont) => (
            <div key={dont.label} className="brand-book-avoid-break relative flex aspect-[5/3] items-center justify-center border border-[#161811]/10" style={{ backgroundColor: dont.surface ?? light }}>
              <Mark logo={logo} name={brandName} style={dont.style} />
              <svg viewBox="0 0 100 100" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
                <path d="M12 12 L88 88 M88 12 L12 88" stroke="#d1392b" strokeWidth="6" strokeLinecap="round" opacity="0.85" />
              </svg>
              <span className="absolute bottom-1 left-2 font-mono text-[8px] uppercase tracking-[0.12em] text-[#d1392b]">{dont.label}</span>
            </div>
          ))}
        </div>
      </div>
    </Spread>
  );
}
