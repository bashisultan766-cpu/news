/**
 * Persistent rotation for up to 15 Gemini API keys.
 *
 * Keys are discovered on every call from GEMINI_API_KEY (or GEMINI_API_KEY_1)
 * plus GEMINI_API_KEY_2 … _15. Duplicates and blanks are ignored. Only safe
 * labels, timestamps and counts are written to disk — never a raw key.
 *
 * A 429/503 puts the key on a 60s cooldown and immediately advances to the
 * next healthy key with no artificial sleep. Daily quota exhaustion is
 * remembered until restart.
 */

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { env } from "@/server/env";

export const MAX_GEMINI_KEYS = 15;
export const COOLDOWN_MS = 60_000;

export type GeminiKey = { index: number; label: string; key: string };

type RotationState = {
  schema: 1;
  activeIndex: number;
  cooldowns: Record<string, number>;
  dailyExhausted: Record<string, boolean>;
  /** UTC day (YYYY-MM-DD) each daily exhaustion was recorded on. */
  dailyExhaustedDay: Record<string, string>;
  lastSuccessAt: string | null;
  totalRequests: number;
};

export type GeminiRotationStatus = {
  /** Total configured keys (up to 15). */
  total: number;
  /** Keys neither exhausted nor cooling down. */
  available: number;
  /** Keys on a short transient cooldown. */
  coolingDown: number;
  /** Keys marked daily-exhausted for the current UTC day. */
  exhausted: number;
  activeLabel: string | null;
};

function emptyState(): RotationState {
  return {
    schema: 1,
    activeIndex: 0,
    cooldowns: {},
    dailyExhausted: {},
    dailyExhaustedDay: {},
    lastSuccessAt: null,
    totalRequests: 0,
  };
}

/** UTC day key so a new calendar day always clears daily exhaustion. */
function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function stateFile(): string {
  const configured = env("GEMINI_ROTATION_STATE_FILE");
  return configured
    ? path.resolve(configured)
    : path.join(process.cwd(), "data", "branding", "gemini-rotation.json");
}

let cache: RotationState | null = null;
let writeChain: Promise<void> = Promise.resolve();
let lock: Promise<unknown> = Promise.resolve();

function keyName(index: number): string {
  return index === 1
    ? "GEMINI_API_KEY"
    : `GEMINI_API_KEY_${index}`;
}

/** Ordered, de-duplicated keys. No key ever leaves this server layer except via invoke(). */
export function listGeminiKeys(): GeminiKey[] {
  const keys: GeminiKey[] = [];
  const seen = new Set<string>();
  for (let index = 1; index <= MAX_GEMINI_KEYS; index += 1) {
    const names = index === 1 ? [keyName(1), "GEMINI_API_KEY_1"] : [keyName(index)];
    let value: string | undefined;
    for (const name of names) {
      value = env(name);
      if (value) break;
    }
    if (!value || seen.has(value)) continue;
    seen.add(value);
    keys.push({ index, label: `gemini-key-${index}`, key: value });
  }
  return keys;
}

async function readState(): Promise<RotationState> {
  if (cache) return cache;
  let loaded = emptyState();
  try {
    const raw = await readFile(stateFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && (parsed as RotationState).schema === 1) {
      const row = parsed as RotationState;
      loaded = {
        schema: 1,
        activeIndex: Number.isFinite(row.activeIndex) ? Math.max(0, Math.floor(row.activeIndex)) : 0,
        cooldowns: row.cooldowns && typeof row.cooldowns === "object" ? row.cooldowns : {},
        dailyExhausted: row.dailyExhausted && typeof row.dailyExhausted === "object" ? row.dailyExhausted : {},
        dailyExhaustedDay:
          row.dailyExhaustedDay && typeof row.dailyExhaustedDay === "object" ? row.dailyExhaustedDay : {},
        lastSuccessAt: typeof row.lastSuccessAt === "string" ? row.lastSuccessAt : null,
        totalRequests: Number.isFinite(row.totalRequests) ? Math.max(0, Math.floor(row.totalRequests)) : 0,
      };
    }
  } catch {
    // Missing or corrupt state simply starts fresh.
  }

  // Expire stale cooldowns and any daily exhaustion left by an earlier UTC day.
  // The cleaned state is committed immediately so stale exhaustion can never
  // survive a restart and deadlock text/chat calls.
  const now = Date.now();
  const day = utcDay(now);
  const cooldowns = Object.fromEntries(
    Object.entries(loaded.cooldowns).filter(([, until]) => Number(until) > now),
  );
  const dailyExhausted = Object.fromEntries(
    Object.entries(loaded.dailyExhausted).filter(
      ([label, value]) => value === true && (loaded.dailyExhaustedDay[label] ?? day) === day,
    ),
  );
  const dailyExhaustedDay = Object.fromEntries(
    Object.entries(loaded.dailyExhaustedDay).filter(([label]) => label in dailyExhausted),
  );
  const cleaned: RotationState = { ...loaded, cooldowns, dailyExhausted, dailyExhaustedDay };
  cache = cleaned;
  if (JSON.stringify(cleaned) !== JSON.stringify(loaded)) await commit(cleaned);
  return cache;
}

