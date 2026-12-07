"use client";

/** Newsroom & Columnist Revamp workspace: 4 Newspapers -> 20 Categories -> 10 Stories -> Text Revamp. */

import { cloneElement, useEffect, useRef, useState } from "react";
import type {
  NewsChatMessage,
  NewsChatSession,
  NewsRevampTarget,
  NewsStatusResponse,
  NewsStory,
  NewspaperId,
  RevampArticle,
} from "@/lib/news/types";
import {
  NEWSPAPERS,
  NEWS_CATEGORIES,
  PRIORITY_CHANNELS,
  columnistForCategory,
  newspaperById,
} from "@/lib/news/types";
import MailCallLogo from "./MailCallLogo";
import NewsSessionRail from "./NewsSessionRail";
import NewsStoryCard from "./NewsStoryCard";
import RevampStudio from "./RevampStudio";
import { useNewsStudio } from "./useNewsStudio";

type CriteriaFilter = "all" | "green" | "editorial";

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
  const cf = status.cloudflareText.configured;
  return (
    <>
      <StatusChip
        tone={engine ? "ok" : "warn"}
        label={engine ? "Research engine online" : "Research unavailable"}
        title={status.engine.message ?? "Local FastAPI research engine"}
      />
      <StatusChip
        tone={gemini ? "ok" : "warn"}
        label={gemini ? `Gemini (${status.gemini.available ?? "?"}/${status.gemini.total ?? 15})` : "Gemini unavailable"}
      />
      <StatusChip
        tone={cf ? "ok" : "muted"}
        label={cf ? "Cloudflare text fallback ready" : "Cloudflare fallback off"}
      />
    </>
  );
}

function EditionBadge({ language }: { language: string }) {
  return (
    <span
      className={`mono-code rounded-full border px-2 py-0.5 text-[9px] font-semibold ${
        language === "es"
          ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
          : "border-white/15 bg-white/[0.04] text-fog"
      }`}
    >
      {language === "es" ? "ES · Spanish" : "EN · US"}
    </span>
  );
}

