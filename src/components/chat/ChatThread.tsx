"use client";

/** Conversation surface with clickable name cards and human-readable live steps. */

import { useEffect, useRef, useState } from "react";
import type { ChatMessage, ChatSession, NameCandidate } from "@/lib/brandingStudio/studioTypes";
import type { StudioStep } from "./useChatStudio";
import Markdown from "./Markdown";

type Props = {
  chat: ChatSession;
  busy: boolean;
  error: string;
  progress: { percent: number; label: string; completedLogos: number; totalLogos: number } | null;
  steps: StudioStep[];
  onDismissError: () => void;
  onQuickStart: (text: string) => void;
  onBuildName: (candidate: NameCandidate) => void;
  onNamingAction: (action: "naming-new-round" | "naming-direction" | "reject-name", message: string) => void;
  onFocusBrand: (brandId: string) => void;
  onEditMessage: (messageId: string, content: string) => void;
};

const QUICK_STARTS = [
  {
    icon: "◇",
    title: "Brand Naming & Domains",
    note: "Original names with live availability checks.",
    prompt: "Give me 10 original brand name ideas with domain and social checks for a modern wall paint company.",
  },
  {
    icon: "✦",
    title: "Complete Visual Identity & Logos",
    note: "Strategy, marks and a complete visual system.",
    prompt: "Build a full identity and six original logos for Raw Painter, an architectural wall paint brand.",
  },
  {
    icon: "▣",
    title: "3D Packaging & Retail Mockups",
    note: "Retail, signage and studio product visuals.",
    prompt: "Create the complete 3D packaging and real-world mockup suite for the active brand.",
  },
  {
    icon: "↗",
    title: "Social Launch Kit",
    note: "Launch banners and captions in every ratio.",
    prompt: "Create social posts for the active brand in 1:1, 4:5, 9:16 and 16:9.",
  },
];

