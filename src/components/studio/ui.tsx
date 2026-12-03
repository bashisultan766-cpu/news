"use client";

/** Reusable, present-only pieces for the studio. */

import { useEffect, useState, type ReactNode } from "react";
import type { ToastItem } from "./context";

/** Present-only status vocabulary (mirrors the name-check verdict). */
export type ResearchStatus =
  | "clear"
  | "taken"
  | "unverified"
  | "available"
  | "needs-verification";

/** Renders one of our own generated SVGs on a fixed-height paper tile. */
export function SvgArt({
  svg,
  label,
  className = "",
  paper,
}: {
  svg: string;
  label: string;
  className?: string;
  paper?: string;
}) {
  return (
    <div
      className={`studio-paper ${className}`}
      style={paper ? { backgroundColor: paper } : undefined}
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function StatusBadge({ status, small = false }: { status: ResearchStatus; small?: boolean }) {
  const map: Record<ResearchStatus, { label: string; className: string }> = {
    clear: {
      label: "CLEAR",
      className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    },
    available: {
      label: "CLEAR",
      className: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    },
    taken: {
      label: "TAKEN",
      className: "border-red-400/30 bg-red-400/10 text-red-300",
    },
    unverified: {
      label: "UNVERIFIED",
      className: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    },
    "needs-verification": {
      label: "UNVERIFIED",
      className: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    },
  };
  const entry = map[status] ?? map.unverified!;
  return (
    <span
      className={`inline-flex items-center rounded-full border font-semibold tracking-wide ${entry.className} ${
        small ? "px-2 py-0.5 text-[9px]" : "px-2.5 py-1 text-[10px]"
      }`}
    >
      {entry.label}
    </span>
  );
}

export function DomainBadge({
  status,
}: {
  status: "available" | "registered" | "reserved" | "unknown" | "unverified";
}) {
  const tones: Record<typeof status, string> = {
    available: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    registered: "border-red-400/30 bg-red-400/10 text-red-300",
    reserved: "border-amber-400/30 bg-amber-400/10 text-amber-300",
    unknown: "border-line bg-panel-2 text-fog",
    unverified: "border-amber-400/30 bg-amber-400/10 text-amber-300",
  };
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${tones[status]}`}>
      {status}
    </span>
  );
}

/** Free-text chips: type + Enter, or paste comma-separated values. */
export function ChipInput({
  label,
  values,
  onChange,
  suggestions = [],
  placeholder = "Type a value and press Enter (comma-separated)",
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState("");

  const commitText = () => {
    const parts = text
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const merged = [...values];
    for (const part of parts) if (!merged.some((item) => item.toLowerCase() === part.toLowerCase())) merged.push(part);
    onChange(merged);
    setText("");
  };

  const toggle = (value: string) => {
    if (values.some((item) => item.toLowerCase() === value.toLowerCase())) {
      onChange(values.filter((item) => item.toLowerCase() !== value.toLowerCase()));
    } else {
      onChange([...values, value]);
    }
  };

  return (
    <div>
      <span className="label">{label}</span>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {values.length === 0 ? (
          <span className="text-xs text-dim">None added yet</span>
        ) : (
          values.map((value) => (
            <button
              key={value}
              type="button"
              className="btn border-lime/40 bg-lime/10 px-2 py-1 text-[11px] text-chalk"
              onClick={() => toggle(value)}
              aria-label={`Remove ${value}`}
              title="Remove"
            >
              {value} <span aria-hidden="true">×</span>
            </button>
          ))
        )}
      </div>
      <input
        className="field"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            commitText();
          }
        }}
        onBlur={commitText}
        placeholder={placeholder}
        aria-label={`Add ${label}`}
      />
      {suggestions.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {suggestions.slice(0, 8).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="chip"
              data-active={values.some((item) => item.toLowerCase() === suggestion.toLowerCase())}
              onClick={() => toggle(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Injects the chosen brand fonts for the typography sample. */
export function FontLink({ href }: { href: string }) {
  useEffect(() => {
    if (!href) return;
    const id = "studio-brand-fonts";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = href;
    return () => {
      link?.remove();
    };
  }, [href]);
  return null;
}

export function Panel({
  title,
  description,
  action,
  children,
  className = "",
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card p-5 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-chalk">{title}</h3>
          {description ? <p className="mt-1 text-xs leading-relaxed text-fog">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function DataRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-b border-line/70 py-2.5 last:border-0">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">{label}</div>
      <div className="mt-1 text-sm leading-relaxed text-chalk">{children}</div>
    </div>
  );
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: T; label: string }[];
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="studio-rail mb-5 flex gap-1 overflow-x-auto rounded-xl border border-line bg-panel-2 p-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
            active === tab.id ? "bg-lime text-[#0b0d04]" : "text-fog hover:text-chalk"
          }`}
          onClick={() => onChange(tab.id)}
          aria-pressed={active === tab.id}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-3 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-200">
      {message}
    </p>
  );
}

export function BusyLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="status" className="mt-3 flex items-center gap-2 text-xs text-lime">
      <span className="studio-spin inline-block h-3 w-3 rounded-full border border-lime/30 border-t-lime" />
      {text}
    </p>
  );
}

export function ToastStack({ toasts, dismiss }: { toasts: ToastItem[]; dismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[min(92vw,22rem)] flex-col gap-2">
      {toasts.map((toast) => {
        const tone =
          toast.tone === "error"
            ? "border-red-400/40 bg-red-950/90 text-red-100"
            : toast.tone === "ok"
              ? "border-lime/40 bg-[#151a08] text-lime"
              : "border-line-strong bg-panel-2 text-chalk";
        return (
          <button
            key={toast.id}
            type="button"
            onClick={() => dismiss(toast.id)}
            className={`pointer-events-auto rounded-xl border px-4 py-3 text-left text-xs shadow-xl ${tone}`}
          >
            {toast.text}
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong bg-panel-2/50 px-5 py-8 text-center">
      <p className="text-sm font-medium text-chalk">{title}</p>
      <div className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-fog">{children}</div>
    </div>
  );
}
