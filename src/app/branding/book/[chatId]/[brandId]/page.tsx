/** Dedicated zero-chrome Brand Book route for printing and PDF capture. */

import { notFound } from "next/navigation";
import BrandBookView from "@/components/brandBook/BrandBookView";
import { getChat, safeChatId } from "@/server/brandingStudio/studioChat/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BRAND_ID = /^brand_[A-Za-z0-9_-]{1,80}$/;

/** Root layout is shell-only here: no header, rail, chat thread or tabs. */
const ROUTE_CSS = `
html, body { display: block !important; height: auto !important; overflow: visible !important; background: #eae7df !important; }
@media print { html, body { width: 297mm; height: 210mm; overflow: hidden !important; } }
`;

type Context = {
  params: Promise<{ chatId: string; brandId: string }>;
  searchParams: Promise<{ autoprint?: string | string[]; orientation?: string | string[] }>;
};

export default async function BrandBookPrintPage({ params, searchParams }: Context) {
  const { chatId, brandId } = await params;
  if (!safeChatId(chatId) || !BRAND_ID.test(brandId)) notFound();
  const chat = await getChat(chatId);
  const brand = chat?.brands.find((item) => item.id === brandId);
  if (!brand) notFound();
  const query = await searchParams;
  const autoprint = query.autoprint === "1";
  const orientation = query.orientation === "portrait" || query.orientation === "landscape"
    ? query.orientation
    : undefined;

  return (
    <main>
      <style>{ROUTE_CSS}</style>
      <BrandBookView brand={brand} chatId={chatId} autoPrint={autoprint} orientation={orientation} />
    </main>
  );
}
