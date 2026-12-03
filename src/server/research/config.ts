/** Server-only configuration for the persistent research engine. */

import path from "node:path";
import { env } from "@/server/env";

export function researchEngineUrl(): string {
  return (env("RESEARCH_ENGINE_URL") ?? "http://127.0.0.1:8001").replace(/\/+$/, "");
}

export function researchCacheDir(): string {
  const configured = env("RESEARCH_CACHE_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "cache");
}
