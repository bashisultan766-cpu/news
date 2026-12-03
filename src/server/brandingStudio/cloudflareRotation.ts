/**
 * Persistent Cloudflare account rotation state.
 *
 * Stores only log-safe labels and timestamps — never account ids or tokens.
 * Writes are atomic and serialized; a failed write degrades to in-memory state
 * instead of throwing into a generation request.
 */

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import { listAccounts, type CloudflareAccount } from "./cloudflareAccounts";

const DEFAULT_TTL_MS = 86_400_000;
const MIN_TTL_MS = 60_000;
const MAX_TTL_MS = 604_800_000;

type ExhaustedEntry = { at: string; reason: string };
type CooldownEntry = { until: number };

export type RotationState = {
  schema: 1;
  activeIndex: number;
  exhausted: Record<string, ExhaustedEntry>;
  cooldowns: Record<string, CooldownEntry>;
  lastSuccessAt: string | null;
  totalRequests: number;
};

export type RotationStatus = {
  /** Total configured accounts. */
  total: number;
  /** Accounts neither exhausted nor cooling down. */
  available: number;
  /** Accounts on a short transient cooldown. */
  coolingDown: number;
  /** Accounts marked quota/auth exhausted for the current UTC day. */
  exhausted: number;
  activeIndex: number;
  activeLabel: string | null;
};

/** Public pool status: counts and log-safe labels only. */
export type PoolAccountStatus = RotationStatus;

function emptyState(): RotationState {
  return {
    schema: 1,
    activeIndex: 0,
    exhausted: {},
    cooldowns: {},
    lastSuccessAt: null,
    totalRequests: 0,
  };
}

function stateFile(): string {
  const configured = env("CLOUDFLARE_ROTATION_STATE_FILE");
  return configured
    ? path.resolve(configured)
    : path.join(process.cwd(), "data", "branding", "cloudflare-rotation.json");
}

function ttlMs(): number {
  const parsed = Number(env("CLOUDFLARE_EXHAUSTED_TTL_MS"));
  if (!Number.isFinite(parsed)) return DEFAULT_TTL_MS;
  return Math.max(MIN_TTL_MS, Math.min(MAX_TTL_MS, Math.floor(parsed)));
}

let cache: RotationState | null = null;
let writeChain: Promise<void> = Promise.resolve();
let lock: Promise<unknown> = Promise.resolve();

async function readState(): Promise<RotationState> {
  if (cache) return cache;
  let next = emptyState();
  try {
    const raw = await readFile(stateFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const row = parsed as Partial<RotationState>;
      if (row.schema === 1) {
        next = {
          schema: 1,
          activeIndex: Number.isFinite(row.activeIndex) ? Math.max(0, Math.floor(row.activeIndex!)) : 0,
          exhausted: row.exhausted && typeof row.exhausted === "object" ? row.exhausted : {},
          cooldowns: row.cooldowns && typeof row.cooldowns === "object" ? row.cooldowns : {},
          lastSuccessAt: typeof row.lastSuccessAt === "string" ? row.lastSuccessAt : null,
          totalRequests: Number.isFinite(row.totalRequests) ? Math.max(0, Math.floor(row.totalRequests!)) : 0,
        };
      }
    }
  } catch {
    // Missing or corrupt state simply starts fresh; usage is never fabricated.
  }
  cache = next;
  return next;
}

