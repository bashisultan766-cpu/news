/** Print-ready Brand Book: five programmatic editorial spreads, no canvas. */

"use client";

import { useEffect } from "react";
import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";
import ExportBrandBookButton from "./ExportBrandBookButton";
import CoverSpread from "./CoverSpread";
import StrategySpread from "./StrategySpread";
import AudienceVoiceSpread from "./AudienceVoiceSpread";
import LogoSystemSpread from "./LogoSystemSpread";
import ColorTypographySpread from "./ColorTypographySpread";
import DesignToolkitSpread from "./DesignToolkitSpread";
import ApplicationsSpread from "./ApplicationsSpread";
import SocialGovernanceSpread from "./SocialGovernanceSpread";
import { pickBookLogo } from "./shared";
import { planBrandBook, type BookSectionId } from "@/lib/brandingStudio/brandBookPlan";

const SPREAD_ID: Record<BookSectionId, string> = {
  cover: "bb-cover",
  strategy: "bb-strategy",
  audience: "bb-audience-voice",
  logo: "bb-logo-system",
  colour: "bb-colour-type",
  toolkit: "bb-design-toolkit",
  applications: "bb-applications",
  social: "bb-social-governance",
  governance: "bb-social-governance",
};

/** Step 5 can print or PDF this tree directly: one physical page per spread. */
function printCss(orientation: "portrait" | "landscape"): string {
  return `
@page { size: A4 ${orientation}; margin: 0; }
@media print {
  html, body, .brand-book { background: #ffffff !important; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .brand-book-nav, .brand-book-export { display: none !important; }
  .brand-book { padding: 0 !important; }
  .brand-book-sheet { box-shadow: none !important; margin: 0 !important; border: 0 !important; padding: 4mm 6mm !important; zoom: 0.86; }
  .brand-book-sheet > div:last-child { padding-top: 4mm !important; padding-bottom: 4mm !important; }
  .brand-book-sheet .space-y-7 > * + * { margin-top: 0.45rem !important; }
  .brand-book-avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .brand-book-sheet article, .brand-book-sheet section { break-inside: avoid; page-break-inside: avoid; }
  .break-after-page { break-after: page; page-break-after: always; }
  .brand-book-sheet:last-of-type { break-after: auto; page-break-after: auto; }
}`;
}

export default function BrandBookView({ brand, chatId, autoPrint = false, orientation }: {
  brand: ChatBrand;
  chatId: string;
  /** Print-route fallback: wait for fonts and images, then open the print dialog. */
  autoPrint?: boolean;
  /** Explicit override; otherwise inferred from the brand's industry. */
  orientation?: "portrait" | "landscape";
}) {
  const logo = pickBookLogo(brand);
  const dna = brand.dna;
  const plan = planBrandBook(brand);
  const pageOrientation = orientation ?? plan.orientation;
  const has = (id: BookSectionId): boolean => plan.sections.some((section) => section.id === id);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const wait = <T,>(promise: Promise<T>) => Promise.race([
      promise.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
    void (async () => {
      await wait(document.fonts?.ready ?? Promise.resolve());
      await wait(Promise.all([...document.images].map((image) => image.complete
        ? Promise.resolve()
        : new Promise((resolve) => {
            image.addEventListener("load", resolve, { once: true });
            image.addEventListener("error", resolve, { once: true });
          }))));
      if (cancelled) return;
      // Page-level overflow detection: a spread whose content exceeds its page
      // is reported, never silently printed as a clipped page.
      // A4 at 96dpi: 210mm ≈ 794px tall (landscape), 297mm ≈ 1123px (portrait).
      // Screen sheets render at a narrower width than A4 and wrap more; the
      // print stylesheet also zooms to 0.86. Scale the threshold accordingly.
      const pageLimit = (pageOrientation === "landscape" ? 790 : 1120) * 2.1;
      const overflowing = [...document.querySelectorAll<HTMLElement>(".brand-book-sheet")]
        .filter((sheet) => sheet.scrollHeight > pageLimit)
        .map((sheet) => sheet.id);
      document.documentElement.dataset.brandBookOverflow = overflowing.length ? overflowing.join(",") : "0";
      document.documentElement.dataset.brandBookPages = String(document.querySelectorAll(".brand-book-sheet").length);
      // Playwright and the print fallback both wait for this marker.
      document.documentElement.dataset.brandBookReady = "1";
      if (autoPrint) window.print();
    })();
    return () => { cancelled = true; };
  }, [autoPrint, pageOrientation]);

  return (
    <article className="brand-book mx-auto w-full max-w-5xl bg-[#eae7df] p-3 sm:p-5">
      <style>{printCss(pageOrientation)}</style>
      <nav aria-label="Brand Book sections" className="brand-book-nav sticky top-0 z-10 mb-5 flex flex-wrap gap-2 border border-[#161811]/10 bg-[#faf9f5]/95 p-2 backdrop-blur">
        {plan.sections.map((section) => (
          <a
            key={section.id}
            href={`#${SPREAD_ID[section.id]}`}
            title={section.reason}
            className="px-2 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-[#161811]/65 hover:text-[#161811]"
          >
            {section.label}
          </a>
        ))}
      </nav>
      <div data-brand-book-plan={plan.sections.map((section) => section.id).join(",")} className="brand-book-qa hidden" />
      <header className="mb-6 flex items-end justify-between gap-4 px-1">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-[#161811]/50">The brand book</p>
          <p className="mt-1 text-[13px] font-semibold">{brand.profile.name}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#161811]/50">
            {dna.strategy.archetype} · {new Date(dna.createdAt).getFullYear() || new Date().getFullYear()}
          </p>
          <ExportBrandBookButton chatId={chatId} brand={brand} />
        </div>
      </header>
      {has("cover") ? <CoverSpread brand={brand} logo={logo} /> : null}
      {has("strategy") ? <StrategySpread brand={brand} logo={logo} /> : null}
      {has("audience") ? <AudienceVoiceSpread brand={brand} /> : null}
      {has("logo") ? <LogoSystemSpread dna={dna} brandName={brand.profile.name} logo={logo} /> : null}
      {has("colour") ? <ColorTypographySpread dna={dna} /> : null}
      {has("toolkit") ? <DesignToolkitSpread dna={dna} /> : null}
      {has("applications") ? <ApplicationsSpread brand={brand} logo={logo} /> : null}
      {has("social") || has("governance") ? <SocialGovernanceSpread brand={brand} logo={logo} /> : null}
      {plan.warnings.length ? (
        <p className="brand-book-qa px-6 pb-6 font-mono text-[9px] text-[#161811]/60">
          QA NOTICE: {plan.warnings.join(" ")}
        </p>
      ) : null}
    </article>
  );
}
