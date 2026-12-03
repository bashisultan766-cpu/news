/** Spread 03 — audience, personas, messaging and tagline direction. */

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex } from "./shared";

export default function AudienceVoiceSpread({ brand }: { brand: ChatBrand }) {
  const dna = brand.dna;
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const bible = dna.strategyBible;
  const audience = bible?.targetAudience;
  const voice = bible?.brandVoice;
  const personas = [
    {
      label: "Primary audience",
      value: audience?.primary || dna.strategy.audience || brand.profile.audience || "Not specified in the brief.",
      signals: audience?.lifestyle ?? dna.strategy.emotionalTriggers.slice(0, 4),
      needs: audience?.needs ?? dna.strategy.pillars.slice(0, 4),
    },
    {
      label: "Secondary audience",
      value: audience?.secondary || "No secondary audience was confirmed in the brief.",
      signals: (bible?.brandPersonality ?? []).slice(0, 4),
      needs: (bible?.emotionalFeeling ?? []).slice(0, 4),
    },
  ];
  const taglines = brand.kit?.taglines?.slice(0, 5) ?? [];

  return (
    <Spread id="bb-audience-voice" index="03" title="Audience, voice & messaging">
      <div>
        <Label>Customer personas & jobs</Label>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {personas.map((persona) => (
            <article key={persona.label} className="brand-book-avoid-break border border-[#161811]/10 p-4">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/55">{persona.label}</p>
              <p className="mt-2 text-[12px] leading-relaxed">{persona.value}</p>
              <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.16em]" style={{ color: accent }}>Signals</p>
              <p className="mt-1 text-[10px] leading-relaxed">{persona.signals.join(" · ") || "—"}</p>
              <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.16em]" style={{ color: accent }}>Needs</p>
              <p className="mt-1 text-[10px] leading-relaxed">{persona.needs.join(" · ") || "—"}</p>
            </article>
          ))}
        </div>
      </div>

      <div>
        <Label>Verbal identity</Label>
        <p className="mt-3 text-[12px] leading-relaxed">{voice?.summary || dna.voice || dna.strategy.tone}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(voice?.characteristics ?? []).slice(0, 4).map((item) => (
            <div key={item.trait} className="brand-book-avoid-break border-l-2 pl-3" style={{ borderColor: accent }}>
              <p className="text-[11px] font-semibold">{item.trait}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-[#161811]/65">{item.description}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {(voice?.examples ?? []).slice(0, 4).map((example, index) => (
            <div key={`${example.insteadOf}-${index}`} className="brand-book-avoid-break border border-[#161811]/10 p-3">
              <p className="text-[10px] line-through opacity-55">{example.insteadOf}</p>
              <p className="mt-2 text-[11px] font-medium" style={{ color: accent }}>{example.say}</p>
            </div>
          ))}
        </div>
      </div>

      <div>
        <Label>Tagline direction</Label>
        {taglines.length ? (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {taglines.map((line) => (
              <p key={line} className="brand-book-avoid-break border border-[#161811]/10 p-3 text-[12px] italic">“{line}”</p>
            ))}
          </div>
        ) : (
          <p className="mt-4 border border-dashed border-[#161811]/20 p-5 text-center text-[11px] text-[#161811]/55">
            No taglines have been approved yet.
          </p>
        )}
      </div>
    </Spread>
  );
}
