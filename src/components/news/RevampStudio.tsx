"use client";

/** Right-hand Columnist Revamp Studio: text-only editorial revamp + Image Source (zero AI image generation). */

import { useState } from "react";
import type {
  NewsRevampTarget,
  NewsStory,
  RevampArticle,
  RevampArticlePreview,
  RevampStage,
} from "@/lib/news/types";
import { copyText, downloadText } from "@/lib/news/download";
import type { NewsPhase } from "./useNewsStudio";

type Props = {
  article: RevampArticle | null;
  preview: RevampArticlePreview | null;
  revamps?: readonly RevampArticle[];
  stage: RevampStage | null;
  phase: NewsPhase;
  error: string | null;
  activeTarget: NewsRevampTarget | null;
  featuredStory: NewsStory | null;
  onSelectArticle?: (article: RevampArticle) => void;
  onRevamp: (target: NewsRevampTarget, story: NewsStory) => void;
  onRetry: () => void;
  onCancel: () => void;
  onDismissError: () => void;
  onClose?: () => void;
};

const STAGES: { id: RevampStage["stage"]; label: string }[] = [
  { id: "scrape", label: "Scrape Original" },
  { id: "rewrite", label: "Columnist Revamp" },
];

function fileBase(article: RevampArticle): string {
  return article.heading.slice(0, 70) || "revamp";
}

function StageRail({ stage }: { stage: RevampStage | null }) {
  const activeIndex = stage ? STAGES.findIndex((item) => item.id === stage.stage) : -1;
  return (
    <ol className="mt-5 grid grid-cols-2 gap-2" aria-label="Revamp progress">
      {STAGES.map((item, index) => {
        const done = activeIndex > index;
        const active = activeIndex === index;
        return (
          <li
            key={item.id}
            className={`rounded-lg border px-3 py-2 text-center text-[10.5px] font-medium transition-colors ${
              active
                ? "border-lime/50 bg-lime/10 text-lime"
                : done
                  ? "border-emerald-400/30 bg-emerald-400/[0.07] text-emerald-300"
                  : "border-line bg-panel-2/50 text-dim"
            }`}
          >
            <span aria-hidden="true" className="mr-1.5">{done ? "✓" : active ? "•" : "○"}</span>
            {item.label}
          </li>
        );
      })}
    </ol>
  );
}

function formatFormattedCopy(article: RevampArticle): string {
  const mediaPart = article.imageSource.url
    ? `${article.imageSource.url} · Article: ${article.imageSource.pageUrl}`
    : article.imageSource.pageUrl;
  return [
    "Revamp",
    `By Columnist: ${article.columnistName} (${article.columnistBeat})`,
    `Heading: ${article.heading}`,
    `Sub Heading: ${article.subHeading}`,
    "Description:",
    article.description,
    `Image Source: ${article.imageSource.credit} — ${mediaPart}`,
  ].join("\n\n");
}

