/** Spread 01 — cover and editorial contents. */

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex, type BookLogo } from "./shared";

const CONTENTS = [
  ["02", "Strategy & positioning"],
  ["03", "Audience, voice & messaging"],
  ["04", "Logo system & construction"],
  ["05", "Colour system & typography"],
  ["06", "Design toolkit"],
  ["07", "Applications & imagery direction"],
  ["08", "Social campaign & governance"],
];

export default function CoverSpread({ brand, logo }: { brand: ChatBrand; logo: BookLogo }) {
  const dna = brand.dna;
  const ink = paletteHex(dna, /dark/i, "#161811");
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const background = paletteHex(dna, /background/i, "#F5F2EA");
  const year = new Date(dna.createdAt).getFullYear() || new Date().getFullYear();
  const font = dna.typographySystem?.primaryFont?.name || dna.typography.display;
  const tagline = brand.kit?.taglines?.[0] || dna.strategy.positioning;

  return (
    <Spread id="bb-cover" index="01" title="Cover & contents">
      <div className="brand-book-avoid-break grid gap-8 md:grid-cols-[1fr_280px]">
        <div className="flex min-h-[320px] flex-col justify-between" style={{ backgroundColor: background }}>
          <div className="p-6">
            <p className="font-mono text-[9px] uppercase tracking-[0.3em]" style={{ color: accent }}>
              Brand guidelines · {year}
            </p>
            <h1 className="mt-10 text-6xl leading-none tracking-tight" style={{ fontFamily: `"${font}", serif`, color: ink }}>
              {brand.profile.name}
            </h1>
            <p className="mt-6 max-w-lg text-[15px] leading-relaxed" style={{ color: accent }}>{tagline}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-[#161811]/10 p-6 font-mono text-[9px] uppercase tracking-[0.16em] text-[#161811]/60">
            <span>{dna.strategy.archetype}</span><span>·</span>
            <span>{brand.profile.industry || "Category confirmed in brief"}</span><span>·</span>
            <span>{brand.profile.market || "Global"}</span>
          </div>
        </div>
        <div className="flex items-center justify-center border border-[#161811]/10" style={{ backgroundColor: background }}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo.url} alt={logo.label} className="h-4/5 w-4/5 object-contain" />
          ) : (
            <span className="px-6 text-center font-mono text-[10px] uppercase tracking-[0.2em]" style={{ color: ink }}>
              Master logo pending approval
            </span>
          )}
        </div>
      </div>
      <div>
        <Label>Contents</Label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {CONTENTS.map(([number, title]) => (
            <div key={number} className="brand-book-avoid-break flex items-baseline gap-3 border-b border-[#161811]/10 pb-2">
              <span className="font-mono text-[10px]" style={{ color: accent }}>{number}</span>
              <span className="text-[12px]">{title}</span>
            </div>
          ))}
        </div>
      </div>
    </Spread>
  );
}
