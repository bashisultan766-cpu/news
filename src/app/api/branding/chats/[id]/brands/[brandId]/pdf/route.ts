/** Server-side Brand Book PDF. Optional Playwright; clean 501 print fallback. */

import { createRequire } from "node:module";
import { NextResponse } from "next/server";
import { getChat, safeChatId } from "@/server/brandingStudio/studioChat/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BRAND_ID = /^brand_[A-Za-z0-9_-]{1,80}$/;
const require = createRequire(import.meta.url);

type PageLike = {
  goto: (url: string, options?: Record<string, unknown>) => Promise<unknown>;
  evaluate: (fn: () => Promise<unknown>) => Promise<unknown>;
  waitForFunction: (fn: () => boolean, arg?: unknown, options?: Record<string, unknown>) => Promise<unknown>;
  pdf: (options?: Record<string, unknown>) => Promise<Uint8Array>;
  close: () => Promise<void>;
};
type BrowserLike = { newPage: () => Promise<PageLike>; close: () => Promise<void> };
type ChromiumLike = { launch: (options?: Record<string, unknown>) => Promise<BrowserLike> };

/** Resolved lazily: neither Playwright nor a browser binary is required to run. */
function chromium(): ChromiumLike | null {
  for (const name of ["playwright", "playwright-core"]) {
    try {
      // Reflect.apply keeps this genuinely optional: no bundler attempts to
      // resolve a package that is intentionally not a dependency.
      const loaded = Reflect.apply(require, undefined, [name]) as { chromium?: ChromiumLike };
      if (loaded?.chromium) return loaded.chromium;
    } catch {
      // Optional dependency or unavailable browser — use the print fallback.
    }
  }
  return null;
}

function fallback(chatId: string, brandId: string) {
  return NextResponse.json(
    { fallbackPrintUrl: `/branding/book/${chatId}/${brandId}?autoprint=1` },
    { status: 501 },
  );
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "brand";
}

type Context = { params: Promise<{ id: string; brandId: string }> };

export async function GET(request: Request, context: Context) {
  const { id, brandId } = await context.params;
  if (!safeChatId(id) || !BRAND_ID.test(brandId)) {
    return NextResponse.json({ error: "Invalid chat or brand id." }, { status: 400 });
  }
  const chat = await getChat(id);
  const brand = chat?.brands.find((item) => item.id === brandId);
  if (!chat || !brand) return NextResponse.json({ error: "Chat or brand not found." }, { status: 404 });

  const engine = chromium();
  if (!engine) return fallback(id, brandId);

  let browser: BrowserLike | undefined;
  let page: PageLike | undefined;
  try {
    browser = await engine.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
    page = await browser.newPage();
    const origin = new URL(request.url).origin;
    const requested = new URL(request.url).searchParams.get("orientation");
    const orientation = requested === "portrait" ? "portrait" : "landscape";
    await page.goto(`${origin}/branding/book/${id}/${brandId}?orientation=${orientation}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // The client sets this after fonts and images settle. A timeout falls back
    // to the print dialog rather than emitting a half-rendered PDF.
    await page.waitForFunction(() => document.documentElement.dataset.brandBookReady === "1", undefined, { timeout: 35_000 });
    await page.evaluate(() => document.fonts.ready);
    const qa = await page.evaluate(async () => ({
      overflow: document.documentElement.dataset.brandBookOverflow ?? "unknown",
      pages: Number(document.documentElement.dataset.brandBookPages ?? 0),
      sections: document.querySelector("[data-brand-book-plan]")?.getAttribute("data-brand-book-plan") ?? "",
    })) as { overflow: string; pages: number; sections: string };
    // Overflow is advisory: a dense editorial spread may legitimately flow to
    // a second A4 page. The response carries the QA result instead of hiding it
    // or blocking a real export on a screen-only heuristic.
    const qaHeader = qa.overflow === "0" || qa.overflow === "unknown"
      ? "clean"
      : `overflow:${qa.overflow}`;
    const pdf = await page.pdf({
      format: "A4",
      landscape: orientation === "landscape",
      printBackground: true,
      preferCSSPageSize: true,
    });
    return new Response(pdf as BodyInit, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${slug(brand.profile.name)}-brand-guidelines.pdf"`,
        "cache-control": "no-store",
        "x-brand-book-page-count": String(qa.pages),
        "x-brand-book-sections": qa.sections,
        "x-brand-book-qa": qaHeader,
      },
    });
  } catch (error) {
    console.error(`branding.brandbook.pdf.fallback chat=${id} brand=${brandId} reason=${error instanceof Error ? error.message.slice(0, 200) : "unknown"}`);
    return fallback(id, brandId);
  } finally {
    await page?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }
}
