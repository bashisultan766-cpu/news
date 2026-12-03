"use client";

/** Minimal XSS-safe Markdown renderer: bold, italics and clean lists. No raw HTML. */

import { Fragment, type ReactNode } from "react";

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(<Fragment key={`${keyPrefix}-t${index}`}>{text.slice(cursor, match.index)}</Fragment>);
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(<strong key={`${keyPrefix}-b${index}`} className="font-semibold text-chalk">{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(<em key={`${keyPrefix}-i${index}`} className="italic text-fog">{token.slice(1, -1)}</em>);
    }
    cursor = match.index + token.length;
    index += 1;
  }
  if (cursor < text.length) nodes.push(<Fragment key={`${keyPrefix}-tail`}>{text.slice(cursor)}</Fragment>);
  return nodes;
}

export default function Markdown({ content }: { content: string }) {
  const lines = content.split("\n");
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flush = (): void => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={`list-${blocks.length}`} className={`my-2 space-y-1 pl-5 text-[13px] leading-[1.7] text-fog ${list.ordered ? "list-decimal" : "list-disc"}`}>
        {list.items.map((item, index) => <li key={index}>{inline(item, `li-${blocks.length}-${index}`)}</li>)}
      </Tag>,
    );
    list = null;
  };

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    const numbered = trimmed.match(/^\d+\.\s+(.*)$/);
    const bulleted = trimmed.match(/^[-•]\s+(.*)$/);
    if (numbered || bulleted) {
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flush();
        list = { ordered, items: [] };
      }
      list.items.push((numbered ?? bulleted)![1]!);
      return;
    }
    flush();
    if (!trimmed) {
      blocks.push(<div key={`space-${index}`} className="h-2" />);
      return;
    }
    const isLabel = /^(Verified Unique|Unverified \/ Needs Review)$/.test(trimmed);
    blocks.push(
      <p key={`p-${index}`} className={`text-[13px] leading-[1.75] ${isLabel ? "mt-2 font-semibold text-chalk" : "text-fog"}`}>
        {inline(trimmed, `p-${index}`)}
      </p>,
    );
  });
  flush();

  return <div className="space-y-0.5">{blocks}</div>;
}
