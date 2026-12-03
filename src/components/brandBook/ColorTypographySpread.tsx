/** Spread 03 — measured colour system and the live typographic scale. */

import { generateTonalScale, hexToCmyk, hexToHsb, hexToRgb } from "@/lib/brandingStudio/colorMath";
import type { BrandDNA } from "@/lib/brandingStudio/studioTypes";
import type { FontSpec, TypeScaleEntry } from "@/lib/brandingStudio/types";
import { Label, Spread, paletteHex, useGoogleFonts } from "./shared";

type Swatch = {
  name: string; role: string; hex: string;
  rgb: { r: number; g: number; b: number };
  cmyk: { c: number; m: number; y: number; k: number };
  hsb: { h: number; s: number; b: number };
  usage: string[]; emotionalFeel: string;
};

const SCALE: readonly [TypeScaleEntry["level"], number][] = [
  ["H1", 72], ["H2", 54], ["H3", 40], ["H4", 30], ["H5", 24], ["H6", 20],
  ["Paragraph", 16], ["Small", 14], ["Caption", 12],
];

export default function ColorTypographySpread({ dna }: { dna: BrandDNA }) {
  const system = dna.colorSystem;
  const type = dna.typographySystem;
  const display = dna.typography.display;
  const heading = dna.typography.heading;
  const body = dna.typography.body;
  const fonts: FontSpec[] = type
    ? [type.primaryFont, type.secondaryFont, type.accentFont]
    : [
        { name: display, category: "Display", rationale: dna.rationale.fonts, recommendedWeights: [String(dna.typography.weights.display)] },
        { name: heading, category: "Heading", rationale: dna.typography.casing.heading, recommendedWeights: [String(dna.typography.weights.heading)] },
        { name: body, category: "Body", rationale: dna.typography.bodyRules, recommendedWeights: [String(dna.typography.weights.body)] },
      ];
  useGoogleFonts(fonts.map((font) => font.name));

  const swatches: Swatch[] = system?.swatches?.length
    ? system.swatches
    : dna.colors.map((color) => ({
        name: color.name || color.role, role: color.role, hex: color.hex,
        rgb: color.rgb ?? hexToRgb(color.hex) ?? { r: 0, g: 0, b: 0 },
        cmyk: color.cmyk ?? hexToCmyk(color.hex) ?? { c: 0, m: 0, y: 0, k: 100 },
        hsb: hexToHsb(color.hex) ?? { h: 0, s: 0, b: 0 },
        usage: [color.usage], emotionalFeel: color.psychology || "",
      }));
  const ratio = system?.ratio603010 ?? {
    dominant: paletteHex(dna, /primary/i, "#161811"),
    secondary: paletteHex(dna, /secondary/i, "#8A8A8A"),
    accent: paletteHex(dna, /accent/i, "#2F7A63"),
  };
  const shades = system?.extendedShades?.length
    ? system.extendedShades
    : generateTonalScale(ratio.dominant, 8);
  const donts = system?.colorDonts?.length
    ? system.colorDonts
    : dna.styleDirection?.donts?.length
      ? dna.styleDirection.donts
      : ["No gradients or off-palette tints.", "No more than three exact hexes per surface.", "No generic near-black or near-white substitutions."];
  const scale: TypeScaleEntry[] = type?.typeScale?.length
    ? type.typeScale
    : SCALE.map(([level, sizePx]) => ({
        level, font: sizePx >= 48 ? display : sizePx >= 20 ? heading : body,
        weight: String(sizePx >= 20 ? dna.typography.weights.display : dna.typography.weights.body),
        sizePx, sizePt: Math.round(sizePx * 0.75),
      }));
  const treatments = type?.headlineTreatments?.length
    ? type.headlineTreatments
    : [dna.typography.casing.display, dna.typography.casing.heading, dna.typography.hierarchy].filter(Boolean);

  return (
    <Spread id="bb-colour-type" index="05" title="Colour system & typography">
      <div>
        <Label>Colour specification</Label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {swatches.map((swatch, index) => (
            <article key={`${swatch.role}-${swatch.hex}-${index}`} className="brand-book-avoid-break border border-[#161811]/10">
              <div className="h-16 w-full" style={{ backgroundColor: swatch.hex }} aria-hidden="true" />
              <div className="space-y-0.5 p-3">
                <p className="text-[11px] font-semibold">{swatch.name} <span className="font-normal text-[#161811]/50">· {swatch.role}</span></p>
                <p className="font-mono text-[10px]">{swatch.hex}</p>
                <p className="font-mono text-[9px] text-[#161811]/65">RGB {swatch.rgb.r},{swatch.rgb.g},{swatch.rgb.b}</p>
                <p className="font-mono text-[9px] text-[#161811]/65">CMYK {swatch.cmyk.c}/{swatch.cmyk.m}/{swatch.cmyk.y}/{swatch.cmyk.k}</p>
                <p className="font-mono text-[9px] text-[#161811]/65">HSB {swatch.hsb.h}° / {swatch.hsb.s}% / {swatch.hsb.b}%</p>
                <p className="mt-1 text-[9px] leading-relaxed">{swatch.usage.join(" · ")}</p>
                <p className="text-[9px] italic text-[#161811]/55">{swatch.emotionalFeel}</p>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div>
        <Label>{dna.colorUsage.primaryShare} / {dna.colorUsage.secondaryShare} / {dna.colorUsage.accentShare} proportional system</Label>
        <div className="mt-3 flex h-14 w-full overflow-hidden border border-[#161811]/10">
          <div className="flex items-center justify-center font-mono text-[10px]" style={{ width: `${dna.colorUsage.primaryShare}%`, backgroundColor: ratio.dominant }}>{dna.colorUsage.primaryShare}%</div>
          <div className="flex items-center justify-center font-mono text-[10px]" style={{ width: `${dna.colorUsage.secondaryShare}%`, backgroundColor: ratio.secondary }}>{dna.colorUsage.secondaryShare}%</div>
          <div className="flex items-center justify-center font-mono text-[10px]" style={{ width: `${dna.colorUsage.accentShare}%`, backgroundColor: ratio.accent }}>{dna.colorUsage.accentShare}%</div>
        </div>
        <p className="mt-2 font-mono text-[9px] text-[#161811]/60">
          {ratio.dominant} · {ratio.secondary} · {ratio.accent} — {dna.colorUsage.rule}
        </p>
        <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Extended tonal shades</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {shades.map((hex) => (
            <div key={hex} className="h-10 w-10 border border-[#161811]/10" style={{ backgroundColor: hex }} title={hex} aria-label={hex} />
          ))}
        </div>
        <ul className="mt-4 grid gap-1 text-[10px] leading-relaxed sm:grid-cols-2">
          {donts.map((dont) => <li key={dont}>× {dont}</li>)}
        </ul>
      </div>

      <div>
        <Label>Typography · live scale</Label>
        <div className="mt-3 flex flex-wrap gap-4 font-mono text-[9px] uppercase tracking-[0.16em] text-[#161811]/60">
          {fonts.map((font) => <span key={font.name}>{font.name} · {font.category} · {font.recommendedWeights.join("/")}</span>)}
        </div>
        <div className="mt-5 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {scale.map((entry) => (
            <div key={entry.level} className="brand-book-avoid-break flex items-baseline gap-3 border-b border-[#161811]/10 pb-2">
              <span className="w-16 shrink-0 font-mono text-[9px] uppercase text-[#161811]/50">{entry.level}</span>
              <span className="min-w-0 flex-1 truncate" style={{ fontFamily: `"${entry.font}", serif`, fontWeight: Number(entry.weight) || 400, fontSize: `${Math.min(entry.sizePx, 44)}px` }}>
                Aa Bb Cc 0123
              </span>
              <span className="shrink-0 font-mono text-[9px] text-[#161811]/55">{entry.sizePx}px / {entry.sizePt}pt</span>
            </div>
          ))}
        </div>
        <p className="mt-5 text-[11px] leading-relaxed">{fonts[0]?.rationale}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {treatments.map((treatment) => (
            <span key={treatment} className="border border-[#161811]/15 px-2 py-1 font-mono text-[9px]">{treatment}</span>
          ))}
        </div>
      </div>
    </Spread>
  );
}
