/**
 * Backend history for the Name & Domain Checker.
 *
 * Results are stored as JSON so the module works without a database. Writes are
 * serialized and atomic (temp file + rename). If the filesystem is read-only or
 * the directory cannot be created, the process keeps serving from memory and
 * reports that persistence failed instead of throwing into the route.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import type { NameCheckHistoryEntry, NameCheckReport } from "@/lib/nameChecker/types";

const SCHEMA = 1;
const MAX_RECORDS = 100;

type StoredFile = {
  schema: number;
  entries: NameCheckReport[];
};

let memory: NameCheckReport[] | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

function dataDir(): string {
  const configured = env("NAME_CHECKER_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "name-checker");
}

export function historyFile(): string {
  return path.join(dataDir(), "history.json");
}

function isReport(value: unknown): value is NameCheckReport {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<NameCheckReport>;
  return (
    typeof row.id === "string" &&
    typeof row.name === "string" &&
    typeof row.checkedAt === "string" &&
    (row.verdict === "clear" ||
      row.verdict === "taken" ||
      row.verdict === "unverified" ||
      // Legacy history entries written before the 3-state rename.
      row.verdict === "available" ||
      row.verdict === "needs-verification") &&
    Array.isArray(row.domains) &&
    Array.isArray(row.registries) &&
    Boolean(row.web) &&
    typeof row.web === "object"
  );
}

function parseFile(raw: string): NameCheckReport[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const candidate = parsed as Partial<StoredFile>;
    if (candidate.schema !== SCHEMA || !Array.isArray(candidate.entries)) return [];
    return candidate.entries.filter(isReport).slice(0, MAX_RECORDS);
  } catch {
    return [];
  }
}

async function readFromDisk(): Promise<NameCheckReport[]> {
  try {
    const raw = await readFile(historyFile(), "utf8");
    return parseFile(raw);
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code)
        : "";
    if (code === "ENOENT") return [];
    persistent = false;
    return memory ?? [];
  }
}

async function load(): Promise<NameCheckReport[]> {
  if (memory) return memory;
  memory = await readFromDisk();
  return memory;
}

async function writeToDisk(entries: NameCheckReport[]): Promise<void> {
  const directory = dataDir();
  await mkdir(directory, { recursive: true });
  const file = historyFile();
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify({ schema: SCHEMA, entries }, null, 2), "utf8");
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export type SaveResult = { persisted: boolean };

export async function saveCheck(report: NameCheckReport): Promise<SaveResult> {
  let persisted = true;

  const job = writeChain.then(async () => {
    const entries = await load();
    const next = [report, ...entries.filter((entry) => entry.id !== report.id)].slice(0, MAX_RECORDS);
    memory = next;
    try {
      await writeToDisk(next);
      persistent = true;
    } catch {
      persistent = false;
      persisted = false;
    }
  });

  writeChain = job.catch(() => undefined);
  await job;
  return { persisted };
}

function toEntry(report: NameCheckReport): NameCheckHistoryEntry {
  return {
    id: report.id,
    name: report.name,
    slug: report.slug,
    verdict: report.verdict,
    summary: report.summary,
    checkedAt: report.checkedAt,
    takenDomains: report.domains
      .filter((entry) => entry.status === "registered" || entry.status === "reserved")
      .map((entry) => entry.domain),
    conflictCount: report.web.conflicts.filter((entry) => entry.kind === "exact").length,
  };
}

export async function listHistory(limit = 20): Promise<NameCheckHistoryEntry[]> {
  const entries = await load();
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), 50)) : 20;
  return entries.slice(0, safeLimit).map(toEntry);
}

export async function getHistoryReport(id: string): Promise<NameCheckReport | null> {
  const entries = await load();
  return entries.find((entry) => entry.id === id) ?? null;
}

export type DeleteResult = { deleted: number; persisted: boolean };

export async function deleteHistory(id?: string): Promise<DeleteResult> {
  let deleted = 0;
  let persisted = true;

  const job = writeChain.then(async () => {
    const entries = await load();
    const next = id ? entries.filter((entry) => entry.id !== id) : [];
    deleted = entries.length - next.length;
    memory = next;
    try {
      await writeToDisk(next);
      persistent = true;
    } catch {
      persistent = false;
      persisted = false;
    }
  });

  writeChain = job.catch(() => undefined);
  await job;
  return { deleted, persisted };
}

export function storageStatus(): { persistent: boolean; file: string } {
  return { persistent, file: historyFile() };
}

/** Test helper: forget in-memory state so a new data directory is picked up. */
export function resetHistoryStore(): void {
  memory = null;
  writeChain = Promise.resolve();
  persistent = true;
}
