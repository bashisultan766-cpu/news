/**
 * Optional Paperclip bridge.
 *
 * Paperclip is a separate agent-team control plane. Brand Forge remains the
 * source of truth for brands, assets and approvals. This adapter is disabled
 * by default, refuses non-loopback URLs, never places a token in a URL or log,
 * and fails honestly when Paperclip is unavailable.
 */

import { env, envFlag } from "@/server/env";

export type PaperclipStatus = {
  enabled: boolean;
  configured: boolean;
  reachable: boolean;
  detail: string;
};

export type PaperclipTask = {
  title: string;
  brief: string;
  brandId?: string;
  chatId?: string;
  kind?: "research" | "brand-review" | "asset-review";
};

export type PaperclipResult =
  | { ok: true; id: string }
  | { ok: false; detail: string };

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DEFAULT_URL = "http://127.0.0.1:3100";

export function paperclipEnabled(): boolean {
  return envFlag("BRANDING_PAPERCLIP_ENABLED", false);
}

function endpoint(): { url: URL; token?: string } | { error: string } {
  const raw = env("BRANDING_PAPERCLIP_URL") ?? DEFAULT_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: "Paperclip URL is not valid." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { error: "Paperclip URL must use http(s)." };
  }
  if (!LOOPBACK.has(url.hostname.toLowerCase())) {
    return { error: "Paperclip URL must be loopback-only." };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { error: "Paperclip URL must not contain credentials, query or fragment." };
  }
  return { url, token: env("BRANDING_PAPERCLIP_TOKEN") };
}

function timeoutMs(): number {
  const raw = Number(env("BRANDING_PAPERCLIP_TIMEOUT_MS") ?? "8000");
  return Number.isFinite(raw) ? Math.min(30_000, Math.max(1000, Math.floor(raw))) : 8000;
}

export async function paperclipStatus(): Promise<PaperclipStatus> {
  const enabled = paperclipEnabled();
  const target = endpoint();
  if (!enabled) {
    return { enabled: false, configured: false, reachable: false, detail: "Paperclip bridge is disabled." };
  }
  if ("error" in target) {
    return { enabled: true, configured: false, reachable: false, detail: target.error };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  try {
    const response = await fetch(new URL("/", target.url), {
      signal: controller.signal,
      headers: target.token ? { authorization: `Bearer ${target.token}` } : {},
    });
    return {
      enabled: true,
      configured: true,
      reachable: response.ok || response.status < 500,
      detail: response.ok || response.status < 500 ? "Paperclip is reachable." : "Paperclip returned an error.",
    };
  } catch {
    return { enabled: true, configured: true, reachable: false, detail: "Paperclip is unreachable." };
  } finally {
    clearTimeout(timer);
  }
}

export async function createPaperclipTask(
  task: PaperclipTask,
  opts: { signal?: AbortSignal } = {},
): Promise<PaperclipResult> {
  if (!paperclipEnabled()) return { ok: false, detail: "Paperclip bridge is disabled." };
  const target = endpoint();
  if ("error" in target) return { ok: false, detail: target.error };

  const rawPath = env("BRANDING_PAPERCLIP_TASK_PATH") ?? "/api/tasks";
  let path = rawPath;
  try {
    const parsed = new URL(rawPath, target.url);
    if (parsed.origin !== target.url.origin) return { ok: false, detail: "Task path must be local." };
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    return { ok: false, detail: "Task path is not valid." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs());
  const onAbort = (): void => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(new URL(path, target.url), {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
      },
      body: JSON.stringify({
        title: task.title.slice(0, 160),
        description: task.brief.slice(0, 4000),
        ...(task.brandId ? { brandId: task.brandId } : {}),
        ...(task.chatId ? { chatId: task.chatId } : {}),
        ...(task.kind ? { kind: task.kind } : {}),
        source: "brand-forge",
      }),
    });
    if (!response.ok) return { ok: false, detail: `Paperclip rejected the task (HTTP ${response.status}).` };
    const payload: unknown = await response.json().catch(() => null);
    const id = payload && typeof payload === "object" && "id" in payload
      ? String((payload as { id: unknown }).id).slice(0, 120)
      : "";
    return id ? { ok: true, id } : { ok: false, detail: "Paperclip did not return a task id." };
  } catch {
    return { ok: false, detail: "Paperclip could not be reached. The local job was not affected." };
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}
