/**
 * Small bounded-concurrency map for fan-out generation jobs.
 *
 * Results are returned in input order even when work finishes out of order.
 * Each item is isolated by the caller: one rejection never cancels the others.
 */

export type MapBoundedOptions = {
  /** Maximum number of jobs running at once. Must be at least 1. */
  concurrency: number;
};

export async function mapBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R> | R,
): Promise<R[]> {
  const limit = Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 1;
  const results = new Array<R | undefined>(items.length);
  let cursor = 0;

  async function runner(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) continue;
      results[index] = await worker(item, index);
    }
  }

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    () => runner(),
  );
  await Promise.all(runners);
  return results as R[];
}

/** Rejection-isolated variant: failures become typed error rows. */
export type SettledResult<T> =
  | { index: number; status: "fulfilled"; value: T }
  | { index: number; status: "rejected"; reason: unknown };

export async function mapBoundedSettled<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R> | R,
): Promise<SettledResult<R>[]> {
  const limit = Number.isFinite(concurrency) ? Math.max(1, Math.floor(concurrency)) : 1;
  const results = new Array<SettledResult<R> | undefined>(items.length);
  let cursor = 0;

  async function runner(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) continue;
      try {
        results[index] = {
          index,
          status: "fulfilled",
          value: await worker(item, index),
        };
      } catch (reason) {
        results[index] = { index, status: "rejected", reason };
      }
    }
  }

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    () => runner(),
  );
  await Promise.all(runners);
  return results as SettledResult<R>[];
}
