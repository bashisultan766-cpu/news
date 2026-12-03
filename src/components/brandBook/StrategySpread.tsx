/** Spread 01 — editorial cover, strategy overview, audience and voice. */

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import type { StrategyBible } from "@/lib/brandingStudio/types";
import { Label, Spread, Tag, paletteHex, type BookLogo } from "./shared";

/** Legacy brands carry only Brand DNA: derive the same shape, invent nothing. */
function bibleOf(brand: ChatBrand): StrategyBible {
  const dna = brand.dna;
  const s = dna.strategy;
  const bible = dna.strategyBible;
  const pairs = (values: string[]) => values.slice(0, 6).map((value) => ({ title: value, description: s.positioning }));
  return {
    brandStory: bible?.brandStory || s.brandStory || brand.profile.description || "",
    vision: bible?.vision || s.positioning || "",
    mission: bible?.mission || s.positioning || "",
    purpose: bible?.purpose || s.archetypeRationale || "",
    manifestoQuote: bible?.manifestoQuote || s.pillars.join(" · "),
    coreValues: bible?.coreValues?.length ? bible.coreValues : pairs(s.pillars),
    brandPersonality: bible?.brandPersonality?.length ? bible.brandPersonality : [...s.emotionalTriggers, s.tone].filter(Boolean).slice(0, 8),
    emotionalFeeling: bible?.emotionalFeeling?.length ? bible.emotionalFeeling : s.emotionalTriggers.slice(0, 6),
    brandKeywords: bible?.brandKeywords?.length ? bible.brandKeywords : [...s.visualMetaphors, ...s.pillars].slice(0, 12),
    targetAudience: {
      primary: bible?.targetAudience?.primary || s.audience || brand.profile.audience || "",
      ...(bible?.targetAudience?.secondary ? { secondary: bible.targetAudience.secondary } : {}),
      lifestyle: bible?.targetAudience?.lifestyle?.length ? bible.targetAudience.lifestyle : [],
      needs: bible?.targetAudience?.needs?.length ? bible.targetAudience.needs : s.emotionalTriggers.slice(0, 5),
    },
    brandVoice: {
      summary: bible?.brandVoice?.summary || dna.voice || s.tone || "",
      characteristics: bible?.brandVoice?.characteristics?.length
        ? bible.brandVoice.characteristics
        : [{ trait: s.archetype || "Voice", description: s.tone || dna.voice }],
      examples: bible?.brandVoice?.examples?.length
        ? bible.brandVoice.examples
        : s.clichesToAvoid.slice(0, 4).map((cliche) => ({ insteadOf: cliche, say: s.positioning })),
    },
    visualPositioning: bible?.visualPositioning || s.positioning || "",
  };
}

export default function StrategySpread({ brand, logo }: { brand: ChatBrand; logo: BookLogo }) {
  const dna = brand.dna;
  const bible = bibleOf(brand);
  const ink = paletteHex(dna, /dark/i, "#161811");
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const background = paletteHex(dna, /background/i, "#F5F2EA");
  const year = Number.isFinite(new Date(dna.createdAt).getFullYear())
    ? new Date(dna.createdAt).getFullYear()
    : new Date().getFullYear();
  const tagline = brand.kit?.taglines?.[0] || bible.vision;
  const font = dna.typographySystem?.primaryFont?.name || dna.typography.display;

  return (
    <Spread id="bb-strategy" index="02" title="Strategy & positioning">
      <div className="brand-book-avoid-break grid gap-8 border-b border-[#161811]/10 pb-8 md:grid-cols-[1fr_260px]">
        <div className="flex flex-col justify-center">
          <p className="font-mono text-[9px] uppercase tracking-[0.32em] text-[#161811]/55">Brand Bible · {year}</p>
          <h1 className="mt-4 text-5xl leading-[1.02] tracking-tight" style={{ fontFamily: `"${font}", serif` }}>
            {brand.profile.name}
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-snug" style={{ color: accent }}>{tagline}</p>
          <p className="mt-6 max-w-lg text-[12px] leading-relaxed text-[#161811]/70">
            {dna.strategy.archetype} · {brand.profile.industry || "category"} · {brand.profile.market || "global"}
          </p>
        </div>
        <div className="flex aspect-square items-center justify-center border border-[#161811]/10" style={{ backgroundColor: background }}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo.url} alt={logo.label} className="h-4/5 w-4/5 object-contain" />
          ) : (
            <span className="font-mono text-[10px] uppercase tracking-[0.2em]" style={{ color: ink }}>{brand.profile.name}</span>
          )}
        </div>
      </div>

      <div>
        <Label>Brand overview & story</Label>
        <p className="mt-4 text-[13px] leading-relaxed">{bible.brandStory}</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {[
            ["Vision", bible.vision], ["Mission", bible.mission], ["Purpose", bible.purpose],
          ].map(([title, value]) => (
            <div key={title} className="border-l-2 pl-3" style={{ borderColor: accent }}>
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">{title}</p>
              <p className="mt-1 text-[11px] leading-relaxed">{value}</p>
            </div>
          ))}
        </div>
        <blockquote className="brand-book-avoid-break mt-6 py-5 text-center text-xl italic leading-snug" style={{ color: accent, borderTop: `1px solid ${ink}22`, borderBottom: `1px solid ${ink}22` }}>
          “{bible.manifestoQuote}”
        </blockquote>
        <div className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {bible.coreValues.map((value) => (
            <div key={value.title} className="brand-book-avoid-break border border-[#161811]/10 p-3">
              <p className="text-[11px] font-semibold">{value.title}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-[#161811]/65">{value.description}</p>
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-1.5">
          {bible.brandPersonality.map((trait) => <Tag key={trait} color={accent}>{trait}</Tag>)}
          {bible.emotionalFeeling.map((feeling) => <Tag key={feeling}>{feeling}</Tag>)}
        </div>
        <p className="mt-4 text-[10px] leading-relaxed text-[#161811]/60">{bible.visualPositioning}</p>
      </div>

      <div>
        <Label>Target audience & brand voice</Label>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Primary audience</p>
            <p className="mt-1 text-[12px] leading-relaxed">{bible.targetAudience.primary}</p>
            {bible.targetAudience.secondary ? <p className="mt-1 text-[11px] text-[#161811]/65">Secondary · {bible.targetAudience.secondary}</p> : null}
            <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Lifestyle</p>
            <p className="mt-1 text-[11px]">{bible.targetAudience.lifestyle.join(" · ")}</p>
            <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">Needs</p>
            <p className="mt-1 text-[11px]">{bible.targetAudience.needs.join(" · ")}</p>
          </div>
          <div>
            <p className="text-[12px] leading-relaxed">{bible.brandVoice.summary}</p>
            <div className="mt-3 space-y-1">
              {bible.brandVoice.characteristics.map((item) => (
                <p key={item.trait} className="text-[11px]"><strong>{item.trait}</strong> — {item.description}</p>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          {bible.brandVoice.examples.map((example, index) => (
            <div key={`${example.insteadOf}-${index}`} className="brand-book-avoid-break border border-[#161811]/10 p-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-[#161811]/50">Instead of</p>
              <p className="mt-1 text-[11px] line-through opacity-60">{example.insteadOf}</p>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.16em]" style={{ color: accent }}>Say</p>
              <p className="mt-1 text-[12px] font-medium">{example.say}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 flex flex-wrap gap-1.5">{bible.brandKeywords.map((word) => <Tag key={word}>{word}</Tag>)}</p>
      </div>
    </Spread>
  );
}
