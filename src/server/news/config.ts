/** Server-only paths and limits for the News Revamp Agent. */

import path from "node:path";
import { env } from "@/server/env";

export function newsDataDir(): string {
  const configured = env("NEWS_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "news-revamp");
}

export function researchEngineUrl(): string {
  const configured = env("NEWS_ENGINE_URL");
  return (configured ?? "http://127.0.0.1:8001").replace(/\/+$/, "");
}

export function newsMaxImages(): number {
  const raw = Number(env("NEWS_MAX_IMAGES"));
  if (!Number.isFinite(raw)) return 4;
  return Math.max(1, Math.min(6, Math.floor(raw)));
}

export function newsSearchTimeoutMs(): number {
  const raw = Number(env("NEWS_SEARCH_TIMEOUT_MS"));
  if (!Number.isFinite(raw)) return 45_000;
  return Math.max(5_000, Math.min(90_000, Math.floor(raw)));
}

export function newsScrapeTimeoutMs(): number {
  const raw = Number(env("NEWS_SCRAPE_TIMEOUT_MS"));
  if (!Number.isFinite(raw)) return 55_000;
  return Math.max(5_000, Math.min(120_000, Math.floor(raw)));
}
