"use client";

/** News Revamp Agent workspace: verified research on the left, media studio on the right. */

import { cloneElement, useEffect, useRef, useState } from "react";
import type {
  NewsChatMessage,
  NewsChatSession,
  NewsRevampTarget,
  NewsStatusResponse,
  RevampArticle,
} from "@/lib/news/types";
import { NEWS_CATEGORIES } from "@/lib/news/types";
import NewsSessionRail from "./NewsSessionRail";
import NewsStoryCard from "./NewsStoryCard";
import RevampStudio from "./RevampStudio";
import { useNewsStudio } from "./useNewsStudio";

function StatusChip({
  tone,
  label,
  title,
}: {
  tone: "ok" | "warn" | "muted";
  label: string;
  title?: string;
}) {
  const color =
    tone === "ok"
      ? "border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300"
      : tone === "warn"
        ? "border-amber-400/30 bg-amber-400/[0.08] text-amber-300"
        : "border-line bg-panel-2/60 text-dim";
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-medium ${color}`}
    >
      <span
        aria-hidden="true"
        className={`h-1 w-1 rounded-full ${
          tone === "ok" ? "bg-emerald-400" : tone === "warn" ? "bg-amber-400" : "bg-dim"
        }`}
      />
      {label}
    </span>
  );
}

function StatusRow({ status }: { status: NewsStatusResponse | null }) {
  if (!status) {
    return <StatusChip tone="muted" label="Checking engine…" />;
  }
  const engine = status.engine.online;
  const gemini = status.gemini.configured;
  const configured = status.images.configured;
  const healthy = status.images.healthy;
  return (
    <>
      <StatusChip
        tone={engine ? "ok" : "warn"}
        label={engine ? "Research service" : "Research unavailable"}
        title={status.engine.message ?? "Local FastAPI research engine"}
      />
      <StatusChip
        tone={gemini ? "ok" : "warn"}
        label={gemini ? "Writing models" : "Models unavailable"}
        title="Gemini owns every editorial rewrite and vision analysis."
      />
      <StatusChip
        tone={configured === 0 ? "warn" : healthy > 0 ? "ok" : "warn"}
        label={
          configured === 0
            ? "Image pool not configured"
            : `Rendering capacity ${healthy}/${configured}`
        }
        title={
          status.images.exhausted > 0
            ? `${status.images.exhausted} account(s) marked depleted. Every image still fails over across the pool.`
            : "Cloudflare Workers AI pool shared with the Branding Studio."
        }
      />
    </>
  );
}

function RevampLink({
  message,
  chat,
  onOpen,
}: {
  message: NewsChatMessage;
  chat: NewsChatSession;
  onOpen: (article: RevampArticle) => void;
}) {
  const target = message.revampTarget;
  if (!target) return null;
  const article =
    chat.revamps.find((item) => item.storyId === target.storyId) ??
    chat.revamps.find((item) => item.headline === message.content) ??
    null;
  if (!article) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(article)}
      className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-lime/30 bg-lime/[0.07] px-3 py-1 text-[11px] font-medium text-lime transition hover:border-lime/60 hover:bg-lime/[0.12]"
    >
      Open “{article.headline.slice(0, 46)}{article.headline.length > 46 ? "…" : ""}” in the studio
      <span aria-hidden="true">→</span>
    </button>
  );
}

function MessageRow({
  message,
  chat,
  busy,
  onRevamp,
  onOpenArticle,
  onEdit,
}: {
  message: NewsChatMessage;
  chat: NewsChatSession;
  busy: boolean;
  onRevamp: (target: NewsRevampTarget) => void;
  onOpenArticle: (article: RevampArticle) => void;
  onEdit: (id: string, content: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const isUser = message.role === "user";

  if (isUser && editing) {
    return (
      <div className="flex justify-end">
        <div className="w-full max-w-[85%] rounded-2xl rounded-br-sm border border-lime/25 bg-panel-2/80 p-3">
          <textarea
            value={draft}
            maxLength={2000}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setDraft(message.content);
                setEditing(false);
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (draft.trim() && draft.trim() !== message.content) onEdit(message.id, draft.trim());
                setEditing(false);
              }
            }}
            className="w-full resize-y rounded-lg border border-white/[0.08] bg-black/25 px-3 py-2 text-[13px] text-chalk outline-none transition focus:border-lime/40"
            rows={Math.min(6, Math.max(2, Math.ceil(draft.length / 55)))}
            aria-label="Edit message"
          />
          <div className="mt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => { setDraft(message.content); setEditing(false); }}
              className="rounded-lg border border-white/[0.08] px-2.5 py-1 text-[10px] text-fog transition hover:border-white/20"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!draft.trim() || draft.trim() === message.content || busy}
              onClick={() => {
                if (!draft.trim() || draft.trim() === message.content) return;
                onEdit(message.id, draft.trim());
                setEditing(false);
              }}
              className="btn btn-primary px-2.5 py-1 text-[10px] disabled:opacity-40"
            >
              Save &amp; Send
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isUser) {
    return (
      <div className="group flex justify-end">
        <div className="flex max-w-[85%] items-end gap-2">
          <button
            type="button"
            disabled={busy}
            title="Edit and resend"
            aria-label="Edit and resend message"
            onClick={() => { setDraft(message.content); setEditing(true); }}
            className="mb-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-white/[0.07] text-[11px] text-dim opacity-0 transition hover:border-lime/30 hover:text-lime focus:opacity-100 group-hover:opacity-100 disabled:opacity-30"
          >
            ✏️
          </button>
          <div className="rounded-2xl rounded-br-sm bg-white/[0.09] px-4 py-2.5 text-[13px] leading-relaxed text-chalk">
            {message.content}
          </div>
        </div>
      </div>
    );
  }

  const isError = message.kind === "error";
  return (
    <div className="flex justify-start">
      <div className={`max-w-[94%] rounded-2xl ${isError ? "border border-red-400/20 bg-red-500/[0.05] px-3 py-2.5" : "border border-white/[0.06] bg-white/[0.02] px-3 py-3 backdrop-blur"}`}>
        <p className={`text-[12.5px] leading-relaxed ${isError ? "text-red-200" : "text-fog"}`}>
          {message.content}
        </p>

        {message.stories?.length ? (
          <div className="mt-3 space-y-2.5">
            {message.stories.map((story) => (
              <NewsStoryCard key={story.id} story={story} busy={busy} onRevamp={onRevamp} />
            ))}
          </div>
        ) : null}

        {message.kind === "revamp" ? (
          <RevampLink message={message} chat={chat} onOpen={onOpenArticle} />
        ) : null}
      </div>
    </div>
  );
}

function Composer({
  draft,
  onDraft,
  onSend,
  busy,
  hint,
}: {
  draft: string;
  onDraft: (value: string) => void;
  onSend: () => void;
  busy: boolean;
  hint: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 150)}px`;
  }, [draft]);

  const submit = () => {
    if (!draft.trim() || busy) return;
    onSend();
  };

  return (
    <div className="shrink-0 px-3 pb-4 sm:px-6">
      <div className="mx-auto w-full max-w-3xl">
        <div className="flex items-end gap-2 rounded-2xl border border-white/[0.1] bg-[rgba(18,20,28,0.82)] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-xl transition focus-within:border-lime/40 focus-within:shadow-[0_0_32px_rgba(200,255,61,0.1)]">
          <label htmlFor="news-composer" className="sr-only">
            Message the News Revamp Agent
          </label>
          <textarea
            id="news-composer"
            ref={ref}
            rows={1}
            value={draft}
            maxLength={2000}
            placeholder={hint}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            className="max-h-[150px] min-h-[36px] flex-1 resize-none bg-transparent px-2 py-2 text-[13px] leading-relaxed text-chalk outline-none placeholder:text-dim/80"
          />
          <button
            type="button"
            onClick={submit}
            disabled={!draft.trim() || busy}
            aria-label="Send news request"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lime text-[#090a0f] shadow-[0_6px_20px_rgba(200,255,61,0.2)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <span aria-hidden="true" className={`text-[15px] leading-none ${busy ? "animate-pulse" : ""}`}>
              ↑
            </span>
          </button>
        </div>
        <p className="mt-2 text-center text-[10px] text-dim/70">
          Ask anything. Request 1–25 verified stories on any topic, question the stories on screen, or say “revamp #2”.
        </p>
      </div>
    </div>
  );
}

