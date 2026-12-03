/**
 * Persistent cross-project naming memory.
 *
 * Deterministic exact/fuzzy/phonetic checks — never delegated to an LLM. All
 * names ever generated, selected or rejected are retained so an unrelated new
 * project cannot silently reuse a protected name such as an earlier "Koraq".
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import { allChats } from "@/server/brandingStudio/studioChat/store";

export type NamingStatus = "candidate" | "selected" | "approved" | "rejected";

export type NamingRecord = {
  id: string;
  name: string;
  normalized: string;
  phonetic: string;
  stem: string;
  suffix: string;
  projectId?: string;
  chatId?: string;
  industry: string;
  niche: string;
  status: NamingStatus;
  construction?: string;
  territory?: string;
  source: "generation" | "approved-project" | "history" | "user-rejection";
  verification?: string;
  createdAt: string;
};

type MemoryFile = { schema: 1; records: NamingRecord[] };
const MAX_RECORDS = 800;
const STATUS_RANK: Record<NamingStatus, number> = { rejected: 0, candidate: 1, selected: 2, approved: 3 };

let cache: NamingRecord[] | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

function dataDir(): string {
  return env("NAMING_MEMORY_DIR")
    ? path.resolve(env("NAMING_MEMORY_DIR")!)
    : path.join(process.cwd(), "data", "naming");
}

export function memoryFile(): string {
  return path.join(dataDir(), "name-memory.json");
}

export function normalizeName(value: string): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/** Rough phonetic key: collapses common consonant/vowel groups, never a claim of linguistic authority. */
export function phoneticKey(value: string): string {
  const normalized = normalizeName(value);
  return normalized
    .replace(/ph/g, "f").replace(/gh/g, "g").replace(/ck/g, "k").replace(/qu/g, "kw")
    .replace(/([aeiou])\1+/g, "$1")
    .replace(/z/g, "s").replace(/v/g, "f")
    .slice(0, 14);
}

function stemOf(value: string): string {
  const normalized = normalizeName(value);
  return normalized.length > 4 ? normalized.slice(0, Math.max(4, normalized.length - 2)) : normalized;
}

function suffixOf(value: string): string {
  const normalized = normalizeName(value);
  return normalized.length >= 4 ? normalized.slice(-2) : "";
}