async function commit(next: RotationState): Promise<void> {
  cache = next;
  const job = writeChain.then(async () => {
    const file = stateFile();
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(temp, JSON.stringify(next, null, 2), "utf8");
      await rename(temp, file);
    } catch {
      await rm(temp, { force: true }).catch(() => undefined);
      // In-memory state keeps the current process working honestly.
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

function isExhausted(state: RotationState, label: string, now: number): boolean {
  const entry = state.exhausted[label];
  if (!entry) return false;
  const at = Date.parse(entry.at);
  if (!Number.isFinite(at)) return false;
  // Cloudflare's free Neuron allocation resets daily at UTC midnight. Never
  // keep skipping an account simply because yesterday's quota was exhausted.
  const exhaustedDay = new Date(at);
  const today = new Date(now);
  const sameDay =
    exhaustedDay.getUTCFullYear() === today.getUTCFullYear() &&
    exhaustedDay.getUTCMonth() === today.getUTCMonth() &&
    exhaustedDay.getUTCDate() === today.getUTCDate();
  return sameDay && now - at < ttlMs();
}

function isCoolingDown(state: RotationState, label: string, now: number): boolean {
  const entry = state.cooldowns[label];
  return Boolean(entry && entry.until > now);
}

/**
 * Pick the next usable account with strict sequential rotation.
 *
 * Accounts are always scanned in order from slot 1; an account is skipped only
 * while it is exhausted or cooling down. Account #1 is used until it is
 * exhausted, then Account #2, and so on up to #15. The cursor persists the
 * last active account for status reporting; selection always restarts at #1.
 */
export function selectAccount(): Promise<{ account: CloudflareAccount; index: number } | null> {
  return withLock(async () => {
    const accounts = listAccounts();
    if (accounts.length === 0) return null;

    const state = await readState();
    const now = Date.now();
    for (let index = 0; index < accounts.length; index += 1) {
      const account = accounts[index];
      if (!account) continue;
      if (isExhausted(state, account.label, now) || isCoolingDown(state, account.label, now)) continue;

      state.activeIndex = index;
      state.totalRequests += 1;
      await commit(state);
      return { account, index };
    }
    return null;
  });
}

/**
 * Read-only peek at the next healthy account after marking state. No cursor
 * advance, no persistence — used only for `cloudflare.key.failover` logging.
 */
export async function peekNextAccount(): Promise<{ account: CloudflareAccount; index: number } | null> {
  const accounts = listAccounts();
  if (accounts.length === 0) return null;
  const state = await readState();
  const now = Date.now();
  for (let index = 0; index < accounts.length; index += 1) {
    const account = accounts[index];
    if (!account) continue;
    if (isExhausted(state, account.label, now) || isCoolingDown(state, account.label, now)) continue;
    return { account, index };
  }
  return null;
}

export function markExhausted(label: string, reason: string): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.exhausted[label] = { at: new Date().toISOString(), reason };
    delete state.cooldowns[label];
    await commit(state);
  });
}

export function markCooldown(label: string, ms: number): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    state.cooldowns[label] = { until: Date.now() + Math.max(0, Math.floor(ms)) };
    await commit(state);
  });
}

export function markSuccess(label: string): Promise<void> {
  return withLock(async () => {
    const state = await readState();
    delete state.cooldowns[label];
    state.lastSuccessAt = new Date().toISOString();
    await commit(state);
  });
}

/** Counts and safe labels only — no ids, tokens or paths are exposed. */
export async function rotationStatus(): Promise<RotationStatus> {
  const accounts = listAccounts();
  const state = await readState();
  const now = Date.now();
  const exhausted = accounts.filter((account) => isExhausted(state, account.label, now)).length;
  const coolingDown = accounts.filter(
    (account) => !isExhausted(state, account.label, now) && isCoolingDown(state, account.label, now),
  ).length;
  const activeIndex = accounts.length === 0 ? 0 : Math.min(state.activeIndex, accounts.length - 1);
  return {
    total: accounts.length,
    available: Math.max(0, accounts.length - exhausted - coolingDown),
    coolingDown,
    exhausted,
    activeIndex,
    activeLabel: accounts[activeIndex]?.label ?? null,
  };
}

/** Test helper: forget cached state and remove the state file. */
export async function resetRotationState(): Promise<void> {
  cache = null;
  writeChain = Promise.resolve();
  lock = Promise.resolve();
  await rm(stateFile(), { force: true }).catch(() => undefined);
}
