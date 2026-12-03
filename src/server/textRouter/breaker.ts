/**
 * Per-provider / per-model circuit breakers.
 *
 * State is label-only (no keys or account ids). A quota-exhausted model opens
 * for a long period; an overloaded provider opens briefly; a rate-limited key
 * cools only that key. All timings use exponential backoff with jitter.
 */

import type { FailureClass } from "./failure";

export type BreakerState = "closed" | "open" | "half-open";

type BreakerRecord = {
  state: BreakerState;
  failures: number;
  openedAt: number;
  openUntil: number;
  consecutiveSuccesses: number;
  lastFailure?: FailureClass;
};

const breakers = new Map<string, BreakerRecord>();
const keyCooldowns = new Map<string, number>();

function jitter(ms: number): number {
  return Math.round(ms * (0.75 + Math.random() * 0.5));
}

function baseDelay(kind: FailureClass): number {
  switch (kind) {
    case "QUOTA_EXHAUSTED": return 10 * 60_000;
    case "AUTHENTICATION": return 60 * 60_000;
    case "BILLING_PERMISSION": return 60 * 60_000;
    case "MODEL_OVERLOADED": return 15_000;
    case "TIMEOUT": return 8_000;
    case "NETWORK_FAILURE": return 5_000;
    case "RATE_LIMITED": return 20_000;
    default: return 5_000;
  }
}

function cap(kind: FailureClass): number {
  return kind === "QUOTA_EXHAUSTED" || kind === "AUTHENTICATION" || kind === "BILLING_PERMISSION"
    ? 6 * 60 * 60_000
    : 5 * 60_000;
}

export function breakerKey(provider: string, model: string): string {
  return `${provider}:${model}`;
}

export function breakerState(key: string): BreakerState {
  const record = breakers.get(key);
  if (!record) return "closed";
  if (record.state === "open" && Date.now() >= record.openUntil) {
    record.state = "half-open";
  }
  return record.state;
}

export function isAvailable(key: string): boolean {
  return breakerState(key) !== "open";
}

export function recordSuccess(key: string): void {
  const record = breakers.get(key);
  if (!record) return;
  record.consecutiveSuccesses += 1;
  if (record.state === "half-open" && record.consecutiveSuccesses >= 1) {
    breakers.set(key, { state: "closed", failures: 0, openedAt: 0, openUntil: 0, consecutiveSuccesses: 0 });
  }
}

/** Open/trip a breaker. Returns the delay in ms so callers can log it. */
export function recordFailure(key: string, kind: FailureClass, retryAfterMs?: number): number {
  const now = Date.now();
  const previous = breakers.get(key);
  const failures = previous?.state === "open" ? (previous.failures + 1) : (previous?.failures ?? 0) + 1;
  const delay = retryAfterMs !== undefined
    ? Math.max(500, retryAfterMs)
    : jitter(Math.min(cap(kind), baseDelay(kind) * Math.pow(2, Math.max(0, failures - 1))));
  breakers.set(key, {
    state: "open",
    failures,
    openedAt: now,
    openUntil: now + delay,
    consecutiveSuccesses: 0,
    lastFailure: kind,
  });
  return delay;
}

export function coolKey(label: string, ms: number): void {
  keyCooldowns.set(label, Math.max(Date.now(), keyCooldowns.get(label) ?? 0) + jitter(ms));
}

export function keyCooling(label: string): boolean {
  const until = keyCooldowns.get(label) ?? 0;
  return until > Date.now();
}

export function breakerSnapshot(): Record<string, { state: BreakerState; failures: number; openUntil: number; lastFailure?: FailureClass }> {
  const output: Record<string, { state: BreakerState; failures: number; openUntil: number; lastFailure?: FailureClass }> = {};
  for (const [key, record] of breakers) {
    output[key] = {
      state: breakerState(key), failures: record.failures, openUntil: record.openUntil,
      ...(record.lastFailure ? { lastFailure: record.lastFailure } : {}),
    };
  }
  return output;
}

/** Test helper — clears all in-memory breaker/cooldown state. */
export function resetBreakers(): void {
  breakers.clear();
  keyCooldowns.clear();
}
