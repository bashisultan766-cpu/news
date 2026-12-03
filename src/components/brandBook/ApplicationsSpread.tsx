/** Spread 05 — imagery direction and the adaptive collateral gallery. */

import type { CollateralCategory, ImageryCategory } from "@/lib/brandingStudio/types";
import type { ChatBrand, CollateralAsset } from "@/lib/brandingStudio/studioTypes";
import { Label, Spread, paletteHex, type BookLogo } from "./shared";

const GROUPS: CollateralCategory[] = ["packaging", "stationery", "uniform", "environment"];

function categoryOf(kind: string): CollateralCategory {
  if (/sign|storefront|billboard|decal|menu|environment/.test(kind)) return "environment";
  if (/apron|uniform|tote|garment|woven/.test(kind)) return "uniform";
  if (/box|bag|cup|sleeve|label|tag|package|veil|tissue/.test(kind)) return "packaging";
  return "stationery";
}

function imageryOf(brand: ChatBrand): ImageryCategory[] {
  const dna = brand.dna;
  if (dna.imageryDirection?.categories?.length) return dna.imageryDirection.categories.slice(0, 6);
  const imagery = dna.styleDirection?.imagery || dna.shapes.usage || "One focal brand mass in the exact palette.";
  const dont = dna.styleDirection?.donts?.[0] || "No stock imagery, gradients or off-palette props.";
  return [
    { title: "Portrait / Subject", doGuideline: imagery, dontGuideline: dont },
    { title: "Product Photography", doGuideline: `${imagery} Grounded contact shadow.`, dontGuideline: dont },
    { title: "Interior / Environment", doGuideline: `${brand.profile.name} in an authentic ${brand.profile.industry || "category"} setting.`, dontGuideline: dont },
    { title: "Social Media Aesthetic", doGuideline: imagery, dontGuideline: dont },
    { title: "Texture & Material", doGuideline: "Matte tactile finishes in exact Brand DNA hexes.", dontGuideline: dont },
  ];
}

export default function ApplicationsSpread({ brand, logo }: { brand: ChatBrand; logo: BookLogo }) {
  const dna = brand.dna;
  const accent = paletteHex(dna, /accent/i, "#2F7A63");
  const plan = new Map(dna.adaptiveCollateralPlan?.map((item) => [item.kind, item]) ?? []);
  const assets = brand.collateral.filter((item): item is CollateralAsset & { asset: NonNullable<CollateralAsset["asset"]> } =>
    item.status === "ok" && Boolean(item.asset));

  return (
    <Spread id="bb-applications" index="07" title="Applications & imagery direction">
      <div>
        <Label>Imagery direction · do / don't</Label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {imageryOf(brand).map((category) => (
            <article key={category.title} className="brand-book-avoid-break border border-[#161811]/10 p-3">
              <p className="text-[11px] font-semibold">{category.title}</p>
              <p className="mt-2 text-[10px] leading-relaxed"><span className="font-mono font-semibold" style={{ color: accent }}>DO </span>{category.doGuideline}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-[#161811]/60"><span className="font-mono font-semibold text-[#b3342a]">DON'T </span>{category.dontGuideline}</p>
            </article>
          ))}
        </div>
      </div>

      <div>
        <Label>Adaptive collateral gallery · exact locked mark</Label>
        <div className="mt-3 flex items-center gap-3 text-[10px] text-[#161811]/60">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo.url} alt={logo.label} className="h-10 w-10 border border-[#161811]/10 object-contain" />
          ) : null}
          <span>{assets.length} rendered {assets.length === 1 ? "piece" : "pieces"} · grouped by application category</span>
        </div>
        {assets.length === 0 ? (
          <p className="mt-4 border border-dashed border-[#161811]/20 p-6 text-center text-[11px] text-[#161811]/55">
            No collateral renders yet. Generated pieces appear here with the locked logo applied.
          </p>
        ) : (
          <div className="mt-4 space-y-6">
            {GROUPS.map((group) => {
              const items = assets.filter((item) => (plan.get(item.kind)?.category ?? categoryOf(item.kind)) === group);
              if (!items.length) return null;
              return (
                <div key={group}>
                  <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#161811]/55">{group}</p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((item) => (
                      <figure key={item.id} className="brand-book-avoid-break border border-[#161811]/10 p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={item.asset.url} alt={item.label} className="aspect-[4/3] w-full border border-[#161811]/5 object-cover" />
                        <figcaption className="mt-2">
                          <p className="text-[11px] font-semibold">{item.label}</p>
                          <p className="mt-1 text-[9px] leading-relaxed text-[#161811]/60">{plan.get(item.kind)?.artDirection || item.conceptName || item.kind}</p>
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Spread>
  );
}
