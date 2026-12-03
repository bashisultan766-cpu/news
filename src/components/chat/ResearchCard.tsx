"use client";

import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";

export default function ResearchCard({ brand }: { brand: ChatBrand }) {
  const research = brand.marketResearch;
  if (!research) return null;
  const live = (source: string) => source === "live-web";
  return (
    <section className="card p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-dim">Market & 2026 research</h3>
          <p className="mt-1 text-[11px] text-fog">
            {research.industry || "Category"} · {research.products || "Products"} · {research.market}
          </p>
        </div>
        <span className="rounded-full border border-white/10 px-2 py-0.5 text-[9px] text-dim">
          {research.competitorLandscape.filter((item) => live(item.source)).length > 0 ? "Live market context" : "Model analysis"}
        </span>
      </div>

      <div className="space-y-3">
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">Competitor benchmarks</p>
          <div className="mt-1.5 space-y-1">
            {research.competitorLandscape.slice(0, 6).map((item) => (
              <div key={item.name} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-black/20 px-2.5 py-1.5">
                <span className="text-[10px] font-medium text-chalk">{item.name}</span>
                <span className="text-right text-[9px] leading-relaxed text-dim">{item.positioning}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">2026 direction</p>
            <ul className="mt-1 space-y-1 text-[10px] leading-relaxed text-fog">
              {research.visualTrends.slice(0, 5).map((item) => <li key={item.trend}>• {item.trend}</li>)}
            </ul>
          </div>
          <div>
            <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">Avoid in this category</p>
            <ul className="mt-1 space-y-1 text-[10px] leading-relaxed text-fog">
              {research.clichesToAvoid.slice(0, 5).map((item) => <li key={item.cliche}>• {item.cliche}</li>)}
            </ul>
          </div>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-dim">Differentiation</p>
          <p className="mt-1 text-[10px] leading-relaxed text-fog">{research.differentiation}</p>
          <p className="mt-1.5 text-[9px] leading-relaxed text-dim">Audience · {research.audience}</p>
        </div>
        <p className="text-[9px] leading-relaxed text-dim">{research.caveat}</p>
      </div>
    </section>
  );
}
