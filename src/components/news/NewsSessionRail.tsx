"use client";

/** Newsroom session rail — mirrors the Branding Studio rail architecture. */

import { useState } from "react";
import { newspaperById, type NewsChatSummary } from "@/lib/news/types";

type Props = {
  summaries: NewsChatSummary[];
  activeId: string | null;
  busy: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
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

function displayTitle(summary: NewsChatSummary): string {
  if (summary.messageCount === 0 || /verified news$/i.test(summary.title)) return "New research";
  return summary.title;
}

export default function NewsSessionRail({
  summaries,
  activeId,
  busy,
  onNew,
  onOpen,
  onRename,
  onDelete,
  onClose,
  collapsed = false,
  onToggleCollapse,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const visible = summaries.filter((item) => displayTitle(item).toLowerCase().includes(query.toLowerCase()));

  const commit = (id: string) => {
    const value = draft.trim();
    setEditingId(null);
    if (value) onRename(id, value);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[rgba(10,12,18,0.72)]">
      <div className="flex items-center justify-between px-4 py-4">
        {collapsed ? null : (
          <div className="min-w-0">
            <p className="truncate text-[12px] font-semibold text-chalk">Research</p>
            <p className="mono-code truncate text-dim">{summaries.length} sessions</p>
          </div>
        )}
        <div className="flex items-center gap-1">
          {onToggleCollapse ? (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden rounded-lg px-2 py-1 text-[11px] text-dim transition hover:bg-white/[0.06] hover:text-chalk lg:inline"
              title={collapsed ? "Expand rail" : "Collapse rail"}
              aria-label={collapsed ? "Expand sessions" : "Collapse sessions"}
            >
              {collapsed ? "»" : "«"}
            </button>
          ) : null}
          {onClose ? (
            <button type="button" className="text-fog transition hover:text-chalk lg:hidden" onClick={onClose} aria-label="Close sessions">✕</button>
          ) : null}
        </div>
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={onNew}
          disabled={busy}
          title="New Research"
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-lime/40 bg-gradient-to-r from-lime/90 to-emerald-400/80 px-3 py-2.5 text-[11px] font-bold text-[#090a0f] shadow-[0_8px_28px_rgba(200,255,61,0.16)] transition hover:brightness-110 disabled:opacity-50"
        >
          <span className="text-base leading-none">＋</span>
          {collapsed ? null : <span>+ New Research</span>}
        </button>
        {collapsed ? null : (
          <div className="relative mt-3">
            <span aria-hidden="true" className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-dim">⌕</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search research"
              aria-label="Search research sessions"
              className="field py-1.5 pl-7 text-[11px]"
            />
          </div>
        )}
      </div>

      <nav aria-label="Research sessions" className="studio-rail mt-4 min-h-0 flex-1 overflow-y-auto px-2">
        {visible.length === 0 ? (
          <p className="px-3 py-6 text-center text-[10px] text-dim">
            {summaries.length === 0 ? "No research yet." : "No matching research."}
          </p>
        ) : (
          <ul className="space-y-1">
            {visible.map((item) => {
              const active = item.id === activeId;
              return (
                <li key={item.id}>
                  <div className={`group flex items-center gap-1 rounded-xl border px-2 py-2 transition-colors ${active ? "border-lime/25 bg-lime/[0.08]" : "border-transparent hover:bg-white/[0.04]"}`}>
                    {editingId === item.id ? (
                      <input
                        autoFocus
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") commit(item.id);
                          if (event.key === "Escape") setEditingId(null);
                        }}
                        onBlur={() => commit(item.id)}
                        className="min-w-0 flex-1 rounded border border-white/20 bg-black/40 px-1.5 py-1 text-[11px] text-chalk outline-none"
                        aria-label="Session title"
                      />
                    ) : (
                      <button type="button" onClick={() => onOpen(item.id)} className="min-w-0 flex-1 text-left">
                        <span className={`block truncate text-[11px] font-medium ${active ? "text-chalk" : "text-fog"}`}>
                          {displayTitle(item)}
                        </span>
                        {collapsed ? null : (
                          <span className="mono-code mt-0.5 block text-dim">
                            {(item.newspaper ? `${newspaperById(item.newspaper)?.shortLabel ?? "Global"} · ` : "")}
                            {relative(item.updatedAt)} · {item.storyCount} stories
                          </span>
                        )}
                      </button>
                    )}
                    {collapsed ? null : (
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          className="rounded px-1 py-0.5 text-[10px] text-dim hover:text-chalk"
                          onClick={() => { setEditingId(item.id); setDraft(displayTitle(item)); }}
                          aria-label={`Rename ${displayTitle(item)}`}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          className="rounded px-1 py-0.5 text-[10px] text-dim hover:text-red-300"
                          onClick={() => { if (window.confirm(`Delete “${displayTitle(item)}”?`)) onDelete(item.id); }}
                          aria-label={`Delete ${displayTitle(item)}`}
                        >
                          🗑
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <div className="border-t border-white/[0.07] px-3 py-3">
        <p className="text-center text-[10px] text-dim">Your research, persisted locally.</p>
      </div>
    </div>
  );
}
