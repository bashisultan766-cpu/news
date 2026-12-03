"use client";

/** Locked Brand DNA card. Every hex is copyable. */

import { useEffect } from "react";
import { colorValues, wcagNote } from "@/lib/brandingStudio/color";
import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import { CopyButton } from "@/components/branding/shared";

function SectionTitle({ index, children }: { index: string; children: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="font-mono text-[9px] text-lime/60">{index}</span>
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dim">{children}</h3>
    </div>
  );
}

export default function BrandDnaCard({ brand }: { brand: ChatBrand }) {
  const { dna } = brand;
  const usage = dna.colorUsage;
  const fontKey = [dna.typography.display, dna.typography.heading, dna.typography.body].join("|");

  useEffect(() => {
    const families = [...new Set(fontKey.split("|").filter(Boolean))]
      .map((font) => `family=${font.replace(/ /g, "+")}`)
      .join("&");
    if (!families) return;
    let link = document.getElementById("brand-workspace-fonts") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "brand-workspace-fonts";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
  }, [fontKey]);

  return (
    <section className="card overflow-hidden">
      <div className="border-b border-line bg-gradient-to-br from-lime/[0.06] via-transparent to-transparent px-4 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-lime/80">Brand DNA · locked</p>
            <h2 className="mt-1 truncate text-xl font-semibold tracking-tight text-chalk">{brand.profile.name}</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-fog">
              {dna.strategy.archetype}
              {brand.profile.industry ? ` · ${brand.profile.industry}` : ""}
              {brand.profile.vibe ? ` · ${brand.profile.vibe}` : ""}
            </p>
          </div>
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-fog">{dna.strategy.positioning}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {dna.strategy.pillars.slice(0, 4).map((pillar) => (
            <span key={pillar} className="rounded-full border border-line bg-black/30 px-2 py-0.5 text-[9px] text-fog">
              {pillar}
            </span>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-line bg-black/20 px-2.5 py-2">
            <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-dim">Audience</p>
            <p className="mt-1 text-[10px] leading-relaxed text-fog">{dna.strategy.audience}</p>
          </div>
          <div className="rounded-lg border border-line bg-black/20 px-2.5 py-2">
            <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-dim">Differentiation</p>
            <p className="mt-1 text-[10px] leading-relaxed text-fog">{dna.strategy.pillars.join(" · ")}</p>
          </div>
        </div>
      </div>

      <div className="space-y-5 px-4 py-4">
        <div>
          <SectionTitle index="01">{`Palette · ${dna.colorUsage.primaryShare}-${dna.colorUsage.secondaryShare}-${dna.colorUsage.accentShare}`}</SectionTitle>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {dna.colors.map((color) => {
              const values = colorValues(color.hex) ?? { rgb: { r: 0, g: 0, b: 0 }, cmyk: { c: 0, m: 0, y: 0, k: 100 } };
              const rgb = color.rgb ?? values.rgb;
              const cmyk = color.cmyk ?? values.cmyk;
              const contrast = color.contrast ?? wcagNote(color.hex, usage.primaryShare ? "#FFFFFF" : "#000000");
              const psychology = color.psychology || `${color.role} establishes a calm, confident tone.`;
              return (
              <div key={`${color.role}-${color.hex}`} className="overflow-hidden rounded-lg border border-line bg-black/25">
                <div className="h-10 w-full" style={{ backgroundColor: color.hex }} aria-hidden="true" />
                <div className="px-2 py-1.5">
                  <p className="flex items-center justify-between gap-1 text-[10px] font-medium text-chalk">
                    <span className="truncate">{color.role}</span>
                    <CopyButton value={color.hex} label={`${color.hex} ${color.role}`} />
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] uppercase text-lime/80">{color.hex}</p>
                  <p className="font-mono text-[9px] text-fog">
                    RGB {rgb.r},{rgb.g},{rgb.b}
                  </p>
                  <p className="font-mono text-[9px] text-fog">
                    CMYK {cmyk.c}/{cmyk.m}/{cmyk.y}/{cmyk.k}
                  </p>
                  <p className="font-mono text-[9px] text-dim" title={contrast}>{contrast}</p>
                  <p className="text-[9px] leading-relaxed text-dim" title={psychology}>
                    {psychology}
                  </p>
                  <p className="truncate text-[9px] text-dim" title={color.usage}>
                    {color.name}
                  </p>
                </div>
              </div>
              );
            })}
          </div>
          <div className="mt-2.5">
            <div className="flex h-1.5 overflow-hidden rounded-full">
              <span className="bg-lime" style={{ width: `${usage.primaryShare}%` }} title={`Primary ${usage.primaryShare}%`} />
              <span className="bg-fog" style={{ width: `${usage.secondaryShare}%` }} title={`Secondary ${usage.secondaryShare}%`} />
              <span className="bg-[#7850ff]" style={{ width: `${usage.accentShare}%` }} title={`Accent ${usage.accentShare}%`} />
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-dim">
              <span className="font-mono text-fog">
                {usage.primaryShare}/{usage.secondaryShare}/{usage.accentShare}
              </span>{" "}
              — {usage.rule}
            </p>
          </div>
        </div>

        <div>
          <SectionTitle index="02">Typography</SectionTitle>
          <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed">
            <p className="text-chalk">
              <span className="text-dim">Display </span>
              {dna.typography.display}
            </p>
            <p className="text-fog">
              <span className="text-dim">Heading </span>
              {dna.typography.heading}
            </p>
            <p className="text-fog">
              <span className="text-dim">Body </span>
              {dna.typography.body}
            </p>
            <p className="text-[10px] text-fog">
              Casing · display: {dna.typography.casing.display}
            </p>
            <p className="text-[10px] text-fog">
              Heading: {dna.typography.casing.heading} · Body: {dna.typography.casing.body}
            </p>
            <p className="font-mono text-[10px] text-lime/80">
              Weights {dna.typography.weights.display}/{dna.typography.weights.heading}/{dna.typography.weights.body} · {dna.typography.casing.tracking}
            </p>
            <p className="text-[10px] text-dim">{dna.typography.hierarchy}</p>
            <p className="text-[10px] text-dim">{dna.typography.displayRules}</p>
            <p className="text-[10px] text-dim">{dna.typography.bodyRules}</p>
          </div>
        </div>

        <div>
          <SectionTitle index="03">Logo construction</SectionTitle>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {[
              ["Shape psychology", dna.logoConstruction.shapePsychology],
              ["Clear space", dna.logoConstruction.clearSpace],
              ["Minimum digital", dna.logoConstruction.minimumSizes.digital],
              ["Minimum print", dna.logoConstruction.minimumSizes.print],
              ["Dark", dna.logoConstruction.usage.dark],
              ["Light", dna.logoConstruction.usage.light],
              ["Monochrome", dna.logoConstruction.usage.monochrome],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line bg-black/20 px-2.5 py-2">
                <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">{label}</p>
                <p className="mt-1 text-[10px] leading-relaxed text-fog">{value}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <SectionTitle index="04">Shape language</SectionTitle>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {[
              ["Motif", dna.shapes.motif],
              ["Geometry", dna.shapes.geometry],
              ["Pattern", dna.shapes.pattern],
              ["Supergraphic", dna.shapes.supergraphic],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line bg-black/20 px-2.5 py-2">
                <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">{label}</p>
                <p className="mt-1 text-[10px] leading-relaxed text-fog">{value}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <SectionTitle index="05">Voice</SectionTitle>
          <p className="mt-2 text-[11px] leading-relaxed text-fog">{dna.voice}</p>
          <p className="mt-1.5 text-[10px] leading-relaxed text-dim">
            <span className="font-mono text-fog">Tone</span> {dna.strategy.tone}
          </p>
        </div>

        {dna.styleDirection ? (
          <div>
            <SectionTitle index="06">Visual style direction</SectionTitle>
            <div className="mt-2 space-y-1 text-[10px] leading-relaxed text-dim">
              <p><span className="text-fog">Finish — </span>{dna.styleDirection.finish}</p>
              <p><span className="text-fog">Mood — </span>{dna.styleDirection.mood}</p>
              <p><span className="text-fog">Imagery — </span>{dna.styleDirection.imagery}</p>
              <p><span className="text-fog">Do — </span>{dna.styleDirection.dos.join(" · ")}</p>
              <p><span className="text-fog">Avoid — </span>{dna.styleDirection.donts.join(" · ")}</p>
            </div>
          </div>
        ) : null}

        {dna.kitApplications ? (
          <div>
            <SectionTitle index="07">Brand kit & applications</SectionTitle>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[...dna.kitApplications.deliverables, ...dna.kitApplications.applications].map((item) => (
                <span key={item} className="rounded-full border border-line bg-black/20 px-2 py-0.5 text-[9px] text-fog">{item}</span>
              ))}
            </div>
          </div>
        ) : null}

        <details className="rounded-lg border border-line bg-black/20 px-3 py-2">
          <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.14em] text-dim">
            Strategic rationale
          </summary>
          <div className="mt-2 space-y-2 text-[10px] leading-relaxed text-dim">
            <p><span className="text-fog">Archetype — </span>{dna.strategy.archetypeRationale}</p>
            <p><span className="text-fog">Palette — </span>{dna.rationale.palette}</p>
            <p><span className="text-fog">Fonts — </span>{dna.rationale.fonts}</p>
            <p><span className="text-fog">Shapes — </span>{dna.rationale.shapes}</p>
            <p><span className="text-fog">Voice — </span>{dna.rationale.voice}</p>
            <p><span className="text-fog">Avoid — </span>{dna.strategy.clichesToAvoid.join("; ")}</p>
          </div>
        </details>
      </div>
    </section>
  );
}
