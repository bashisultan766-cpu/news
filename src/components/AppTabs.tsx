"use client";

/** Minimal 56px studio header. Diagnostics live only in the settings modal. */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import MailCallLogo from "@/components/news/MailCallLogo";

/** "news" builds ship the MailCall Newspaper tool only. */
const isNewsMode = process.env.NEXT_PUBLIC_APP_MODE === "news";

const ALL_TABS = [
  { href: "/", label: "Branding Studio" },
  { href: "/news-revamp", label: "MailCall Newspaper" },
] as const;

const TABS = isNewsMode ? ALL_TABS.filter((tab) => tab.href !== "/") : ALL_TABS;

type Diagnostics = {
  engine: string;
  geminiKeys: number | null;
  cloudflare: number | null;
  textModel: string;
  imageProvider: string;
  imageModel: string;
};

const EMPTY: Diagnostics = {
  engine: "Checking",
  geminiKeys: null,
  cloudflare: null,
  textModel: "—",
  imageProvider: "—",
  imageModel: "—",
};

export default function AppTabs() {
  const pathname = usePathname() ?? "/";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostics>(EMPTY);

  useEffect(() => {
    if (pathname.startsWith("/branding/book/")) return;
    let cancelled = false;
    const load = async () => {
      const [news, branding] = await Promise.allSettled([
        fetch("/api/news/status", { cache: "no-store" }),
        fetch("/api/branding/status", { cache: "no-store" }),
      ]);
      if (cancelled) return;
      const next = { ...EMPTY };
      if (news.status === "fulfilled" && news.value.ok) {
        const row = (await news.value.json().catch(() => ({}))) as { engine?: { online?: boolean } };
        next.engine = row.engine?.online === true ? "Online" : "Offline";
      }
      if (branding.status === "fulfilled" && branding.value.ok) {
        const row = (await branding.value.json().catch(() => ({}))) as {
          geminiKeys?: { total?: number };
          imageAccounts?: { available?: number; total?: number };
          textModel?: string;
          imageProvider?: string;
          imageModel?: string;
        };
        next.geminiKeys = typeof row.geminiKeys?.total === "number" ? row.geminiKeys.total : null;
        next.cloudflare = typeof row.imageAccounts?.available === "number"
          ? row.imageAccounts.available
          : typeof row.imageAccounts?.total === "number" ? row.imageAccounts.total : null;
        next.textModel = row.textModel ?? "—";
        next.imageProvider = row.imageProvider ?? "—";
        next.imageModel = row.imageModel ?? "—";
      }
      setDiagnostics(next);
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pathname]);

  // Dedicated brand-book print/PDF routes carry zero app chrome.
  if (pathname.startsWith("/branding/book/")) return null;

  return (
    <>
      <header className="relative z-30 shrink-0 border-b border-white/[0.07] bg-[rgba(12,14,20,0.78)] backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-[1800px] items-center gap-4 px-4 sm:px-6">
          <Link
            href={isNewsMode ? "/news-revamp" : "/"}
            className="flex shrink-0 items-center gap-2.5"
            aria-label={isNewsMode ? "MailCall Newspaper home" : "Brand Forge home"}
          >
            {isNewsMode ? (
              <>
                <MailCallLogo size="sm" />
                <span className="text-[13px] font-bold uppercase tracking-[0.12em] text-chalk">
                  MailCall Newspaper
                </span>
              </>
            ) : (
              <>
                <span className="grid h-8 w-8 place-items-center rounded-xl border border-white/[0.12] bg-gradient-to-br from-white/[0.14] to-white/[0.03] text-[12px] font-bold tracking-tight text-chalk">
                  BF
                </span>
                <span className="text-[13px] font-bold uppercase tracking-[0.16em] text-chalk">Brand Forge</span>
              </>
            )}
          </Link>

          <nav aria-label="Workspace" className="mx-auto flex items-center rounded-full border border-white/[0.07] bg-black/25 p-1">
            {TABS.map((tab) => {
              const active = tab.href === "/"
                ? pathname === "/"
                : pathname.startsWith(tab.href) || (isNewsMode && pathname === "/");
              const isMailCall = tab.href === "/news-revamp";
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={`inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition-all sm:px-5 ${
                    active
                      ? isMailCall
                        ? "border border-red-500/35 bg-red-600/20 text-chalk shadow-[0_0_20px_rgba(220,38,38,0.18)]"
                        : "bg-white/[0.11] text-chalk shadow-[0_0_20px_rgba(255,255,255,0.05)]"
                      : "text-dim hover:text-fog"
                  }`}
                >
                  {isMailCall ? <MailCallLogo size="xs" /> : null}
                  {tab.label}
                </Link>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Settings"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-white/[0.07] text-[13px] text-dim transition hover:border-white/20 hover:text-chalk"
          >
            ⚙
          </button>
        </div>
      </header>

      {settingsOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setSettingsOpen(false)} aria-label="Close settings" />
          <div className="glass-panel relative z-10 w-full max-w-md p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[13px] font-semibold text-chalk">Settings</h2>
                <p className="mt-0.5 text-[10px] text-dim">Preferences &amp; internal diagnostics</p>
              </div>
              <button type="button" className="text-dim transition hover:text-chalk" onClick={() => setSettingsOpen(false)} aria-label="Close">✕</button>
            </div>
            <div className="space-y-2.5">
              {[
                ["Research service", diagnostics.engine],
                ["Gemini keys", diagnostics.geminiKeys === null ? "—" : String(diagnostics.geminiKeys)],
                ["Cloudflare accounts", diagnostics.cloudflare === null ? "—" : `${diagnostics.cloudflare}`],
                ["Text model", diagnostics.textModel],
                ["Image provider", diagnostics.imageProvider],
                ["Image model", diagnostics.imageModel],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                  <span className="text-[11px] text-fog">{label}</span>
                  <span className="mono-code max-w-[60%] truncate text-right text-dim">{value}</span>
                </div>
              ))}
            </div>
            <p className="mt-4 text-[10px] leading-relaxed text-dim">
              These indicators are for support and diagnostics. Your workspace stays focused on the work itself.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
