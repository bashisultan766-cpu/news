/**
 * Continual Harness — durable, versioned, rollback-safe refinement state.
 *
 * Reimplements the useful primitives of Prime Agent's `/refine` system in the
 * web backend: five entry kinds (prompt / memory / skill / subagent / factory),
 * monotonic versions, per-edit before/after snapshots, an append-only history
 * journal, and a ranked, capped L1 digest so only relevant state reaches a
 * sub-agent (never a full dump). Rollback refuses to edit an entry that changed
 * since the refinement was planned (optimistic concurrency).
 *
 * All data lives under BRANDING_DATA_DIR (default data/branding) and is written
 * atomically. No credentials, provider tokens or client paths are stored.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";

const SCHEMA = 1;
const MAX_EVENTS = 120;
const MAX_SNAPSHOTS = 8;
const DIGEST_ENTRY_LIMIT = 3;
const DIGEST_TOTAL_LIMIT = 10;
const DIGEST_CONTENT_LIMIT = 140;

export type HarnessKind = "prompt" | "memory" | "skill" | "subagent" | "factory";

export type HarnessEntry = {
  id: string;
  kind: HarnessKind;
  title: string;
  content: string;
  scope: string;
  version: number;
  source: "agent" | "refine" | "client";
  createdAt: string;
  updatedAt: string;
};

export type AppliedEdit = {
  action: "create" | "update" | "delete";
  before: HarnessEntry | null;
  after: HarnessEntry | null;
};

export type RefinementEvent = {
  id: string;
  reason: string;
  kind: HarnessKind;
  title: string;
  createdAt: string;
  applied: AppliedEdit;
  /** Fingerprint of the entry version this refinement was planned against. */
  baseline: string;
  rollbackOf?: string;
};

export type HarnessSnapshot = {
  id: string;
  reason: string;
  createdAt: string;
  state: SerialisedState;
};

type SerialisedState = {
  schema: number;
  entries: HarnessEntry[];
  events: RefinementEvent[];
  snapshots: HarnessSnapshot[];
  updatedAt: string;
};

type LiveState = {
  entries: Map<string, HarnessEntry>;
  events: RefinementEvent[];
  snapshots: HarnessSnapshot[];
};

let cache: LiveState | null = null;
let writeChain: Promise<void> = Promise.resolve();

function dataDir(): string {
  const configured = env("BRANDING_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "branding");
}

export function continualStateFile(): string {
  return path.join(dataDir(), "harness", "continual-state.json");
}

function historyFile(): string {
  return path.join(dataDir(), "harness", "continual-history.jsonl");
}

const now = () => new Date().toISOString();
const short = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
const fingerprint = (entry: HarnessEntry | null | undefined): string =>
  entry ? `${entry.id}:${entry.version}` : "absent";

function empty(): LiveState {
  return { entries: new Map(), events: [], snapshots: [] };
}

function fromSerialised(raw: SerialisedState): LiveState {
  return {
    entries: new Map((Array.isArray(raw.entries) ? raw.entries : []).map((entry) => [entry.id, entry])),
    events: Array.isArray(raw.events) ? raw.events.slice(-MAX_EVENTS) : [],
    snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.slice(-MAX_SNAPSHOTS) : [],
  };
}

function serialise(state: LiveState): SerialisedState {
  return {
    schema: SCHEMA,
    entries: [...state.entries.values()],
    events: state.events.slice(-MAX_EVENTS),
    snapshots: state.snapshots.slice(-MAX_SNAPSHOTS),
    updatedAt: now(),
  };
}

async function load(): Promise<LiveState> {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(await readFile(continualStateFile(), "utf8"));
    if (parsed && typeof parsed === "object" && (parsed as SerialisedState).schema === SCHEMA) {
      cache = fromSerialised(parsed as SerialisedState);
      return cache;
    }
  } catch {
    // A missing or corrupt state starts fresh; nothing is fabricated.
  }
  cache = empty();
  return cache;
}

