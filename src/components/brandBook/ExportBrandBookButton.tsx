/** Export Brand Book PDF, with a graceful window.print() fallback. */

"use client";

import { useState } from "react";
import type { ChatBrand } from "@/lib/brandingStudio/studioTypes";

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "brand";
}

export default function ExportBrandBookButton({ chatId, brand }: { chatId: string; brand: ChatBrand }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const exportPdf = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(
        `/api/branding/chats/${encodeURIComponent(chatId)}/brands/${encodeURIComponent(brand.id)}/pdf`,
        { cache: "no-store" },
      );
      if (response.status === 501) {
        const data = (await response.json().catch(() => ({}))) as { fallbackPrintUrl?: string };
        const url = data.fallbackPrintUrl || `/branding/book/${chatId}/${brand.id}?autoprint=1`;
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      if (!response.ok) throw new Error("export failed");
      const blob = await response.blob();
      if (!blob.size) throw new Error("empty pdf");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${slugify(brand.profile.name)}-brand-guidelines.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="brand-book-export inline-flex flex-col">
      <button type="button" onClick={() => void exportPdf()} disabled={busy} className="btn btn-primary px-3 py-1.5 text-[10px]">
        {busy ? "Generating PDF..." : "Export Brand Book PDF"}
      </button>
      {failed ? <span className="mt-1 text-[9px] text-red-300">Could not export. Try the print view.</span> : null}
    </span>
  );
}
