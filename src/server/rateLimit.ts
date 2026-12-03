/**
 * Small in-process rate limiter for route handlers.
 *
 * This is a courtesy guard, not a security boundary: it prevents accidental
 * hammering of upstream providers from one browser tab. A deployed multi-
 * instance service should replace it with a shared store.
 */

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 500;

export type RateLimitResult = { allowed: boolean; remaining: number; retryAfter: number };

export function rateLimit(key: string, limit = 30, windowMs = 60_000): RateLimitResult {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) {
    for (const [entry, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(entry);
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfter: 0 };
  }

  if (existing.count >= limit) {
    return { allowed: false, remaining: 0, retryAfter: Math.ceil((existing.resetAt - now) / 1000) };
  }

  existing.count += 1;
  return { allowed: true, remaining: limit - existing.count, retryAfter: 0 };
}

export function clientKey(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const address = forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  return address.slice(0, 64);
}