async function commit(state: LiveState, historyLine?: string): Promise<void> {
  const job = writeChain.then(async () => {
    const target = continualStateFile();
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(serialise(state), null, 2), "utf8");
      await rename(temp, target);
      if (historyLine) {
        await appendFile(historyFile(), `${historyLine}\n`, "utf8").catch(() => undefined);
      }
      cache = state;
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  });
  writeChain = job.catch(() => undefined);
  await job;
}

function entryId(kind: HarnessKind, title: string, scope: string): string {
  const slug = short(title, 80).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "entry";
  return `${scope}:${kind}:${slug}`;
}

export type RefinementInput = {
  kind: HarnessKind;
  title: string;
  content: string;
  reason: string;
  scope?: string;
  source?: HarnessEntry["source"];
};

/** Apply a versioned refinement with a per-entry before/after snapshot. */
export async function recordRefinement(input: RefinementInput): Promise<RefinementEvent> {
  const state = await load();
  const scope = short(input.scope ?? "global", 80);
  const id = entryId(input.kind, input.title, scope);
  const before = state.entries.get(id);
  const baseline = fingerprint(before);
  const stamp = now();
  const after: HarnessEntry = {
    id,
    kind: input.kind,
    title: short(input.title, 200),
    content: short(input.content, 8000),
    scope,
    version: before ? before.version + 1 : 1,
    source: input.source ?? "refine",
    createdAt: before?.createdAt ?? stamp,
    updatedAt: stamp,
  };
  state.entries.set(id, after);
  const event: RefinementEvent = {
    id: `ref_${randomUUID()}`,
    reason: short(input.reason, 400),
    kind: input.kind,
    title: after.title,
    createdAt: stamp,
    baseline,
    applied: {
      action: before ? "update" : "create",
      before: before ?? null,
      after,
    },
  };
  state.events.push(event);
  state.events = state.events.slice(-MAX_EVENTS);
  const history = JSON.stringify({ type: "refinement", id: event.id, reason: event.reason, applied: event.applied });
  await commit(state, history);
  return event;
}

/** Record a failure lesson in the durable harness (critic rejection pattern). */
export async function recordLesson(input: {
  technique: string;
  issue: string;
  fix: string;
  scope?: string;
}): Promise<RefinementEvent> {
  return recordRefinement({
    kind: "memory",
    title: `Rejected ${input.technique}: ${short(input.issue, 90)}`,
    content: `Issue: ${input.issue}\nFix: ${input.fix}`,
    reason: "Adversarial critic rejection",
    scope: input.scope ?? input.technique,
    source: "agent",
  });
}

/** Persist the complete L2 state for one brand session. */
export async function recordBrandL2(brand: {
  id: string;
  profile: { name: string; industry: string; products?: string; market?: string };
  dossier: unknown;
  marketResearch?: unknown;
  dna: unknown;
  logos: unknown[];
  collateral: unknown[];
}): Promise<void> {
  const content = JSON.stringify({
    brandName: brand.profile.name,
    industry: brand.profile.industry,
    products: brand.profile.products,
    market: brand.profile.market,
    research: brand.dossier,
    marketResearch: brand.marketResearch,
    dna: brand.dna,
    promptHistory: (brand.logos as { prompt?: string; versions?: unknown[] }[]).map((logo) => ({
      prompt: logo.prompt,
      versions: (logo.versions ?? []).length,
    })),
    collateralHistory: (brand.collateral as { prompt?: string; versions?: unknown[] }[]).map((item) => ({
      prompt: item.prompt,
      versions: (item.versions ?? []).length,
    })),
    lineage: (brand.logos as { versions?: unknown[] }[]).reduce((total, logo) => total + (logo.versions?.length ?? 0), 0),
  });
  await recordRefinement({
    kind: "memory",
    title: `Brand L2 state: ${brand.profile.name}`,
    content,
    reason: "Durable brand state checkpoint",
    scope: `brand:${brand.id}`,
    source: "agent",
  });
}

