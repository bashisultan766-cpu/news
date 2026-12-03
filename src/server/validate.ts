/** Small, dependency-free request validation helpers. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function text(value: unknown, fallback = "", max = 4000): string {
  if (typeof value !== "string") return fallback;
  return value.trim().slice(0, max);
}

export function stringList(value: unknown, max = 30): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 120)).slice(0, max);
}

export function intIn(value: unknown, min: number, max: number, fallback: number): number {
  // `searchParams.get()` returns null when absent, and Number(null) is 0 —
  // which would incorrectly clamp absent limits to the minimum.
  if (value === null || value === undefined || value === "") return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}