export default function RevampStudio({
  article,
  preview,
  revamps = [],
  stage,
  phase,
  error,
  activeTarget,
  featuredStory,
  onSelectArticle,
  onRevamp,
  onRetry,
  onCancel,
  onDismissError,
  onClose,
}: Props) {
  const [copied, setCopied] = useState<"formatted" | "heading" | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const revamping = phase === "revamping";
  const shown = article ?? preview;

  const copy = async (kind: "formatted" | "heading") => {
    if (!shown) return;
    const value = kind === "heading" ? shown.heading : formatFormattedCopy(shown);
    try {
      await copyText(value);
      setCopied(kind);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(null), 1_700);
    } catch {
      setCopyFailed(true);
    }
  };

  const exportPlainText = () => {
    if (!shown) return;
    downloadText(`${fileBase(shown)}.txt`, formatFormattedCopy(shown), "text/plain;charset=utf-8");
  };

  const exportMarkdown = () => {
    if (!shown) return;
    const md = [
      `# ${shown.heading}`,
      `> ${shown.subHeading}`,
      `**By Columnist:** ${shown.columnistName} — *${shown.columnistBeat}*`,
      "",
      shown.description,
      "",
      "---",
      `**Image Source:** ${shown.imageSource.credit}${shown.imageSource.url ? ` · ${shown.imageSource.url}` : ""}`,
      `**Original Article:** [${shown.sourceName}](${shown.sourceUrl})`,
    ].join("\n\n");
    downloadText(`${fileBase(shown)}.md`, md, "text/markdown");
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[rgba(9,10,15,0.62)]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[rgba(12,14,20,0.78)] px-4 py-3 backdrop-blur-xl">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-dim">Columnist Revamp Desk</p>
          <p className="truncate text-[12px] font-medium text-chalk">
            {shown ? "Revamp" : revamping ? "Revamping article…" : "Ready to revamp"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {shown ? (
            <>
              <span className="hidden rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-[9px] font-medium text-fog sm:inline">
                {shown.wordCount} words
              </span>
              <span className="hidden rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[9px] font-semibold text-emerald-300 sm:inline">
                {shown.language === "es" ? "ES · Spanish" : "EN · US Print"}
              </span>
            </>
          ) : null}
          {onClose ? (
            <button type="button" onClick={onClose} aria-label="Close revamp desk" className="text-fog hover:text-chalk">
              ✕
            </button>
          ) : null}
        </div>
      </header>

      {revamps.length > 1 && onSelectArticle ? (
        <div className="studio-rail flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] bg-black/25 px-4 py-2">
          {revamps.map((item) => {
            const active = shown?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectArticle(item)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-medium transition ${
                  active
                    ? "border-lime/50 bg-lime/15 text-lime"
                    : "border-white/[0.08] bg-white/[0.03] text-fog hover:text-chalk"
                }`}
                title={`${item.columnistName}: ${item.heading}`}
              >
                {item.columnistName.split(",")[0]} · {item.heading.slice(0, 24)}
                {item.heading.length > 24 ? "…" : ""}
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && !shown ? (
          <div className="mx-4 mt-4 rounded-xl border border-red-400/25 bg-red-500/[0.06] px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[11px] leading-relaxed text-red-200">{error}</p>
              <button type="button" onClick={onDismissError} aria-label="Dismiss error" className="shrink-0 text-[10px] text-dim hover:text-chalk">
                ✕
              </button>
            </div>
            {activeTarget || featuredStory ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {activeTarget ? (
                  <button type="button" onClick={onRetry} className="btn px-2.5 py-1 text-[10px]">
                    Retry revamp
                  </button>
                ) : null}
                {featuredStory && !revamping ? (
                  <button
                    type="button"
                    onClick={() =>
                      onRevamp(
                        { storyId: featuredStory.id, rank: featuredStory.rank, headline: featuredStory.headline },
                        featuredStory,
                      )
                    }
                    className="btn px-2.5 py-1 text-[10px]"
                  >
                    Revamp #1 story
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {shown ? (
          <article className="mx-auto w-full max-w-3xl space-y-5 px-6 pb-10 pt-6">
            <div className="rounded-2xl border border-lime/25 bg-lime/[0.04] p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-lime">Revamp</p>
              <p className="mt-1 text-[12px] font-semibold text-chalk">
                By Columnist: <span className="text-lime">{shown.columnistName}</span>
              </p>
              <p className="text-[11px] text-fog">{shown.columnistBeat}</p>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">Heading</p>
              <h1 className="font-editorial mt-1 text-balance text-[26px] leading-[1.15] text-chalk sm:text-[32px]">
                {shown.heading}
              </h1>
            </div>

            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">Sub Heading</p>
              <p className="font-editorial mt-1 text-[15px] leading-relaxed text-fog">{shown.subHeading}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void copy("formatted")} className="btn btn-primary px-3 py-1.5 text-[10px]">
                {copied === "formatted" ? "Copied Revamp ✓" : "Copy Full Revamp"}
              </button>
              <button type="button" onClick={() => void copy("heading")} className="btn px-3 py-1.5 text-[10px]">
                {copied === "heading" ? "Heading copied ✓" : "Copy Heading"}
              </button>
              <button type="button" onClick={exportPlainText} className="btn px-3 py-1.5 text-[10px]">
                Export .txt
              </button>
              <button type="button" onClick={exportMarkdown} className="btn px-3 py-1.5 text-[10px]">
                Export Markdown
              </button>
              <a
                href={shown.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn px-2.5 py-1.5 text-[10px]"
              >
                Original: {shown.sourceName} ↗
              </a>
              {copyFailed ? <span className="text-[10px] text-amber-300">Copy failed — select text manually.</span> : null}
            </div>

            <div className="border-t border-line pt-4">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">Description</p>
              <div className="space-y-4">
                {shown.paragraphs.map((para, idx) => (
                  <p key={idx} className="text-[13.5px] leading-[1.85] text-fog">
                    {para}
                  </p>
                ))}
              </div>
            </div>

            <div className="glass-panel rounded-xl p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">Image Source</p>
              <p className="mt-1.5 text-[12px] font-medium text-chalk">
                Credit: {shown.imageSource.credit}
              </p>
              {shown.imageSource.caption ? (
                <p className="mt-1 text-[11px] text-fog">{shown.imageSource.caption}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
                {shown.imageSource.url ? (
                  <a
                    href={shown.imageSource.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-lime underline-offset-2 hover:underline"
                  >
                    Original Image URL ↗
                  </a>
                ) : (
                  <span className="text-dim">No image URL exposed by publisher</span>
                )}
                <a
                  href={shown.imageSource.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-fog underline-offset-2 hover:text-chalk hover:underline"
                >
                  Original Article Page ↗
                </a>
              </div>
            </div>
          </article>
        ) : revamping ? (
          <div className="mx-auto w-full max-w-3xl px-4 pb-8 pt-5 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-medium text-lime" aria-live="polite">
                {stage?.label ?? "Working on the revamp…"}
              </p>
              <button type="button" onClick={onCancel} className="btn px-2.5 py-1 text-[10px]">
                Cancel
              </button>
            </div>
            <StageRail stage={stage} />
            {stage?.detail ? <p className="mt-2 text-[10px] leading-relaxed text-dim">{stage.detail}</p> : null}
            {activeTarget ? (
              <p className="mt-5 border-t border-line pt-4 text-[12px] leading-relaxed text-fog">
                {activeTarget.headline}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
            <div className="grid h-14 w-14 place-items-center rounded-2xl border border-line bg-panel-2/70 text-[16px] font-semibold text-lime">
              NR
            </div>
            <h2 className="mt-4 text-[17px] font-semibold tracking-tight text-chalk">Columnist Revamp Desk</h2>
            <p className="mt-2 text-[12px] leading-relaxed text-fog">
              Select any story on the left. The studio scrapes the original article and delivers a text-only revamp with
              By Columnist, Heading, Sub Heading, Description, and Image Source (no AI image generation).
            </p>
            {featuredStory ? (
              <div className="mt-6 w-full rounded-xl border border-line bg-panel-2/50 p-3 text-left">
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-dim">Story #{featuredStory.rank}</p>
                <p className="mt-1 line-clamp-2 text-[12px] font-medium leading-snug text-chalk">{featuredStory.headline}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onRevamp(
                        { storyId: featuredStory.id, rank: featuredStory.rank, headline: featuredStory.headline },
                        featuredStory,
                      )
                    }
                    className="btn btn-primary px-3 py-1.5 text-[11px]"
                  >
                    Revamp This Story
                  </button>
                  <a
                    href={featuredStory.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-dim hover:text-chalk"
                  >
                    Read original ↗
                  </a>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