/** Take a full snapshot so a bad refinement can be rolled back wholesale. */
export async function snapshot(reason: string): Promise<string> {
  const state = await load();
  const id = `snap_${randomUUID()}`;
  // Shallow inner state: snapshots never nest inside one another.
  const captured = serialise({ ...state, snapshots: [] });
  state.snapshots.push({ id, reason: short(reason, 200), createdAt: now(), state: captured });
  state.snapshots = state.snapshots.slice(-MAX_SNAPSHOTS);
  await commit(state);
  return id;
}

/** Restore a previous snapshot atomically. */
export async function restoreSnapshot(id: string): Promise<boolean> {
  const state = await load();
  const snap = state.snapshots.find((item) => item.id === id);
  if (!snap) return false;
  const restored = fromSerialised(snap.state);
  restored.snapshots = state.snapshots;
  await commit(restored, JSON.stringify({ type: "rollback", snapshot: id }));
  return true;
}

/** Reverse one refinement. Refuses if the entry changed since it was applied. */
export async function rollbackRefinement(eventId: string): Promise<boolean> {
  const state = await load();
  const index = state.events.findIndex((event) => event.id === eventId);
  if (index < 0) return false;
  const event = state.events[index]!;
  const current = state.entries.get(event.applied.after?.id ?? "");
  if (fingerprint(current) !== fingerprint(event.applied.after)) {
    // The entry changed after this refinement — refuse to clobber newer work.
    return false;
  }
  if (event.applied.before) state.entries.set(event.applied.before.id, event.applied.before);
  else if (event.applied.after) state.entries.delete(event.applied.after.id);
  state.events.push({
    id: `ref_${randomUUID()}`,
    reason: `Rollback ${event.id}`,
    kind: event.kind,
    title: event.title,
    createdAt: now(),
    applied: {
      action: event.applied.before ? "update" : "delete",
      before: event.applied.after,
      after: event.applied.before,
    },
    baseline: fingerprint(event.applied.after ?? undefined),
    rollbackOf: event.id,
  });
  state.events = state.events.slice(-MAX_EVENTS);
  await commit(state, JSON.stringify({ type: "rollback", refinement: event.id }));
  return true;
}

/** Ranked, capped L2 digest for injection into an L1 agent context. */
export async function focusedDigest(input: {
  query: string;
  limit?: number;
  contentLimit?: number;
}): Promise<string> {
  const state = await load();
  const terms = new Set(
    input.query.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((term) => term.length > 2),
  );
  const scored = [...state.entries.values()].map((entry) => {
    const haystack = `${entry.title} ${entry.content} ${entry.scope}`.toLowerCase();
    let score = 0;
    for (const term of terms) if (haystack.includes(term)) score += 1;
    return { entry, score };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score);

  const perKind = new Map<HarnessKind, number>();
  const lines: string[] = [];
  const limit = Math.max(1, Math.min(DIGEST_TOTAL_LIMIT, input.limit ?? DIGEST_TOTAL_LIMIT));
  const contentLimit = Math.max(40, Math.min(600, input.contentLimit ?? DIGEST_CONTENT_LIMIT));
  for (const { entry } of scored) {
    if (lines.length >= limit) break;
    const used = perKind.get(entry.kind) ?? 0;
    if (used >= DIGEST_ENTRY_LIMIT) continue;
    perKind.set(entry.kind, used + 1);
    lines.push(`- [${entry.kind}] ${short(entry.title, 120)}: ${short(entry.content, contentLimit)}`);
  }
  return lines.length ? `HARNESS DIGEST (relevant durable state):\n${lines.join("\n")}` : "";
}

export async function continualStatus() {
  const state = await load();
  const byKind: Record<string, number> = {};
  for (const entry of state.entries.values()) byKind[entry.kind] = (byKind[entry.kind] ?? 0) + 1;
  return {
    entries: state.entries.size,
    byKind,
    refinements: state.events.length,
    snapshots: state.snapshots.length,
    stateFile: continualStateFile(),
  };
}

/** Test helper: drop cache and delete persisted state/history. */
export async function resetContinualHarness(): Promise<void> {
  cache = null;
  writeChain = Promise.resolve();
  await rm(continualStateFile(), { force: true }).catch(() => undefined);
  await rm(historyFile(), { force: true }).catch(() => undefined);
}