const CATEGORY_ICONS: Record<string, string> = {
  global: "◎",
  "white-americans": "▤",
  arab: "◈",
  "african-black": "◆",
  "spanish-latino": "✦",
  "urban-culture": "▣",
  "us-sports": "◉",
};

const QUICK_PROMPTS = [
  "Hi — what can you do?",
  "Give me 12 latest sports news.",
  "Show me 15 Arab & Middle East stories.",
  "Are these news fresh? Compare #1 and #2.",
];

function EmptyThread({ onPrompt }: { onPrompt: (prompt: string) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-10 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-2xl border border-line bg-panel-2/70 text-[14px] font-semibold text-lime">
        NR
      </div>
      <h2 className="mt-4 text-balance text-[22px] font-semibold tracking-tight text-chalk">
        What's happening in the world?
      </h2>
      <p className="mt-2 max-w-md text-[12px] leading-relaxed text-fog">
        Pick a desk above or ask for any topic. Every story is cross-checked against at least two independent
        reputable outlets before it appears — clickbait, blogs and single-source rumours are discarded.
      </p>

      <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onPrompt(prompt)}
            className="rounded-2xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-3 text-left text-[11.5px] leading-relaxed text-fog transition-all hover:-translate-y-0.5 hover:border-lime/30 hover:bg-lime/[0.05] hover:text-chalk"
          >
            {prompt}
          </button>
        ))}
      </div>

      <div className="mt-6 w-full rounded-xl border border-line bg-panel-2/40 px-4 py-3 text-left">
        <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-dim">What you get</p>
        <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-fog">
          <li>· Top 5 verified stories with the outlets that carry each one.</li>
          <li>· Full article extraction, cover and inline image context.</li>
          <li>· Gemini editorial rewrite plus vision-read visuals, all downloadable.</li>
        </ul>
      </div>
    </div>
  );
}

