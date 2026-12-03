/**
 * Request deduplication and privacy-safe usage logging.
 *
 * No prompt text, key, account id or chain-of-thought is stored — only labels,
 * correlation ids, provider/model ids, outcomes, durations and failure classes.
 */

import { createHash } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";

export type UsageEvent = {
  at: string;
  correlationId: string;
  role: string;
  label: string;
  provider: string;
  model: string;
  outcome: "success" | "failure" | "unavailable" | "deduped";
  durationMs: number;
  failureClass?: string;
  attempts?: number;
};

const inFlight = new Map<string, Promise<unknown>>();
const recent = new Map<string, { value: unknown; at: number }>();
const DEDUPE_TTL_MS = 60_000;
const MAX_RECENT = 200;

export function requestKey(provider: string, model: string, label: string, prompt: string): string {
  return createHash("sha256").update(`${provider}|${model}|${label}|${prompt}`).digest("hex");
}

export function dedupe<T>(key: string, job: () => Promise<T>): Promise<T> {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return job();
  const cached = recent.get(key);
  if (cached && Date.now() - cached.at < DEDUPE_TTL_MS) return Promise.resolve(cached.value as T);
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = job().then((value) => {
    recent.set(key, { value, at: Date.now() });
    if (recent.size > MAX_RECENT) {
      const oldest = [...recent.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) recent.delete(oldest[0]);
    }
    return value;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

function usageFile(): string {
  const dir = env("BF_INTELLIGENCE_DATA_DIR")
    ? path.resolve(env("BF_INTELLIGENCE_DATA_DIR")!)
    : path.join(process.cwd(), "data", "intelligence");
  return path.join(dir, "text-usage.jsonl");
}

export async function logUsage(event: UsageEvent): Promise<void> {
  try {
    const file = usageFile();
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(event)}\n`, "utf8");
  } catch {
    // Usage logging must never break a generation.
  }
}

export function resetDedupe(): void {
  inFlight.clear();
  recent.clear();
}