function EmptyState({ onQuickStart }: { onQuickStart: (text: string) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 py-12 text-center">
      <div className="mb-7 grid h-14 w-14 place-items-center rounded-2xl border border-lime/30 bg-gradient-to-br from-lime/20 to-emerald-400/10 text-[15px] font-bold text-lime glow-lime">
        BF
      </div>
      <h1 className="text-balance text-[30px] font-bold tracking-tight text-chalk sm:text-[38px]">
        Craft an iconic brand identity.
      </h1>
      <p className="mt-3 max-w-lg text-[13px] leading-relaxed text-fog">
        Start with a name, build a complete identity, or generate a full commercial mockup suite.
      </p>
      <div className="mt-10 grid w-full gap-3 sm:grid-cols-2">
        {QUICK_STARTS.map((item) => (
          <button
            key={item.title}
            type="button"
            onClick={() => onQuickStart(item.prompt)}
            className="group rounded-2xl border border-lime/[0.12] bg-white/[0.02] p-4 text-left transition-all hover:-translate-y-0.5 hover:border-lime/35 hover:bg-lime/[0.05] hover:shadow-[0_0_32px_rgba(200,255,61,0.1)]"
          >
            <span className="grid h-8 w-8 place-items-center rounded-xl border border-white/10 bg-black/25 text-[14px] text-lime transition group-hover:border-lime/30">
              {item.icon}
            </span>
            <span className="mt-3 block text-[12px] font-semibold text-chalk">{item.title}</span>
            <span className="mt-1 block text-[10.5px] leading-relaxed text-dim">{item.note}</span>
            <span className="mt-2 block text-[10px] text-lime opacity-0 transition group-hover:opacity-100">Send instantly →</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function NameCards({
  candidates,
  chat,
  onBuild,
  onNamingAction,
}: {
  candidates: NameCandidate[];
  chat: ChatSession;
  onBuild: (candidate: NameCandidate) => void;
  onNamingAction: (action: "naming-new-round" | "naming-direction" | "reject-name", message: string) => void;
}) {
  const intake = chat.namingIntake;
  return (
    <section className="mt-6 rounded-2xl border border-lime/15 bg-white/[0.02] p-4" aria-label="Brand name ideas">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold text-chalk">Research-led name ideas</h2>
        <span className="text-[10px] text-dim">{candidates.length} screened options</span>
      </div>
      {intake ? (
        <div className="mb-3 rounded-xl border border-white/[0.08] bg-black/20 p-3 text-[10.5px] leading-relaxed text-fog">
          <p><span className="text-dim">INDUSTRY</span> {intake.industry || "inferred"}</p>
          <p><span className="text-dim">NICHE</span> {intake.niche || "from brief"}</p>
          <p><span className="text-dim">MARKET</span> {intake.answers.market || "not stated"}</p>
          <p><span className="text-dim">POSITIONING</span> {intake.answers.positioning || "not stated"}</p>
        </div>
      ) : null}
      <div className="mb-3 flex flex-wrap gap-1.5">
        <button type="button" className="btn px-2 py-1 text-[9.5px]" onClick={() => onNamingAction("naming-new-round", "Generate a new naming round for the same brief.")}>New round</button>
        <button type="button" className="btn px-2 py-1 text-[9.5px]" onClick={() => onNamingAction("naming-direction", "Explore a completely different naming direction grounded in research.")}>Another direction</button>
        <button type="button" className="btn px-2 py-1 text-[9.5px]" onClick={() => onNamingAction("naming-direction", "Refine these names: make them shorter and more distinctive.")}>Refine</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {candidates.map((candidate, index) => (
          <article key={`${candidate.name}:${index}`} className="rounded-xl border border-white/[0.08] bg-black/20 p-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[14px] font-semibold text-chalk">
                {index + 1}. {candidate.name}
              </p>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] ${
                  candidate.verification === "verified-unique"
                    ? "border-lime/25 text-lime"
                    : "border-amber-400/25 text-amber-200"
                }`}
              >
                {candidate.verification === "verified-unique" ? "Verified" : "Review"}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-fog">{candidate.positioning}</p>
            {candidate.strategicRationale ? (
              <p className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-dim">{candidate.strategicRationale}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(candidate.territory ?? candidate.archetype) ? (
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-[9.5px] text-fog">
                  {candidate.territory ?? candidate.archetype}
                </span>
              ) : null}
              {candidate.pronunciation ? (
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-[9.5px] text-dim">
                  /{candidate.pronunciation}/
                </span>
              ) : null}
              {candidate.screeningStatus ? (
                <span className={`rounded-full border px-2 py-0.5 text-[9.5px] ${candidate.screeningStatus === "CLEAR" ? "border-lime/25 text-lime" : candidate.screeningStatus === "CONFLICT" || candidate.screeningStatus === "TAKEN" ? "border-red-400/30 text-red-200" : "border-amber-400/25 text-amber-200"}`}>
                  {candidate.screeningStatus}
                </span>
              ) : null}
              {candidate.availableDomains?.slice(0, 3).map((tld) => (
                <span key={tld} className="rounded-full border border-lime/20 px-2 py-0.5 text-[9.5px] text-lime">
                  ✓ {tld}
                </span>
              ))}
            </div>
            {candidate.linguisticConcerns?.length ? (
              <p className="mt-1.5 text-[9.5px] text-amber-200/80">Check: {candidate.linguisticConcerns.slice(0, 2).join("; ")}</p>
            ) : null}
            <div className="mt-3 flex gap-1.5">
              <button
                type="button"
                onClick={() => onBuild(candidate)}
                className="flex-1 rounded-lg bg-lime/90 px-3 py-1.5 text-[11px] font-semibold text-[#090a0f] transition hover:bg-lime"
              >
                Select final name →
              </button>
              <button
                type="button"
                onClick={() => onNamingAction("reject-name", `Reject ${candidate.name}`)}
                className="rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-dim hover:text-chalk"
              >
                Reject
              </button>
            </div>
          </article>
        ))}
      </div>
      <p className="mt-3 text-[9.5px] leading-relaxed text-dim">
        Automated screening is not trademark clearance. No name is guaranteed ownable or legally available; verify with the relevant registry before committing.
      </p>
    </section>
  );
}

function MessageRow({
  message,
  chat,
  busy,
  onFocusBrand,
  onEditMessage,
}: {
  message: ChatMessage;
  chat: ChatSession;
  busy: boolean;
  onFocusBrand: (id: string) => void;
  onEditMessage: (messageId: string, content: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const isUser = message.role === "user";
  const saved = isUser && !message.id.startsWith("local_");
  const brand = message.brandId ? chat.brands.find((item) => item.id === message.brandId) : undefined;

  const submit = (): void => {
    const clean = draft.trim();
    if (!clean || busy) return;
    onEditMessage(message.id, clean);
    setEditing(false);
  };

  if (isUser) {
    return (
      <div className="group flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-sm border border-white/[0.1] bg-white/[0.055] px-4 py-2.5 text-[13px] leading-relaxed text-chalk shadow-[0_10px_30px_rgba(0,0,0,0.22)] backdrop-blur">
          {editing ? (
            <div>
              <label className="sr-only" htmlFor={`edit-${message.id}`}>Edit message</label>
              <textarea
                id={`edit-${message.id}`}
                autoFocus
                className="field min-h-[80px] w-full resize-y bg-black/30 text-[13px] leading-relaxed"
                value={draft}
                maxLength={4000}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setEditing(false);
                  } else if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
              <div className="mt-2 flex items-center justify-end gap-2 text-[11px]">
                <button type="button" className="text-fog hover:text-chalk" onClick={() => setEditing(false)}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-primary px-2 py-1 text-[11px]"
                  onClick={submit}
                  disabled={busy || !draft.trim()}
                >
                  Save &amp; Resend
                </button>
              </div>
            </div>
          ) : (
            <>
              <Markdown content={message.content} />
              {saved ? (
                <button
                  type="button"
                  className="mt-1 text-[10px] text-dim opacity-0 transition-opacity hover:text-chalk focus:opacity-100 group-hover:opacity-100 disabled:opacity-50"
                  onClick={() => { setDraft(message.content); setEditing(true); }}
                  disabled={busy}
                  aria-label="Edit message"
                >
                  Edit
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="flex justify-start">
      <div className="max-w-[86%] space-y-2">
        <Markdown content={message.content} />
        {brand ? (
          <button
            type="button"
            onClick={() => onFocusBrand(brand.id)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1 text-[11px] text-fog transition hover:border-white/30 hover:text-chalk"
          >
            View {brand.profile.name} <span aria-hidden="true">→</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function ChatThread({
  chat,
  busy,
  error,
  progress,
  steps,
  onDismissError,
  onQuickStart,
  onBuildName,
  onNamingAction,
  onFocusBrand,
  onEditMessage,
}: Props) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat.messages.length, busy, progress, steps.length]);

  // Strict label-level dedupe: a stage and its trace must never render twice.
  const uniqueSteps = steps.filter((step, index) =>
    steps.findIndex((item) => item.label === step.label) === index);
  const activeLabel = [...uniqueSteps].reverse().find((step) => step.status === "running")?.label
    ?? progress?.label ?? "Thinking...";
  const completed = uniqueSteps
    .filter((step) => step.status === "done" && step.label !== activeLabel)
    .slice(-3);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto w-full max-w-3xl">
        {chat.messages.length === 0 && !busy ? (
          <EmptyState onQuickStart={onQuickStart} />
        ) : (
          <div className="space-y-7">
            {chat.messages.map((message) => (
              <MessageRow
                key={`${chat.id}:${message.id}`}
                message={message}
                chat={chat}
                busy={busy}
                onFocusBrand={onFocusBrand}
                onEditMessage={onEditMessage}
              />
            ))}
            {!busy && chat.nameCandidates && chat.nameCandidates.length > 0 ? (
              <NameCards
                candidates={chat.nameCandidates}
                chat={chat}
                onBuild={onBuildName}
                onNamingAction={onNamingAction}
              />
            ) : null}
            {busy ? (
              <div className="rounded-xl border border-lime/15 bg-lime/[0.03] px-3 py-2.5" aria-live="polite">
                <div className="flex items-center gap-2.5 text-[12px] text-chalk">
                  <span className="relative flex h-2 w-2 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime/45" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-lime" />
                  </span>
                  <span className="truncate">{activeLabel}</span>
                </div>
                {completed.length > 0 ? (
                  <div className="mt-2 space-y-1 border-t border-lime/10 pt-2">
                    {completed.map((step) => (
                      <p key={`${step.stage}:${step.label}`} className="flex items-center gap-2 text-[11px] text-dim">
                        <span className="text-lime/70">✓</span>
                        <span className="truncate">{step.label}</span>
                      </p>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        {error ? (
          <div className="mt-6 flex items-start justify-between gap-3 rounded-xl border border-red-400/20 bg-red-500/[0.05] px-3 py-2.5">
            <p className="text-[11px] leading-relaxed text-red-200">{error}</p>
            <button type="button" className="shrink-0 text-[10px] text-dim hover:text-chalk" onClick={onDismissError} aria-label="Dismiss">✕</button>
          </div>
        ) : null}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
