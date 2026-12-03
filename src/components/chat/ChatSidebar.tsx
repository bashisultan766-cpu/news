"use client";

/** Slim glass rail for brand projects. All session state stays in useChatStudio. */

import { useEffect, useState, type ReactNode } from "react";
import type { ChatSession, ChatSummary } from "@/lib/brandingStudio/studioTypes";
import { request } from "@/components/branding/api";
import type { StudioStatus } from "./useChatStudio";

type Props = {
  summaries: ChatSummary[];
  chat: ChatSession | null;
  status: StudioStatus | null;
  statusError: string;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onSaveInstructions: (value: string) => void;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
};

function relative(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <div className="glass-panel relative z-10 w-full max-w-md p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-chalk">{title}</h2>
          <button type="button" className="text-fog transition hover:text-chalk" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function ChatSidebar({
  summaries,
  chat,
  status,
  statusError,
  onNew,
  onOpen,
  onRename,
  onDelete,
  onSaveInstructions,
  onClose,
  collapsed = false,
  onToggleCollapse,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [instructions, setInstructions] = useState("");
  const [modal, setModal] = useState<"instructions" | null>(null);
  const [learning, setLearning] = useState<{ rejections: number; wins: number }>({ rejections: 0, wins: 0 });
  const [promoting, setPromoting] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setInstructions(chat?.customInstructions ?? "");
  }, [chat?.id, chat?.customInstructions]);

  useEffect(() => {
    void request<{ rejections: number; wins: number }>("/api/branding/harness/learn")
      .then((result) => { if (result.ok) setLearning(result.data); })
      .catch(() => undefined);
  }, []);

  const commitRename = (id: string) => {
    const value = draft.trim();
    setEditingId(null);
    if (value) onRename(id, value);
  };

  const visible = summaries.filter((item) => item.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="flex h-full min-h-0 flex-col bg-[rgba(10,12,18,0.72)]">
      <div className="flex items-center justify-between px-4 py-4">
        {collapsed ? null : (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-lime/30 bg-lime/10 text-[11px] font-bold text-lime">
              BF
            </span>
            <div className="min-w-0">
              <p className="truncate text-[12px] font-bold tracking-tight text-chalk">Projects</p>
              <p className="truncate text-[9px] uppercase tracking-[0.14em] text-dim">{summaries.length} sessions</p>
            </div>
          </div>
        )}
        <div className="flex items-center gap-1">
          {onToggleCollapse ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden rounded-lg px-2 py-1 text-[11px] text-dim transition hover:bg-white/[0.06] hover:text-chalk lg:inline"
              title={collapsed ? "Expand rail" : "Collapse rail"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? "»" : "«"}
            </button>
          ) : null}
          {onClose ? (
            <button type="button" className="text-fog transition hover:text-chalk lg:hidden" onClick={onClose} aria-label="Close chats">✕</button>
          ) : null}
        </div>
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={onNew}
          title="New Brand Project"
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-lime/40 bg-gradient-to-r from-lime/90 to-emerald-400/80 px-3 py-2.5 text-[11px] font-bold text-[#090a0f] shadow-[0_8px_28px_rgba(200,255,61,0.16)] transition hover:brightness-110"
        >
          <span className="text-base leading-none">＋</span>
          {collapsed ? null : <span>+ New Brand Project</span>}
        </button>
        {collapsed ? null : (
          <div className="relative mt-3">
            <span aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-dim">⌕</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search sessions"
              aria-label="Search sessions"
              className="field py-1.5 pl-7 text-[11px]"
            />
          </div>
        )}
      </div>

      <nav aria-label="Conversations" className="studio-rail mt-4 min-h-0 flex-1 overflow-y-auto px-2">
        {visible.length === 0 ? (
          <p className="px-3 py-6 text-center text-[10px] text-dim">
            {summaries.length === 0 ? "No projects yet." : "No matching projects."}
          </p>
        ) : (
          <ul className="space-y-1">
            {visible.map((item) => {
              const active = chat?.id === item.id;
              return (
                <li key={item.id}>
                  <div className={`group flex items-center gap-1 rounded-xl border px-2 py-2 transition-colors ${active ? "border-lime/25 bg-lime/[0.08]" : "border-transparent hover:bg-white/[0.04]"}`}>
                    {editingId === item.id ? (
                      <input
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") commitRename(item.id);
                          if (event.key === "Escape") setEditingId(null);
                        }}
                        onBlur={() => commitRename(item.id)}
                        className="min-w-0 flex-1 rounded border border-white/20 bg-black/40 px-1.5 py-1 text-[11px] text-chalk outline-none"
                        aria-label="Conversation title"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpen(item.id)}
                        aria-current={active ? "page" : undefined}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className={`block truncate text-[11px] font-medium ${active ? "text-chalk" : "text-fog"}`}>{item.title}</span>
                        {collapsed ? null : (
                          <span className="mono-code mt-0.5 block text-dim">
                            {relative(item.updatedAt)} · {item.messageCount} messages
                          </span>
                        )}
                      </button>
                    )}
                    {collapsed ? null : (
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button type="button" className="rounded px-1 py-0.5 text-[10px] text-dim hover:text-chalk" onClick={() => { setEditingId(item.id); setDraft(item.title); }} aria-label={`Rename ${item.title}`}>✎</button>
                        <button type="button" className="rounded px-1 py-0.5 text-[10px] text-dim hover:text-red-300" onClick={() => { if (window.confirm(`Delete “${item.title}”?`)) onDelete(item.id); }} aria-label={`Delete ${item.title}`}>🗑</button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="border-t border-white/[0.08] p-3">
        <button
          type="button"
          className="flex w-full items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-[10px] font-medium text-fog transition hover:bg-white/[0.06] hover:text-chalk disabled:opacity-40"
          disabled={!chat}
          onClick={() => setModal("instructions")}
          title="Brand Preferences"
        >
          <span aria-hidden="true">✎</span>
          {collapsed ? null : <span>Brand Preferences</span>}
        </button>
      </div>

      {modal === "instructions" ? (
        <Modal title="Brand Preferences" onClose={() => setModal(null)}>
          <p className="mb-3 text-[11px] leading-relaxed text-dim">
            Set the tone and preferences for this project. These apply only here.
          </p>
          <textarea
            className="field min-h-[140px] resize-y text-[12px] leading-relaxed"
            value={instructions}
            maxLength={6000}
            placeholder="e.g. Keep it minimal and editorial. Avoid gradients."
            onChange={(event) => setInstructions(event.target.value)}
            aria-label="Brand instructions"
          />
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
            <p className="label mb-2">Internal diagnostics</p>
            <div className="space-y-1.5 mono-code text-dim">
              <p>Workspace: {statusError ? "Unavailable" : status ? "Ready" : "Checking…"}</p>
              <p>Auth: {status?.auth ? `${status.auth.mode}${status.auth.authenticated ? " · active" : ""}` : "Checking…"}</p>
              <p>Learned directions: {learning.wins} · refinements: {learning.rejections}</p>
            </div>
            <button
              type="button"
              className="btn mt-3 px-3 py-1.5 text-[10px]"
              disabled={promoting}
              onClick={() => {
                setPromoting(true);
                void request("/api/branding/harness/learn", { method: "POST" })
                  .then(() => request<{ rejections: number; wins: number }>("/api/branding/harness/learn"))
                  .then((result) => { if (result.ok) setLearning(result.data); })
                  .finally(() => setPromoting(false));
              }}
            >
              {promoting ? "Working…" : "Refresh learned notes"}
            </button>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              className="btn btn-primary px-4 py-1.5 text-[11px]"
              onClick={() => { onSaveInstructions(instructions); setModal(null); }}
            >
              Save preferences
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
