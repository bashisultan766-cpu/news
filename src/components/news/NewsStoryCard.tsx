"use client";

import { useState } from "react";
import { INMATE_CRITERIA, type NewsRevampTarget, type NewsStory } from "@/lib/news/types";

type Props = {
  story: NewsStory;
  busy: boolean;
  onRevamp: (target: NewsRevampTarget, story: NewsStory) => void;
};

export default function NewsStoryCard({ story, busy, onRevamp }: Props) {
  const [showChecks, setShowChecks] = useState(false);
  const isGreen = story.criteria?.allPassed === true;
  const passedCount = story.criteria?.passedCount;

  return (
    <article
      className={`group glass-panel overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16] ${
        isGreen ? "border-l-2 border-l-emerald-400/70" : "border-l-2 border-l-amber-400/45"
      }`}
    >
      <div className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mono-code rounded-full border border-white/15 bg-black/30 px-2 py-0.5 font-semibold text-chalk">
            #{story.rank}
          </span>

          <span
            title={
              story.criteria
                ? `${story.criteria.passedCount}/8 Inmate Criteria${story.criteria.rationale ? ` — ${story.criteria.rationale}` : ""}`
                : story.verification.badge
            }
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[9.5px] font-semibold ${
              isGreen
                ? "border-emerald-400/45 bg-emerald-400/[0.14] text-emerald-300"
                : "border-amber-400/35 bg-amber-400/[0.08] text-amber-200"
            }`}
          >
            <span aria-hidden="true">{isGreen ? "✓" : "★"}</span>
            {isGreen
              ? "Verified 8/8"
              : passedCount !== undefined
                ? `Editorial (${passedCount}/8)`
                : "Editorial Pick"}
          </span>

          {story.priorityChannel ? (
            <span className="mono-code rounded-full border border-lime/35 bg-lime/[0.09] px-2 py-0.5 text-[9.5px] font-medium text-lime">
              Priority · {story.sourceName}
            </span>
          ) : (
            <span className="mono-code rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[9.5px] text-fog">
              {story.sourceName}
            </span>
          )}

          {story.publishedLabel ? (
            <span className="mono-code ml-auto text-[10px] text-dim">{story.publishedLabel}</span>
          ) : null}
        </div>

        <a
          href={story.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2.5 block text-[14.5px] font-bold leading-snug text-chalk transition hover:text-lime sm:text-[15.5px]"
        >
          {story.headline}
        </a>

        {story.summary ? (
          <p className="mt-2 line-clamp-2 text-[11.5px] leading-relaxed text-fog">{story.summary}</p>
        ) : null}

        {story.criteria?.rationale ? (
          <p className="mt-2 text-[10.5px] leading-relaxed text-dim">{story.criteria.rationale}</p>
        ) : null}

        {story.criteria && showChecks ? (
          <ul className="mt-3 grid grid-cols-1 gap-1.5 rounded-xl border border-white/[0.07] bg-black/25 p-2.5 sm:grid-cols-2">
            {INMATE_CRITERIA.map((criterion) => {
              const ok = story.criteria?.checks[criterion.id] === true;
              return (
                <li
                  key={criterion.id}
                  className={`flex items-center gap-1.5 text-[10px] ${ok ? "text-emerald-300" : "text-dim"}`}
                >
                  <span aria-hidden="true">{ok ? "✓" : "•"}</span>
                  <span>{criterion.label}</span>
                </li>
              );
            })}
          </ul>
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
            Original Article ↗
          </a>
          {story.criteria ? (
            <button
              type="button"
              onClick={() => setShowChecks((value) => !value)}
              className="ml-auto rounded-lg border border-white/[0.08] px-2.5 py-1 text-[9.5px] text-fog transition hover:border-white/20 hover:text-chalk"
            >
              {showChecks ? "Hide 8 Criteria ▲" : `8 Criteria (${story.criteria.passedCount}/8) ▾`}
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
