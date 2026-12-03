/**
 * Keyless DuckDuckGo HTML fallback.
 *
 * This is a best-effort fallback for local/no-key installs. DuckDuckGo may show
 * a CAPTCHA, return HTTP 202/429, or change its markup; every one of those cases
 * is reported as blocked/error and never converted into "no conflicts".
 */

import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import type { WebResult } from "@/server/nameChecker/webTypes";

const TIMEOUT_MS = 8_000;
const DEFAULT_LIMIT = 8;

const HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "cache-control": "no-cache",
  pragma: "no-cache",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
};

export type DdgStatus = "ok" | "blocked" | "error";

export type DdgSearchResult = {
  status: DdgStatus;
  results: WebResult[];
  note: string;
};

export function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const point = Number(code);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => {
      const point = Number.parseInt(code, 16);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : "";
    });
}

export function stripTags(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

export function extractResultUrl(rawHref: string): string | null {
  const href = decodeHtml(rawHref).trim();
  if (!href) return null;

  let url: URL;
  try {
    url = new URL(href, "https://duckduckgo.com");
  } catch {
    return null;
  }

  if (url.hostname === "duckduckgo.com" || url.hostname.endsWith(".duckduckgo.com")) {
    if (url.pathname.startsWith("/l/")) {
      const target = url.searchParams.get("uddg");
      if (!target) return null;
      try {
        url = new URL(target);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.hostname.endsWith("duckduckgo.com")) return null;
  url.hash = "";
  const safe = url.toString();
  return isSafeExternalUrl(safe) ? safe : null;
}

export function looksBlocked(html: string): boolean {
  const haystack = html.toLowerCase();
  return (
    haystack.includes("anomaly-modal") ||
    haystack.includes("captcha") ||
    haystack.includes("unusual traffic") ||
    haystack.includes("challenge-form")
  );
}

export function parseDuckDuckGoHtml(html: string, limit = DEFAULT_LIMIT): WebResult[] {
  const anchors: { title: string; href: string }[] = [];
  const anchorPattern = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorPattern.exec(html)) !== null) {
    const hrefMatch = /href="([^"]*)"/i.exec(match[0]);
    if (!hrefMatch?.[1]) continue;
    const title = stripTags(match[1] ?? "");
    if (!title) continue;
    anchors.push({ title, href: hrefMatch[1] });
  }

  const snippets: string[] = [];
  const snippetPattern = /<(?:a|div)\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi;
  while ((match = snippetPattern.exec(html)) !== null) {
    snippets.push(stripTags(match[1] ?? ""));
  }

  const results: WebResult[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < anchors.length && results.length < limit; index += 1) {
    const anchor = anchors[index];
    if (!anchor) continue;
    const url = extractResultUrl(anchor.href);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({
      title: anchor.title,
      url,
      snippet: snippets[index] ?? "",
      source: "duckduckgo",
    });
  }

  return results;
}

export type DdgDeps = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export async function searchDuckDuckGo(
  query: string,
  deps: DdgDeps = {},
): Promise<DdgSearchResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { status: "error", results: [], note: "Empty search query." };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetchImpl(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(trimmed)}`,
      { headers: HEADERS, redirect: "follow", signal },
    );
  } catch {
    return {
      status: "error",
      results: [],
      note: "DuckDuckGo search timed out or the network is unavailable.",
    };
  }

  if (response.status === 202 || response.status === 403 || response.status === 429) {
    return {
      status: "blocked",
      results: [],
      note: `DuckDuckGo blocked the request (HTTP ${response.status}). Add a search API key for reliable results.`,
    };
  }

  if (!response.ok) {
    return {
      status: "error",
      results: [],
      note: `DuckDuckGo search failed with HTTP ${response.status}.`,
    };
  }

  let html = "";
  try {
    html = await response.text();
  } catch {
    return {
      status: "error",
      results: [],
      note: "DuckDuckGo returned an unreadable response.",
    };
  }

  if (looksBlocked(html)) {
    return {
      status: "blocked",
      results: [],
      note: "DuckDuckGo presented a CAPTCHA or bot challenge. Add a search API key for reliable results.",
    };
  }

  const results = parseDuckDuckGoHtml(html);
  return {
    status: "ok",
    results,
    note:
      results.length > 0
        ? `DuckDuckGo returned ${results.length} results.`
        : "DuckDuckGo responded with no results for this query.",
  };
}
