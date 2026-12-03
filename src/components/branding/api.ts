"use client";

/** Typed, abortable fetch helper with honest error mapping for the studio. */

import { readSse } from "./sse";

export async function requestSse<T>(
  url: string,
  body: unknown,
  onEvent: (event: string, data: unknown) => void,
  signal?: AbortSignal,
  timeoutMs = 300_000,
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      return { ok: false, error: friendlyError(response.status, errorMessage(payload)), status: response.status };
    }
    let result: T | null = null;
    let streamError = "";
    await readSse(response, (frame) => {
      let data: unknown = null;
      try {
        data = JSON.parse(frame.data);
      } catch {
        return;
      }
      if (frame.event === "result") {
        result = data as T;
      } else if (frame.event === "error") {
        const row = data as { message?: string };
        streamError = typeof row?.message === "string" ? row.message : "Generation failed.";
      } else {
        onEvent(frame.event, data);
      }
    });
    if (streamError) return { ok: false, error: streamError, status: 502 };
    if (result === null) return { ok: false, error: "The harness returned no result.", status: 502 };
    return { ok: true, data: result as T };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && !signal?.aborted) {
      return { ok: false, error: "The harness request timed out. Try a smaller selection.", status: 0 };
    }
    return { ok: false, error: "Could not reach the harness. Try again.", status: 0 };
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

export type RequestOptions = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  accept?: string;
};

export function errorMessage(payload: unknown): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const value = (payload as Record<string, unknown>).error;
    if (typeof value === "string" && value) return value;
  }
  if (payload && typeof payload === "object" && "message" in payload) {
    const value = (payload as Record<string, unknown>).message;
    if (typeof value === "string" && value) return value;
  }
  return "";
}

/** Maps raw HTTP failures to short, honest, user-facing messages. */
export function friendlyError(status: number, raw: string): string {
  if (status === 401 || status === 403) {
    return "Authentication failed on the server. Check the provider keys and try again.";
  }
  if (status === 429) {
    // Prefer the provider's honest detail (e.g. the Cloudflare Neuron limit or
    // the app's own per-route limiter) over a generic message.
    const detail = raw.trim();
    if (!detail) return "Rate limit or quota reached on the provider. Wait a moment and try again.";
    return /quota|neuron|rate limit|too many|wait a moment/i.test(detail)
      ? detail
      : `${detail} Wait a moment and try again.`;
  }
  if (status === 0) {
    if (/timeout|timed out/i.test(raw)) return "The request timed out. Try again.";
    return "Could not reach the server. Check your connection and try again.";
  }
  if (status >= 500) {
    return "The server could not complete that request. Try again shortly.";
  }
  return raw || "That request could not be completed.";
}

export async function request<T>(url: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  let timedOut = false;
  const timer =
    options.timeoutMs && options.timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, options.timeoutMs)
      : null;

  const isPost = options.body !== undefined || (options.method ?? "").toUpperCase() === "POST";
  const headers: Record<string, string> = { accept: options.accept ?? "application/json" };
  if (options.body !== undefined) headers["content-type"] = "application/json";

  try {
    const response = await fetch(url, {
      method: options.method ?? (isPost ? "POST" : "GET"),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true, data: payload as T };
    return {
      ok: false,
      error: friendlyError(response.status, errorMessage(payload)),
      status: response.status,
    };
  } catch (caught) {
    if (timedOut) return { ok: false, error: friendlyError(0, "timeout"), status: 0 };
    if (caught instanceof DOMException && caught.name === "AbortError") {
      return { ok: false, error: "cancelled", status: 0 };
    }
    return { ok: false, error: friendlyError(0, ""), status: 0 };
  } finally {
    if (timer !== null) window.clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

/** Starts a Blob download in the browser. No server round-trip. */
export function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "brand"
  );
}