function makeRecord(input: Omit<NamingRecord, "normalized" | "phonetic" | "stem" | "suffix" | "id" | "createdAt"> & {
  id?: string; createdAt?: string;
}): NamingRecord {
  return {
    ...input,
    id: input.id ?? `nm_${randomUUID()}`,
    normalized: normalizeName(input.name),
    phonetic: phoneticKey(input.name),
    stem: stemOf(input.name),
    suffix: suffixOf(input.name),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

/** Names the developer confirmed were used in earlier projects. */
const CONFIRMED_PRIOR_PROJECTS = [
  { name: "Koraq", industry: "Streetwear", niche: "Rebel apparel" },
  { name: "Zovira", industry: "Streetwear", niche: "Asian streetwear" },
  { name: "Shift Metric", industry: "Sports equipment", niche: "Performance gear" },
  { name: "Raw Painter", industry: "Wall paint", niche: "Architectural paint" },
];

async function backfill(): Promise<NamingRecord[]> {
  const records: NamingRecord[] = [];
  for (const project of CONFIRMED_PRIOR_PROJECTS) {
    records.push(makeRecord({
      name: project.name, industry: project.industry, niche: project.niche,
      status: "approved", source: "approved-project",
      verification: "Seeded from developer-confirmed previous project history.",
    }));
  }
  try {
    const chats = await allChats();
    for (const chat of chats) {
      for (const brand of chat.brands ?? []) {
        if (!brand.profile?.name) continue;
        records.push(makeRecord({
          name: brand.profile.name,
          projectId: brand.id,
          chatId: chat.id,
          industry: brand.profile.industry || "unspecified",
          niche: brand.profile.products || brand.profile.description || "unspecified",
          status: "approved",
          source: "approved-project",
        }));
      }
    }
  } catch {
    // Memory still works from its own file if chat storage is unavailable.
  }
  return records;
}

async function load(): Promise<NamingRecord[]> {
  if (cache) return cache;
  let persisted: NamingRecord[] = [];
  try {
    const raw = await readFile(memoryFile(), "utf8");
    const parsed = JSON.parse(raw) as Partial<MemoryFile>;
    if (parsed.schema === 1 && Array.isArray(parsed.records)) {
      persisted = parsed.records.filter((item): item is NamingRecord =>
        Boolean(item && typeof item.name === "string" && typeof item.normalized === "string"));
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") persistent = false;
  }
  cache = merge([...persisted, ...await backfill()]).slice(0, MAX_RECORDS);
  return cache;
}

function merge(records: NamingRecord[]): NamingRecord[] {
  const byKey = new Map<string, NamingRecord>();
  for (const record of records) {
    const key = record.normalized || normalizeName(record.name);
    const existing = byKey.get(key);
    if (!existing || STATUS_RANK[record.status] >= STATUS_RANK[existing.status]) byKey.set(key, record);
  }
  return [...byKey.values()];
}

async function persist(records: NamingRecord[]): Promise<boolean> {
  cache = records;
  const job = writeChain.then(async () => {
    try {
      await mkdir(dataDir(), { recursive: true });
      const file = memoryFile();
      const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify({ schema: 1, records }, null, 2), "utf8");
      await rename(temp, file);
      persistent = true;
    } catch {
      persistent = false;
    }
  });
  writeChain = job.catch(() => undefined);
  await job;
  return persistent;
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        (current[j - 1] ?? 0) + 1,
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 99;
}

export type NameConflict = { record: NamingRecord; reason: string; score: number };

/** Deterministic near-duplicate check. */
export function findNameConflicts(name: string, records: readonly NamingRecord[]): NameConflict[] {
  const normalized = normalizeName(name);
  const phonetic = phoneticKey(name);
  const stem = stemOf(name);
  const suffix = suffixOf(name);
  const conflicts: NameConflict[] = [];
  for (const record of records) {
    if (!normalized || !record.normalized) continue;
    let score = 0;
    let reason = "";
    if (record.normalized === normalized) {
      score = 1; reason = "exact match in naming memory";
    } else if (record.phonetic === phonetic && phonetic.length >= 4) {
      score = 0.92; reason = `phonetic match with ${record.name}`;
    } else if (record.stem === stem && stem.length >= 5) {
      score = 0.8; reason = `shared stem with ${record.name}`;
    } else if (normalized.length >= 5 && record.normalized.length >= 5 &&
      editDistance(normalized, record.normalized) <= 2) {
      score = 0.75; reason = `near-duplicate spelling of ${record.name}`;
    } else if (suffix && suffix === record.suffix && normalized.length <= 8 && record.normalized.length <= 8) {
      score = 0.5; reason = `repeated short-name suffix with ${record.name}`;
    }
    if (score > 0) conflicts.push({ record, reason, score });
  }
  return conflicts.sort((a, b) => b.score - a.score).slice(0, 5);
}

export async function recordNames(
  inputs: Omit<NamingRecord, "normalized" | "phonetic" | "stem" | "suffix" | "id" | "createdAt">[],
): Promise<{ persisted: boolean; count: number }> {
  const current = await load();
  const next = merge([...current, ...inputs.map((input) => makeRecord(input))]).slice(0, MAX_RECORDS);
  return { persisted: await persist(next), count: inputs.length };
}

export async function recordSelection(input: {
  name: string; projectId?: string; chatId?: string; industry: string; niche?: string; verification?: string;
}): Promise<void> {
  await recordNames([{
    name: input.name, industry: input.industry, niche: input.niche ?? "unspecified",
    projectId: input.projectId, chatId: input.chatId, status: "approved",
    source: "approved-project", verification: input.verification,
  }]);
}

export async function recordRejection(input: {
  name: string; projectId?: string; industry: string; reason?: string;
}): Promise<void> {
  await recordNames([{
    name: input.name, industry: input.industry, niche: "unspecified",
    projectId: input.projectId, status: "rejected", source: "user-rejection",
    verification: input.reason,
  }]);
}

export async function knownNames(): Promise<NamingRecord[]> {
  return load();
}

export async function isProtectedName(name: string, projectId?: string): Promise<NameConflict | null> {
  const records = await load();
  const conflict = findNameConflicts(name, records).find((item) =>
    item.record.status !== "rejected" && item.record.projectId !== projectId);
  return conflict ?? null;
}

export async function filterNovelNames(
  names: readonly string[],
  projectId?: string,
): Promise<{ accepted: string[]; rejected: { name: string; reason: string }[] }> {
  const records = await load();
  const accepted: string[] = [];
  const rejected: { name: string; reason: string }[] = [];
  for (const name of names) {
    const conflict = findNameConflicts(name, records).find((item) =>
      item.record.status !== "rejected" && item.record.projectId !== projectId);
    if (conflict) rejected.push({ name, reason: conflict.reason });
    else accepted.push(name);
  }
  return { accepted, rejected };
}

/** Test helper — isolates the naming memory file. */
export function resetNameMemory(): void {
  cache = null;
  writeChain = Promise.resolve();
  persistent = true;
}

export function nameMemoryStatus(): { persistent: boolean; count: number } {
  return { persistent, count: cache?.length ?? 0 };
}