async function commit(next: RotationState): Promise<void> {
  cache = next;
  const job = writeChain.then(async () => {
    const file = stateFile();
    const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(temp, JSON.stringify(next, null, 2), "utf8");
      await rename(temp, file);
    } catch {
      await rm(temp, { force: true }).catch(() => undefined);
      // The in-memory state still keeps this process honest.
    }
  });
  writeChain = job.catch(() => undefined);
  await job;
}

function withLock<T>(operation: () => Promise<T>): Promise<T> {
  const run = lock.then(operation, operation);
  lock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function isHealthy(state: RotationState, label: string, now: number): boolean {
  if (state.dailyExhausted[label] === true) return false;
  const until = Number(state.cooldowns[label]);
  return !Number.isFinite(until) || until <= now;
}

/**
 * Pick the next healthy key and advance the cursor. `force` is for text calls:
 * if every key is cooling down, the oldest one is reused rather than losing the
 * conversation. Image calls pass `force: false` so Cloudflare can take over.
 */
export async function selectGeminiKey(force = true): Promise<GeminiKey | null> {
  return withLock(async () => {
    const keys = listGeminiKeys();
    if (keys.length === 0) return null;
    const state = await readState();
    const now = Date.now();
    const start = state.activeIndex % keys.length;

    for (let offset = 0; offset < keys.length; offset += 1) {
      const index = (start + offset) % keys.length;
      const key = keys[index]!;
      if (!isHealthy(state, key.label, now)) continue;
      await commit({ ...state, activeIndex: (index + 1) % keys.length });
      return key;
    }

    if (!force) return null;
    // Cooldowns are advisory for text/vision: reuse the earliest-expiring key.
    // Daily exhaustion is advisory too — text must always make a live recovery
    // attempt instead of deadlocking the whole studio on stale local state.
    let best = keys[0]!;
    let bestIndex = 0;
    let bestUntil = Number(state.cooldowns[best.label]) || 0;
    for (let index = 1; index < keys.length; index += 1) {
      const key = keys[index]!;
      const until = Number(state.cooldowns[key.label]) || 0;
      if (until < bestUntil) {
        best = key;
        bestIndex = index;
        bestUntil = until;
      }
    }
    await commit({ ...state, activeIndex: (bestIndex + 1) % keys.length });
    return best;
  });
}

export async function markGeminiRateLimit(label: string, daily = false): Promise<void> {
  await withLock(async () => {
    const keys = listGeminiKeys();
    const state = await readState();
    const position = keys.findIndex((key) => key.label === label);
    const cooldowns = { ...state.cooldowns };
    const dailyExhausted = { ...state.dailyExhausted };
    const dailyExhaustedDay = { ...state.dailyExhaustedDay };
    if (daily) {
      dailyExhausted[label] = true;
      dailyExhaustedDay[label] = utcDay();
    } else cooldowns[label] = Date.now() + COOLDOWN_MS;
    const activeIndex = position >= 0
      ? (position + 1) % Math.max(1, keys.length)
      : state.activeIndex;
    await commit({ ...state, activeIndex, cooldowns, dailyExhausted, dailyExhaustedDay });
  });
}

export async function markGeminiAuthFailure(label: string): Promise<void> {
  await withLock(async () => {
    const keys = listGeminiKeys();
    const state = await readState();
    const position = keys.findIndex((key) => key.label === label);
    await commit({
      ...state,
      activeIndex: position >= 0 ? (position + 1) % Math.max(1, keys.length) : state.activeIndex,
      dailyExhausted: { ...state.dailyExhausted, [label]: true },
      dailyExhaustedDay: { ...state.dailyExhaustedDay, [label]: utcDay() },
    });
  });
}

export async function markGeminiSuccess(label: string): Promise<void> {
  await withLock(async () => {
    const state = await readState();
    const cooldowns = { ...state.cooldowns };
    const dailyExhausted = { ...state.dailyExhausted };
    const dailyExhaustedDay = { ...state.dailyExhaustedDay };
    delete cooldowns[label];
    delete dailyExhausted[label];
    delete dailyExhaustedDay[label];
    await commit({
      ...state,
      cooldowns,
      dailyExhausted,
      dailyExhaustedDay,
      lastSuccessAt: new Date().toISOString(),
      totalRequests: state.totalRequests + 1,
    });
  });
}

export async function geminiRotationStatus(): Promise<GeminiRotationStatus> {
  const keys = listGeminiKeys();
  if (keys.length === 0) {
    return { total: 0, available: 0, coolingDown: 0, exhausted: 0, activeLabel: null };
  }
  const state = await readState();
  const now = Date.now();
  const available = keys.filter((key) => isHealthy(state, key.label, now)).length;
  const exhausted = keys.filter((key) => state.dailyExhausted[key.label] === true).length;
  const coolingDown = keys.filter((key) => {
    const until = Number(state.cooldowns[key.label]);
    return Number.isFinite(until) && until > now && state.dailyExhausted[key.label] !== true;
  }).length;
  return {
    total: keys.length,
    available,
    coolingDown,
    exhausted,
    activeLabel: keys[state.activeIndex % keys.length]?.label ?? null,
  };
}

/** Test helper: forget cached state and remove the state file. */
export async function resetGeminiRotationState(): Promise<void> {
  cache = null;
  writeChain = Promise.resolve();
  lock = Promise.resolve();
  await rm(stateFile(), { force: true }).catch(() => undefined);
}
