"use client";

import type { NewsStory, NewsRevampTarget } from "@/lib/news/types";

type Props = {
  story: NewsStory;
  busy: boolean;
  onRevamp: (target: NewsRevampTarget, story: NewsStory) => void;
};

export default function NewsStoryCard({ story, busy, onRevamp }: Props) {
  const singleSource = story.fallback === true || story.verification.verified === false;

  return (
    <article className="group glass-panel overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.14]">
      {story.imageUrl ? (
        <div className="relative aspect-video w-full overflow-hidden bg-canvas">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={story.imageUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover opacity-90 transition-transform duration-700 group-hover:scale-105"
            onError={(event) => { event.currentTarget.parentElement?.remove(); }}
          />
          <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/65 to-transparent p-3">
            <span className="mono-code rounded-full bg-black/50 px-2 py-0.5 font-semibold text-white/85 backdrop-blur">
              #{story.rank}
            </span>
            {story.publishedLabel ? (
              <span className="mono-code rounded-full bg-black/50 px-2 py-0.5 text-white/70 backdrop-blur">
                {story.publishedLabel}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="p-4">
        <div className="flex items-center gap-2">
          <span
            title={story.verification.badge}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold ${
              singleSource
                ? "border-amber-400/25 bg-amber-400/[0.08] text-amber-200"
                : "border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300"
            }`}
          >
            <span aria-hidden="true">{singleSource ? "⚠" : "✓"}</span>
            {singleSource ? "Single Source / Unverified" : "Verified"}
          </span>
          <span className="mono-code text-dim">{story.verification.sourceCount} outlets</span>
        </div>

        <a
          href={story.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2.5 block text-[14px] font-bold leading-snug text-chalk transition hover:text-lime sm:text-[15px]"
        >
          {story.headline}
        </a>
        {story.summary ? (
          <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-fog">{story.summary}</p>
        ) : null}

        {story.verification.sources.length ? (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {story.verification.sources.slice(0, 3).map((source) => (
              <a
                key={`${source.domain}-${source.url}`}
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mono-code rounded-full border border-white/[0.08] bg-black/20 px-2 py-0.5 text-dim transition hover:border-white/20 hover:text-fog"
              >
                {source.name} ↗
              </a>
            ))}
          </div>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-primary px-3.5 py-1.5 text-[10px]"
            disabled={busy}
            onClick={() => onRevamp({ storyId: story.id, rank: story.rank, headline: story.headline }, story)}
          >
            Revamp Story
          </button>
          <a
            href={story.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn px-3 py-1.5 text-[10px]"
          >
            Read Original ↗
          </a>
        </div>
      </div>
    </article>
  );
}
