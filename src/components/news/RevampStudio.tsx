"use client";

/** Right-hand media studio: rewrite progress, generated cover and inline visuals. */

import { useState } from "react";
import type {
  NewsRevampTarget,
  NewsStory,
  RevampArticle,
  RevampArticlePreview,
  RevampBlock,
  RevampImage,
  RevampStage,
} from "@/lib/news/types";
import { copyText, downloadImage, downloadText } from "@/lib/news/download";
import type { NewsPhase } from "./useNewsStudio";

type Props = {
  article: RevampArticle | null;
  preview: RevampArticlePreview | null;
  stage: RevampStage | null;
  phase: NewsPhase;
  error: string | null;
  activeTarget: NewsRevampTarget | null;
  featuredStory: NewsStory | null;
  onRevamp: (target: NewsRevampTarget, story: NewsStory) => void;
  onRetry: () => void;
  onCancel: () => void;
  onDismissError: () => void;
  onClose?: () => void;
};

const STAGES: { id: RevampStage["stage"]; label: string }[] = [
  { id: "scrape", label: "Extract" },
  { id: "rewrite", label: "Rewrite" },
  { id: "vision", label: "Vision" },
  { id: "render", label: "Render" },
];

function fileBase(article: RevampArticle, suffix: string): string {
  return `${article.headline.slice(0, 70)}-${suffix}`;
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function VisionDetails({ images }: { images: RevampImage[] }) {
  if (images.length === 0) return null;
  return (
    <details className="mt-8 rounded-xl border border-line bg-panel-2/50">
      <summary className="cursor-pointer list-none px-4 py-3 text-[11px] font-medium text-fog marker:hidden">
        How the {images.length} visual{images.length === 1 ? " was" : "s were"} rebuilt
      </summary>
      <div className="space-y-4 border-t border-line px-4 py-4">
        {images.map((image, index) => (
          <div key={image.id} className="rounded-lg border border-line bg-canvas/70 p-3">
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-dim">
              <span className="font-semibold text-fog">
                Visual {index + 1} · {image.role}
              </span>
              <span>
                · {image.mode === "reference_edit" ? "Reference edit" : "Vision-guided fallback"}
              </span>
              {image.scene?.cameraFraming ? <span>· {image.scene.cameraFraming}</span> : null}
              {image.scene?.lighting ? <span>· {image.scene.lighting}</span> : null}
            </div>
            <p className="mt-2 max-h-52 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-fog">
              {image.prompt || "No prompt was retained for this visual."}
            </p>
            {image.original?.url ? (
              <a
                href={image.original.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block text-[10px] text-dim underline-offset-2 hover:text-chalk hover:underline"
              >
                Original source visual ↗
              </a>
            ) : null}
          </div>
        ))}
        <p className="text-[10px] leading-relaxed text-dim">
          Every visual is rebuilt from the original source image as a direct reference edit, or from an
          objective vision description when no usable reference exists. Composition, subjects and setting are
          preserved; no props or scene elements are invented. The original frame is never copied or republished.
        </p>
      </div>
    </details>
  );
}

function StageRail({ stage }: { stage: RevampStage | null }) {
  const activeIndex = stage ? STAGES.findIndex((item) => item.id === stage.stage) : -1;
  return (
    <ol className="mt-5 grid grid-cols-4 gap-1.5" aria-label="Revamp progress">
      {STAGES.map((item, index) => {
        const done = activeIndex > index;
        const active = activeIndex === index;
        return (
          <li
            key={item.id}
            className={`rounded-lg border px-2 py-1.5 text-center text-[10px] font-medium transition-colors ${
              active
                ? "border-lime/50 bg-lime/10 text-lime"
                : done
                  ? "border-emerald-400/30 bg-emerald-400/[0.07] text-emerald-300"
                  : "border-line bg-panel-2/50 text-dim"
            }`}
          >
            <span aria-hidden="true" className="mr-1">{done ? "✓" : active ? "•" : "○"}</span>
            {item.label}
          </li>
        );
      })}
    </ol>
  );
}

function DownloadButton({ url, name, label }: { url: string; name: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        setFailed(false);
        void downloadImage(url, name)
          .catch(() => setFailed(true))
          .finally(() => setBusy(false));
      }}
      className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-black/55 px-2 py-1 text-[10px] font-medium text-chalk backdrop-blur transition hover:border-white/30 hover:bg-black/70 disabled:opacity-60"
    >
      {failed ? "Retry download" : busy ? "Downloading…" : label}
    </button>
  );
}

function PreviewBody({ preview }: { preview: RevampArticlePreview }) {
  return (
    <div className="studio-enter">
      <h1 className="mt-5 text-balance text-[24px] font-semibold leading-tight tracking-tight text-chalk">
        {preview.headline}
      </h1>
      {preview.dek ? <p className="mt-2 text-[13px] leading-relaxed text-fog">{preview.dek}</p> : null}
      <div className="mt-6 space-y-4 border-t border-line pt-5">
        {preview.blocks.slice(0, 4).map((block, index) =>
          block.type === "heading" ? (
            <h2 key={index} className="text-[14px] font-semibold text-chalk">{block.text}</h2>
          ) : block.type === "paragraph" ? (
            <p key={index} className="text-[12.5px] leading-relaxed text-fog">{block.text}</p>
          ) : null,
        )}
      </div>
    </div>
  );
}

