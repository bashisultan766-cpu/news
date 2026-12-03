/**
 * A small sliding-window throttle used for RDAP.
 *
 * rdap.org asks clients to stay at or below 10 requests per 10 seconds. The
 * throttle combines a sliding window, a minimum gap and a concurrency cap so a
 * single check cannot burst past the limit. It is process-local; a multi-
 * instance deployment should replace it with a shared limiter.
 */

export type ThrottleOptions = {
  limit: number;
  windowMs: number;
  minIntervalMs?: number;
  maxConcurrent?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type Throttle = {
  acquire: () => Promise<void>;
  release: () => void;
  run: <T>(fn: () => Promise<T>) => Promise<T>;
};

function positiveInt(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

import { env } from "@/server/env";

function envInt(name: string, fallback: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return positiveInt(parsed, fallback);
}

export function createThrottle(options: ThrottleOptions): Throttle {
  const limit = positiveInt(options.limit, 10);
  const windowMs = positiveInt(options.windowMs, 10_000);
  const minIntervalMs = Math.max(0, Math.floor(options.minIntervalMs ?? 0));
  const maxConcurrent = positiveInt(options.maxConcurrent ?? 1, 1);
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const starts: number[] = [];
  let inFlight = 0;
  let lastStart = Number.NEGATIVE_INFINITY;

  function prune(time: number): void {
    while (starts.length > 0) {
      const oldest = starts[0];
      if (oldest === undefined || oldest > time - windowMs) break;
      starts.shift();
    }
  }

  async function acquire(): Promise<void> {
    for (;;) {
      const time = now();
      prune(time);

      const windowWait =
        starts.length >= limit ? (starts[0] ?? time) + windowMs - time : 0;
      const slotWait = inFlight >= maxConcurrent ? 10 : 0;
      const gapWait = lastStart + minIntervalMs - time;
      const wait = Math.max(windowWait, slotWait, gapWait);

      if (wait <= 0 && starts.length < limit && inFlight < maxConcurrent) {
        inFlight += 1;
        starts.push(time);
        lastStart = time;
        return;
      }

      await sleep(Math.max(10, wait));
    }
  }

  function release(): void {
    inFlight = Math.max(0, inFlight - 1);
  }

  async function run<T>(fn: () => Promise<T>): Promise<T> {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  }

  return { acquire, release, run };
}

/** Shared RDAP limiter: 10 requests per 10 seconds, at most 3 in flight. */
export const rdapThrottle = createThrottle({
  limit: envInt("NAME_CHECKER_RDAP_LIMIT", 10),
  windowMs: envInt("NAME_CHECKER_RDAP_WINDOW_MS", 10_000),
  minIntervalMs: 200,
  maxConcurrent: 3,
});
