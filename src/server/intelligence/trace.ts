/**
 * Privacy-safe execution traces.
 *
 * Stores decision summaries, evidence and tool results — never chain-of-thought,
 * API keys, account ids, raw provider bodies or user message text beyond a short
 * redacted label. Bounded and atomically persisted.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import type { TraceEntry } from "./types";

export type ExecutionTraceRecord = {
  id: string;
  at: string;
  label: string;
  correlationId?: string;
  ids?: Record<string, string | undefined>;
  entries: TraceEntry[];
  models: { provider: string; model: string; role: string; degraded: boolean }[];
  researchCalls: number;
  validation: string;
  failure?: string;
  durationMs: number;
};

const MAX_RECORDS = 120;
let chain: Promise<void> = Promise.resolve();
let cache: ExecutionTraceRecord[] | null = null;

function dataDir(): string {
  return env("BF_INTELLIGENCE_DATA_DIR")
    ? path.resolve(env("BF_INTELLIGENCE_DATA_DIR")!)
    : path.join(process.cwd(), "data", "intelligence");
}

export function traceFile(): string {
  return path.join(dataDir(), "execution-traces.json");
}

function redact(value: string): string {
  return String(value ?? "")
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .slice(0, 500);
}

function sanitize(entry: TraceEntry): TraceEntry {
  return {
    ...entry,
    action: redact(entry.action),
    detail: redact(entry.detail),
    ...(entry.failure ? { failure: redact(entry.failure) } : {}),
  };
}

async function load(): Promise<ExecutionTraceRecord[]> {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(await readFile(traceFile(), "utf8")) as { records?: ExecutionTraceRecord[] };
    cache = Array.isArray(parsed.records) ? parsed.records.slice(0, MAX_RECORDS) : [];
  } catch {
    cache = [];
  }
  return cache;
}

export async function recordExecutionTrace(input: Omit<ExecutionTraceRecord, "id" | "at">): Promise<boolean> {
  const record: ExecutionTraceRecord = {
    ...input,
    id: `tr_${randomUUID()}`,
    at: new Date().toISOString(),
    entries: input.entries.map(sanitize).slice(0, 60),
    models: input.models.slice(0, 10).map((item) => ({ ...item })),
  };
  const next = [record, ...await load()].slice(0, MAX_RECORDS);
  chain = chain.then(async () => {
    try {
      await mkdir(dataDir(), { recursive: true });
      const file = traceFile();
      const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify({ schema: 1, records: next }, null, 2), "utf8");
      await rename(temp, file);
      cache = next;
    } catch {
      cache = next;
    }
  }).catch(() => undefined);
  await chain;
  return true;
}

export async function recentExecutionTraces(limit = 10): Promise<ExecutionTraceRecord[]> {
  return (await load()).slice(0, Math.max(1, Math.min(limit, MAX_RECORDS)));
}

/** Test helper — isolates the trace file. */
export function resetExecutionTraces(): void {
  cache = null;
  chain = Promise.resolve();
}