export default function RevampStudio({
  article,
  preview,
  stage,
  phase,
  error,
  activeTarget,
  featuredStory,
  onRevamp,
  onRetry,
  onCancel,
  onDismissError,
  onClose,
}: Props) {
  const [copied, setCopied] = useState<"headline" | "article" | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const revamping = phase === "revamping";

  const copy = async (kind: "headline" | "article") => {
    if (!article) return;
    const value =
      kind === "headline"
        ? article.headline
        : article.blocks
            .map((block) => {
              if (block.type === "heading") return `\n\n${block.text}\n`;
              if (block.type === "paragraph") return `\n${block.text}\n`;
              return "";
            })
            .join("")
            .trim();
    try {
      await copyText(value);
      setCopied(kind);
      setCopyFailed(false);
      window.setTimeout(() => setCopied(null), 1_700);
    } catch {
      setCopyFailed(true);
    }
  };

  const exportMarkdown = () => {
    if (!article) return;
    const body = article.blocks
      .map((block) => {
        if (block.type === "heading") return `\n\n## ${block.text}\n`;
        if (block.type === "paragraph") return `\n${block.text}\n`;
        const image = article.images.find((item) => item.id === block.imageId);
        return image ? `\n![${image.alt || "Editorial visual"}](${image.url})\n` : "";
      })
      .join("")
      .trim();
    const markdown = `# ${article.headline}\n\n${article.dek}\n\n${body}\n\n---\n\nSource: [${article.sourceName}](${article.sourceUrl})\n`;
    downloadText(`${fileBase(article, "article")}.md`, markdown, "text/markdown");
  };

  const header = (
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[rgba(12,14,20,0.78)] px-4 py-3 backdrop-blur-xl">
      <div className="min-w-0">
        <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-dim">Media studio</p>
        <p className="truncate text-[12px] font-medium text-chalk">
          {article ? "Revamped story" : revamping ? "Revamping story" : "Ready to revamp"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {article ? (
          <span className="hidden rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[9px] font-semibold text-emerald-300 sm:inline">
            {article.basis === "full-article" ? "Full article" : "Verified summary"}
          </span>
        ) : null}
        {onClose ? (
          <button type="button" onClick={onClose} aria-label="Close media studio" className="text-fog hover:text-chalk">
            ✕
          </button>
        ) : null}
      </div>
    </header>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-[rgba(9,10,15,0.62)]">
      {header}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && !article ? (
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
                    Revamp featured story
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {article ? (
          <article className="mx-auto w-full max-w-4xl px-6 pb-10 pt-6 sm:px-8">
            {article.cover ? (
              <figure className="group relative overflow-hidden rounded-2xl border border-white/[0.08] bg-canvas shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={article.cover.url}
                  alt={article.cover.alt || `Generated cover for ${article.headline}`}
                  className="aspect-video w-full object-cover transition-transform duration-700 group-hover:scale-[1.02]"
                />
                <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-4 pb-3 pt-10">
                  <span className="mono-code text-[9px] uppercase tracking-[0.16em] text-white/70">
                    AI Editorial Re-Visualisation
                  </span>
                  <div className="rounded-xl bg-black/50 backdrop-blur">
                    <DownloadButton url={article.cover.url} name={fileBase(article, "cover")} label="Download Cover" />
                  </div>
                </div>
              </figure>
            ) : null}

            <h1 className="font-editorial mt-6 text-balance text-[28px] leading-[1.12] text-chalk sm:text-[38px]">
              {article.headline}
            </h1>
            {article.dek ? (
              <p className="font-editorial mt-3 text-[15px] leading-relaxed text-fog sm:text-[17px]">{article.dek}</p>
            ) : null}

            <div className="mono-code mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-dim">
              <span className="text-fog">{article.byline || `Adapted from ${article.sourceName} reporting`}</span>
              <span>· {Math.max(1, Math.ceil(article.wordCount / 220))} min read</span>
              <span>· {article.images.length} generated visual{article.images.length === 1 ? "" : "s"}</span>
              {formatDate(article.createdAt) ? <span>· {formatDate(article.createdAt)}</span> : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void copy("headline")} className="btn px-3 py-1.5 text-[10px]">
                {copied === "headline" ? "Headline copied ✓" : "Copy headline"}
              </button>
              <button type="button" onClick={() => void copy("article")} className="btn btn-primary px-3 py-1.5 text-[10px]">
                {copied === "article" ? "Article copied ✓" : "Copy Full Article"}
              </button>
              <a
                href={article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn px-2.5 py-1 text-[10px]"
              >
                Original: {article.sourceName} ↗
              </a>
              <button type="button" onClick={exportMarkdown} className="btn px-3 py-1.5 text-[10px]">
                Export Markdown
              </button>
              {copyFailed ? <span className="text-[10px] text-amber-300">Copy failed — select the text manually.</span> : null}
            </div>

            {article.basis === "summary" ? (
              <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2.5 text-[11px] leading-relaxed text-amber-200">
                The publisher did not expose its full article text. This rewrite is based on the verified
                cross-outlet summary and the original headline — never on invented reporting.
              </div>
            ) : null}

            {article.imageErrors.length ? (
              <details className="mt-3 rounded-xl border border-line bg-panel-2/50 px-3 py-2">
                <summary className="cursor-pointer text-[10px] font-medium text-amber-200 marker:hidden">
                  {article.imageErrors.length} visual note{article.imageErrors.length === 1 ? "" : "s"}
                </summary>
                <ul className="mt-2 space-y-1 text-[10px] leading-relaxed text-dim">
                  {article.imageErrors.map((note, index) => (
                    <li key={index}>· {note}</li>
                  ))}
                </ul>
              </details>
            ) : null}

            <div className="mt-6 space-y-4 border-t border-line pt-5">
              {article.blocks.map((block: RevampBlock, index: number) => {
                if (block.type === "heading") {
                  return (
                    <h2 key={index} className="font-editorial pt-3 text-[20px] leading-tight text-chalk">
                      {block.text}
                    </h2>
                  );
                }
                if (block.type === "paragraph") {
                  return (
                    <p key={index} className="text-[13.5px] leading-[1.85] text-fog">
                      {block.text}
                    </p>
                  );
                }
                const image = article.images.find((item) => item.id === block.imageId);
                if (!image) return null;
                return (
                  <figure key={index} className="glass-panel overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.url}
                      alt={image.alt || "Generated inline editorial visual"}
                      loading="lazy"
                      className="aspect-video w-full object-cover"
                    />
                    <figcaption className="flex flex-wrap items-start justify-between gap-2 border-t border-line bg-panel-2/60 px-3 py-2">
                      <span className="min-w-0 flex-1 text-[10px] leading-relaxed text-dim">
                        {block.caption || image.caption || image.alt || "Generated editorial visual"}
                      </span>
                      <DownloadButton
                        url={image.url}
                        name={fileBase(article, `visual-${image.index + 1}`)}
                        label="↓"
                      />
                    </figcaption>
                  </figure>
                );
              })}
            </div>

            <details className="glass-panel mt-8 px-4 py-3">
              <summary className="cursor-pointer text-[11px] font-semibold text-chalk marker:hidden">
                Original Verified Sources
              </summary>
              <p className="mt-3 text-[10.5px] leading-relaxed text-dim">
                Original reporting:{" "}
                <a
                  href={article.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-fog underline-offset-2 hover:text-lime hover:underline"
                >
                  {article.sourceName} ↗
                </a>
                . This is an editorial adaptation, not independent reporting. Cross-outlet corroboration is an
                editorial signal, not a legal fact-check.
              </p>
            </details>

            <VisionDetails images={article.images} />
          </article>
        ) : revamping || preview ? (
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

            <div className="mt-4 overflow-hidden rounded-xl border border-line bg-canvas">
              <div className="relative flex aspect-video w-full items-center justify-center bg-[radial-gradient(ellipse_at_center,rgba(216,255,79,0.09),transparent_65%)]">
                <div className="text-center">
                  <span className="mx-auto block h-2 w-2 animate-pulse rounded-full bg-lime" />
                  <p className="mt-3 text-[11px] text-fog">
                    {stage?.stage === "render"
                      ? "Rendering across the 15-account image pool…"
                      : "Generating the revamped cover and inline visuals…"}
                  </p>
                  <p className="mt-1 text-[9px] text-dim">No placeholder image will ever be shown.</p>
                </div>
              </div>
            </div>

            {preview ? (
              <PreviewBody preview={preview} />
            ) : activeTarget ? (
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
            <h2 className="mt-4 text-[17px] font-semibold tracking-tight text-chalk">Revamp a verified story</h2>
            <p className="mt-2 text-[12px] leading-relaxed text-fog">
              Choose any verified card on the left. The studio pulls the original article, rewrites it, reads the
              visual grammar of its photography and generates a fresh cover plus inline visuals — all downloadable.
            </p>

            {featuredStory ? (
              <div className="mt-6 w-full rounded-xl border border-line bg-panel-2/50 p-3 text-left">
                <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-dim">Featured · #{featuredStory.rank}</p>
                <p className="mt-1 line-clamp-2 text-[12px] font-medium leading-snug text-chalk">{featuredStory.headline}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onRevamp(
                        {
                          storyId: featuredStory.id,
                          rank: featuredStory.rank,
                          headline: featuredStory.headline,
                        },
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
            ) : (
              <p className="mt-5 rounded-lg border border-line bg-panel-2/40 px-3 py-2 text-[10px] leading-relaxed text-dim">
                Pull a category first, then choose a live story to revamp.
              </p>
            )}

          </div>
        )}
      </div>
    </div>
  );
}