function NewspaperAndCategoryDesk({
  newspaper,
  category,
  busy,
  onSelectNewspaper,
  onSelectCategory,
}: {
  newspaper: NewspaperId;
  category: string;
  busy: boolean;
  onSelectNewspaper: (id: NewspaperId) => void;
  onSelectCategory: (id: string) => void;
}) {
  const activePaper = newspaperById(newspaper) ?? NEWSPAPERS[0]!;

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-lime">
              Step 1 · Select Newspaper Edition
            </p>
            <h2 className="mt-0.5 text-[16px] font-bold text-chalk">
              4 U.S. Inmate Newspaper Editions
            </h2>
          </div>
          <EditionBadge language={activePaper.language} />
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="group" aria-label="Newspaper editions">
          {NEWSPAPERS.map((paper) => {
            const active = newspaper === paper.id;
            return (
              <button
                key={paper.id}
                type="button"
                disabled={busy}
                aria-pressed={active}
                data-active={active}
                onClick={() => onSelectNewspaper(paper.id)}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  active
                    ? "border-lime/55 bg-lime/[0.09] shadow-[0_0_24px_rgba(200,255,61,0.12)]"
                    : "border-white/[0.08] bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[13.5px] font-bold ${active ? "text-lime" : "text-chalk"}`}>
                    {paper.label}
                  </span>
                  <EditionBadge language={paper.language} />
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-fog">{paper.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-lime">
              Step 2 · Choose Category inside {activePaper.label}
            </p>
            <p className="mt-0.5 text-[11px] text-fog">
              Click any of the 20 shared sections to load 10 verified stories &amp; editorial picks.
            </p>
          </div>
          <span className="mono-code text-dim">20 categories</span>
        </div>

        <div
          className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4"
          role="group"
          aria-label={`Categories for ${activePaper.label}`}
        >
          {NEWS_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            const col = columnistForCategory(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                disabled={busy}
                data-active={active}
                onClick={() => onSelectCategory(cat.id)}
                title={`${cat.label} · Columnist: ${col.name}`}
                className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                  active
                    ? "border-lime/50 bg-lime/[0.11] text-chalk"
                    : "border-white/[0.08] bg-white/[0.025] text-chalk hover:border-lime/35 hover:bg-white/[0.05]"
                }`}
              >
                <span className={`text-[11.5px] font-semibold leading-snug ${active ? "text-lime" : "text-chalk"}`}>
                  {cat.label}
                </span>
                <span className="mt-1.5 truncate text-[9.5px] text-dim group-hover:text-fog">
                  {col.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">
          10 Priority Authentic Channels (+ U.S. Hispanic &amp; Tier-2 Fallbacks)
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {PRIORITY_CHANNELS.map((ch) => (
            <span
              key={ch.id}
              className="mono-code rounded-full border border-white/[0.08] bg-black/25 px-2 py-0.5 text-[9px] text-fog"
            >
              {ch.name}
            </span>
          ))}
        </div>
      </div>
    </div>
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
    chat.revamps.find((item) => item.heading === message.content) ??
    null;
  if (!article) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(article)}
      className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-lime/30 bg-lime/[0.07] px-3 py-1 text-[11px] font-medium text-lime transition hover:border-lime/60 hover:bg-lime/[0.12]"
    >
      Open “{article.heading.slice(0, 46)}{article.heading.length > 46 ? "…" : ""}” →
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
  onRevamp: (target: NewsRevampTarget, story: NewsStory) => void;
  onOpenArticle: (article: RevampArticle) => void;
  onEdit: (id: string, content: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [filter, setFilter] = useState<CriteriaFilter>("all");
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

  const stories = message.stories ?? [];
  const greenCount = stories.filter((story) => story.criteria?.allPassed === true).length;
  const editorialCount = stories.length - greenCount;
  const priorityCount = stories.filter((story) => story.priorityChannel === true).length;
  const visibleStories =
    filter === "green"
      ? stories.filter((story) => story.criteria?.allPassed === true)
      : filter === "editorial"
        ? stories.filter((story) => story.criteria?.allPassed !== true)
        : stories;

  const isError = message.kind === "error";
  return (
    <div className="flex justify-start">
      <div className={`w-full max-w-[96%] rounded-2xl ${isError ? "border border-red-400/20 bg-red-500/[0.05] px-3 py-2.5" : "border border-white/[0.06] bg-white/[0.02] px-3.5 py-3 backdrop-blur"}`}>
        <p className={`whitespace-pre-line text-[12.5px] leading-relaxed ${isError ? "text-red-200" : "text-fog"}`}>
          {message.content}
        </p>

        {stories.length > 0 ? (
          <>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-b border-white/[0.06] pb-2.5" role="group" aria-label="Filter stories by criteria">
              <button
                type="button"
                onClick={() => setFilter("all")}
                data-active={filter === "all"}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                  filter === "all"
                    ? "border-lime/60 bg-lime text-[#090a0f]"
                    : "border-white/[0.09] bg-white/[0.03] text-fog hover:text-chalk"
                }`}
              >
                All ({stories.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter("green")}
                data-active={filter === "green"}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                  filter === "green"
                    ? "border-emerald-400/70 bg-emerald-400 text-[#07150f]"
                    : "border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300 hover:bg-emerald-400/15"
                }`}
              >
                ✓ Green Verified 8/8 ({greenCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter("editorial")}
                data-active={filter === "editorial"}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                  filter === "editorial"
                    ? "border-amber-300/70 bg-amber-300 text-[#1a1304]"
                    : "border-amber-400/30 bg-amber-400/[0.08] text-amber-200 hover:bg-amber-400/15"
                }`}
              >
                ★ Editorial Pick ({editorialCount})
              </button>
              <span className="mono-code ml-auto text-[9.5px] text-lime">
                Priority Channels: {priorityCount}/{stories.length}
              </span>
            </div>

            {visibleStories.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {visibleStories.map((story) => (
                  <NewsStoryCard key={story.id} story={story} busy={busy} onRevamp={onRevamp} />
                ))}
              </div>
            ) : (
              <p className="mt-3 rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2 text-[11px] text-dim">
                No stories match this filter — switch back to All ({stories.length}).
              </p>
            )}
          </>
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
        <div className="flex items-end gap-2 rounded-2xl border border-white/[0.1] bg-[rgba(18,20,28,0.82)] p-2 shadow-[0_20px_50px_rgba(0,0,0,0.4)] backdrop-blur-xl transition focus-within:border-lime/40">
          <label htmlFor="news-composer" className="sr-only">
            Message MailCall Newspaper AI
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
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lime text-[#090a0f] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <span aria-hidden="true" className={`text-[15px] leading-none ${busy ? "animate-pulse" : ""}`}>
              ↑
            </span>
          </button>
        </div>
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
  const [deskExpanded, setDeskExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chat = studio.chat;
  const hasMessages = Boolean(chat && chat.messages.length > 0);

  useEffect(() => {
    if (!hasMessages && !studio.pendingMessage && !studio.error) {
      scrollRef.current?.scrollTo({ top: 0 });
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [hasMessages, chat?.messages.length, studio.pendingMessage, studio.phase, studio.error]);

  useEffect(() => {
    if (studio.phase === "revamping") setStudioOpen(true);
  }, [studio.phase]);

  const send = (value: string) => {
    const message = value.trim();
    if (!message) return;
    setDraft("");
    setDeskExpanded(false);
    void studio.sendMessage(message);
  };

  const pickCategory = (id: string) => {
    setDeskExpanded(false);
    studio.researchCategory(id);
  };

  const revamp = (target: NewsRevampTarget, story: NewsStory) => {
    studio.revampStory(target, story);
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
  const activePaper = newspaperById(studio.newspaper) ?? NEWSPAPERS[0]!;
  const activeCatLabel =
    NEWS_CATEGORIES.find((item) => item.id === studio.category)?.label ??
    (studio.category === "custom" ? "Custom Topic" : "Inmate News");

  const studioPane = (
    <RevampStudio
      article={studio.article}
      preview={studio.preview}
      revamps={chat?.revamps ?? []}
      stage={studio.stage}
      phase={studio.phase}
      error={studio.error}
      activeTarget={studio.activeTarget}
      featuredStory={studio.featuredStory}
      onSelectArticle={openArticle}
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
      onNew={() => { studio.newSession(); setDeskExpanded(true); setRailOpen(false); }}
      onOpen={(id) => { setDeskExpanded(false); void studio.openChat(id); setRailOpen(false); }}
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
              <MailCallLogo size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-[13px] font-bold tracking-tight text-chalk">MailCall Newspaper</h1>
                  <span className="hidden rounded-full border border-red-500/35 bg-red-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-red-300 sm:inline">
                    Print Desk
                  </span>
                </div>
                <p className="truncate text-[10px] text-dim">
                  {activePaper.label} · {activeCatLabel}
                </p>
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
                Revamp Desk
              </button>
            </div>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1fr)_minmax(430px,42%)]">
          <section className="flex min-h-0 flex-col">
            {hasMessages ? (
              <div className="shrink-0 border-b border-white/[0.08] bg-[rgba(9,10,15,0.68)] px-3 py-2.5 sm:px-6">
                <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-1.5" role="group" aria-label="Newspapers">
                  {NEWSPAPERS.map((paper) => (
                    <button
                      key={paper.id}
                      type="button"
                      disabled={studio.busy}
                      data-active={studio.newspaper === paper.id}
                      onClick={() => {
                        studio.selectNewspaper(paper.id);
                        setDeskExpanded(true);
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition ${
                        studio.newspaper === paper.id
                          ? "border-lime/55 bg-lime/15 text-lime"
                          : "border-white/[0.08] bg-white/[0.03] text-fog hover:border-white/20 hover:text-chalk"
                      }`}
                    >
                      {paper.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setDeskExpanded((value) => !value)}
                    aria-expanded={deskExpanded}
                    className="ml-auto rounded-xl border border-lime/35 bg-lime/[0.08] px-3 py-1.5 text-[10.5px] font-semibold text-lime transition hover:bg-lime/15"
                  >
                    {deskExpanded ? "Hide 20 Categories ▲" : "All 20 Categories ▾"}
                  </button>
                </div>

                {deskExpanded ? (
                  <div className="mx-auto mt-3 max-h-[52vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/[0.08] bg-black/40 p-3.5">
                    <NewspaperAndCategoryDesk
                      newspaper={studio.newspaper}
                      category={studio.category}
                      busy={studio.busy}
                      onSelectNewspaper={studio.selectNewspaper}
                      onSelectCategory={pickCategory}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6">
              <div className="mx-auto w-full max-w-3xl">
                {hasMessages && chat ? (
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
                  <NewspaperAndCategoryDesk
                    newspaper={studio.newspaper}
                    category={studio.category}
                    busy={studio.busy}
                    onSelectNewspaper={studio.selectNewspaper}
                    onSelectCategory={pickCategory}
                  />
                ) : null}

                {studio.pendingMessage ? (
                  <div className={hasMessages ? "mt-6 space-y-4" : "space-y-4"}>
                    <div className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-white/[0.09] px-4 py-2.5 text-[13px] text-chalk">
                        {studio.pendingMessage}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[12px] text-dim" aria-live="polite">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fog" />
                      <span>
                        {revamping
                          ? studio.stage?.label ?? "Writing columnist revamp…"
                          : "Searching priority outlets & running 8-point inmate criteria check…"}
                      </span>
                    </div>
                  </div>
                ) : null}

                {studio.error ? (
                  <div className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-red-400/20 bg-red-500/[0.05] px-3 py-2.5">
                    <p className="text-[11px] leading-relaxed text-red-200">{studio.error}</p>
                    <button
                      type="button"
                      onClick={studio.dismissError}
                      aria-label="Dismiss error"
                      className="text-[10px] text-dim hover:text-chalk"
                    >
                      ✕
                    </button>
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
                  ? "Columnist revamp in progress…"
                  : `Ask about these stories, search in ${activePaper.label}, or say "revamp #1"…`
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
            aria-label="Close revamp desk"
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
                <h2 className="text-[13px] font-semibold text-chalk">MailCall Newspaper · Engine Status</h2>
                <p className="mt-0.5 text-[10px] text-dim">Research &amp; text-model failover diagnostics</p>
              </div>
              <button type="button" className="text-dim transition hover:text-chalk" onClick={() => setSettingsOpen(false)} aria-label="Close">✕</button>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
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
          </div>
        </div>
      ) : null}
    </div>
  );
}
