/**
 * Tiny in-memory TTL cache for research results.
 *
 * No timers are created: entries simply expire when read, and the oldest
 * insertion is evicted once the store exceeds the entry cap. That keeps the
 * process free to exit and keeps the cache dependency-free.
 */

type CacheEntry = {
  value: unknown;
  expiresAt: number;
};

const MAX_ENTRIES = 500;
const store = new Map<string, CacheEntry>();

export function cacheGet<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  const normalizedKey = key.trim();
  if (normalizedKey === "") return;

  const ttl = Number.isFinite(ttlMs) ? Math.max(0, ttlMs) : 0;

  // Re-insert so an updated entry moves to the newest position.
  store.delete(normalizedKey);
  store.set(normalizedKey, { value, expiresAt: Date.now() + ttl });

  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
  }
}

export function cacheKey(...parts: unknown[]): string {
  return parts
    .map((part) => {
      if (part === null || part === undefined) return "";
      if (typeof part === "object") {
        try {
          return JSON.stringify(part);
        } catch {
          return String(part);
        }
      }
      return String(part);
    })
    .join("|");
}

/** Used by tests and long-running dev sessions. */
export function cacheClear(): void {
  store.clear();
}