export default function NewsStudio() {
  const studio = useNewsStudio();
  const [draft, setDraft] = useState("");
  const [studioOpen, setStudioOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chat = studio.chat;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat?.messages.length, studio.pendingMessage, studio.phase, studio.error]);

  useEffect(() => {
    if (studio.phase === "revamping") setStudioOpen(true);
  }, [studio.phase]);

  const send = (value: string) => {
    const message = value.trim();
    if (!message) return;
    setDraft("");
    void studio.sendMessage(message);
  };

  const revamp = (target: NewsRevampTarget) => {
    studio.revampStory(target);
    setStudioOpen(true);
  };

  const openArticle = (article: RevampArticle) => {
    studio.openArticle(article);
    setStudioOpen(true);
  };

  if (studio.phase === "booting" && !chat) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fog" />
      </div>
    );
  }

  const revamping = studio.phase === "revamping";

  const studioPane = (
    <RevampStudio
      article={studio.article}
      preview={studio.preview}
      stage={studio.stage}
      phase={studio.phase}
      error={studio.error}
      activeTarget={studio.activeTarget}
      featuredStory={studio.featuredStory}
      onRevamp={revamp}
      onRetry={studio.retryRevamp}
      onCancel={studio.cancelRevamp}
      onDismissError={studio.dismissError}
      onClose={() => setStudioOpen(false)}
    />
  );

  const sessionRail = (
    <NewsSessionRail
      summaries={studio.chats}
      activeId={chat?.id ?? null}
      busy={studio.busy}
      onNew={() => { studio.newSession(); setRailOpen(false); }}
      onOpen={(id) => { void studio.openChat(id); setRailOpen(false); }}
      onRename={(id, title) => void studio.renameChat(id, title)}
      onDelete={(id) => void studio.deleteChat(id)}
      onClose={() => setRailOpen(false)}
      collapsed={railCollapsed}
      onToggleCollapse={() => setRailCollapsed((value) => !value)}
    />
  );

  return (
    <div className="flex h-full overflow-hidden bg-canvas text-chalk">
      <aside className={`hidden shrink-0 border-r border-white/[0.07] transition-[width] duration-200 lg:block ${railCollapsed ? "w-[64px]" : "w-[250px]"}`}>
        {sessionRail}
      </aside>

      {railOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" className="absolute inset-0 bg-black/70" onClick={() => setRailOpen(false)} aria-label="Close research sessions" />
          <div className="absolute inset-y-0 left-0 w-[86%] max-w-[280px] border-r border-white/[0.07]">
            {cloneElement(sessionRail, { collapsed: false })}
          </div>
        </div>
      ) : null}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 border-b border-white/[0.08] bg-[rgba(12,14,20,0.78)] px-3 py-2.5 backdrop-blur-xl sm:px-5">
          <div className="mx-auto flex w-full max-w-[1800px] flex-wrap items-center gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-lime/35 bg-gradient-to-br from-lime/20 to-emerald-400/10 text-[11px] font-bold text-lime">
                NR
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-[13px] font-bold tracking-tight text-chalk">Newsroom &amp; Revamp</h1>
              </div>
            </div>

            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setRailOpen(true)}
                aria-label="Open research sessions"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-white/[0.07] text-[12px] text-dim transition hover:border-white/20 hover:text-chalk lg:hidden"
              >
                ☰
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="Settings"
                aria-label="Settings"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-white/[0.07] text-[13px] text-dim transition hover:border-white/20 hover:text-chalk"
              >
                ⚙
              </button>
              <button
                type="button"
                onClick={() => setStudioOpen(true)}
                className="rounded-lg border border-lime/40 bg-lime/10 px-2.5 py-1 text-[10px] font-medium text-lime xl:hidden"
              >
                Studio
              </button>
            </div>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(430px,40%)]">
          <section className="flex min-h-0 flex-col">
            <div className="shrink-0 border-b border-white/[0.08] bg-[rgba(9,10,15,0.55)] px-3 py-2 sm:px-6">
              <div className="mx-auto flex w-full max-w-3xl items-center gap-2">
                <div className="studio-rail flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1" role="group" aria-label="News desks">
                  {NEWS_CATEGORIES.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      className="chip flex shrink-0 items-center gap-1.5 whitespace-nowrap"
                      data-active={studio.category === category.id}
                      disabled={studio.busy}
                      onClick={() => studio.researchCategory(category.id)}
                      title={category.label}
                    >
                      <span aria-hidden="true" className="text-[11px] text-lime/80">{CATEGORY_ICONS[category.id] ?? "•"}</span>
                      {category.shortLabel}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={studio.newSession}
                  className="hidden shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[9px] font-medium text-fog transition hover:border-lime/30 hover:text-chalk sm:inline"
                >
                  + New
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6">
              <div className="mx-auto w-full max-w-3xl">
                {chat && chat.messages.length > 0 ? (
                  <div className="space-y-6">
                    {chat.messages.map((message) => (
                      <MessageRow
                        key={message.id}
                        message={message}
                        chat={chat}
                        busy={studio.busy}
                        onRevamp={revamp}
                        onOpenArticle={openArticle}
                        onEdit={(id, content) => { void studio.editMessage(id, content); }}
                      />
                    ))}
                  </div>
                ) : !studio.pendingMessage ? (
                  <EmptyThread onPrompt={send} />
                ) : null}

                {studio.pendingMessage ? (
                  <div className={chat && chat.messages.length > 0 ? "mt-6 space-y-6" : "space-y-6"}>
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-white/[0.09] px-4 py-2.5 text-[13px] leading-relaxed text-chalk">
                        {studio.pendingMessage}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[12px] text-dim" aria-live="polite">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fog" />
                      <span>
                        {revamping
                          ? studio.stage?.label ?? "Rebuilding the story and its visuals…"
                          : "Searching, clustering and verifying across independent outlets…"}
                      </span>
                    </div>
                  </div>
                ) : null}

                {revamping && !studio.pendingMessage ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lime/25 bg-lime/[0.05] px-3 py-2">
                    <p className="text-[11px] text-lime" aria-live="polite">
                      {studio.stage?.label ?? "Revamping story…"}
                    </p>
                    <button
                      type="button"
                      onClick={() => setStudioOpen(true)}
                      className="text-[10px] font-medium text-lime underline-offset-2 hover:underline xl:hidden"
                    >
                      View studio →
                    </button>
                  </div>
                ) : null}

                {studio.error ? (
                  <div className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-red-400/20 bg-red-500/[0.05] px-3 py-2.5">
                    <p className="text-[11px] leading-relaxed text-red-200">{studio.error}</p>
                    <div className="flex shrink-0 items-center gap-2">
                      {studio.activeTarget ? (
                        <button type="button" onClick={studio.retryRevamp} className="text-[10px] text-fog hover:text-chalk">
                          Retry
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={studio.dismissError}
                        aria-label="Dismiss error"
                        className="text-[10px] text-dim hover:text-chalk"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ) : null}

                <div ref={bottomRef} />
              </div>
            </div>

            <Composer
              draft={draft}
              onDraft={setDraft}
              onSend={() => send(draft)}
              busy={studio.busy}
              hint={
                revamping
                  ? "Revamp in progress — the studio will finish before the next request…"
                  : "Ask anything, request 5–20 news on any topic, or say 'revamp #2'…"
              }
            />
          </section>

          <aside className="hidden min-h-0 border-l border-line xl:block">{studioPane}</aside>
        </div>
      </main>

      {studioOpen ? (
        <div className="fixed inset-0 z-40 xl:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            onClick={() => setStudioOpen(false)}
            aria-label="Close media studio"
          />
          <div className="absolute inset-y-0 right-0 flex w-full max-w-[560px] flex-col bg-canvas shadow-2xl">
            {studioPane}
          </div>
        </div>
      ) : null}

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
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              <p className="label mb-2">Service status</p>
              <div className="flex flex-wrap gap-1.5">
                <StatusRow status={studio.status} />
              </div>
              {studio.status?.engine.message ? (
                <p className="mono-code mt-2 text-dim">{studio.status.engine.message}</p>
              ) : null}
              <button type="button" onClick={() => void studio.refreshStatus()} className="btn mt-3 px-3 py-1.5 text-[10px]">
                Retry check
              </button>
            </div>
            <p className="mt-4 text-[10px] leading-relaxed text-dim">
              These indicators are for support and diagnostics. The newsroom stays focused on the stories.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
