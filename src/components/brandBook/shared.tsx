/** Shared primitives for the print-ready, programmatic Brand Book spreads. */

"use client";

import { useEffect, type ReactNode } from "react";
import type { ChatBrand, ChatLogo } from "@/lib/brandingStudio/studioTypes";

export type BookLogo = { url: string; label: string } | null;

/** Locked mark first, otherwise the highest-scored rendered logo. */
export function pickBookLogo(brand: ChatBrand): BookLogo {
  const ready = brand.logos.filter((logo) => logo.status === "ok" && logo.asset);
  const locked = brand.lockedLogoId
    ? ready.find((logo) => logo.id === brand.lockedLogoId || logo.asset?.id === brand.lockedLogoId)
    : undefined;
  const chosen = locked ?? ready.reduce<ChatLogo | undefined>((best, logo) =>
    !best || (logo.critique?.score ?? 0) > (best.critique?.score ?? 0) ? logo : best, undefined);
  return chosen?.asset ? { url: chosen.asset.url, label: chosen.conceptName || chosen.label } : null;
}

/** One stylesheet link for every font the book actually uses. */
export function useGoogleFonts(fonts: readonly string[]): void {
  const key = [...new Set(fonts.filter(Boolean))].join("|");
  useEffect(() => {
    if (typeof document === "undefined" || !key) return;
    const families = key.split("|")
      .map((font) => `family=${encodeURIComponent(font).replace(/%20/g, "+")}`)
      .join("&");
    let link = document.getElementById("brand-book-fonts") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "brand-book-fonts";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
  }, [key]);
}

/** Exact palette lookup with a deterministic paper/ink last resort. */
export function paletteHex(dna: ChatBrand["dna"], matcher: RegExp, fallback: string): string {
  return dna.colors.find((color) => matcher.test(color.role))?.hex ?? fallback;
}

export function Spread({
  id, index, title, children,
}: { id: string; index: string; title: string; children: ReactNode }) {
  return (
    <section
      id={id}
      className="brand-book-sheet break-after-page mb-8 overflow-hidden border border-[#161811]/10 bg-[#faf9f5] text-[#161811] shadow-[0_10px_40px_rgba(0,0,0,0.28)]"
    >
      <header className="brand-book-avoid-break flex items-baseline justify-between gap-4 border-b border-[#161811]/15 px-6 py-3">
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-[#161811]/55">{index}</span>
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em]">{title}</h2>
      </header>
      <div className="space-y-7 px-6 py-7">{children}</div>
    </section>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <h3 className="brand-book-avoid-break border-b border-[#161811]/10 pb-2 font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-[#161811]/60">
      {children}
    </h3>
  );
}

export function Tag({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span
      className="rounded-full border px-2 py-1 text-[10px]"
      style={color ? { borderColor: `${color}55`, backgroundColor: `${color}12` } : undefined}
    >
      {children}
    </span>
  );
}
