/**
 * Environment access for the Branding Studio and the Name Checker.
 *
 * Mirrors `src/server/providers/config.ts` exactly, but keeps the branding
 * backend independent of the provider layer: no file we own imports from
 * `providers/config`, and no credential is ever cached, logged or returned to
 * a route. Values are read at call time so tests can toggle them.
 */

/** Trimmed env lookup: whitespace-only values count as missing. */
export function env(name: string): string | undefined {
  const raw = process.env[name];
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return value === "" ? undefined : value;
}

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
const FALSE_VALUES = new Set(["0", "false", "no", "off"]);

export function envFlag(name: string, fallback = false): boolean {
  const raw = env(name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (TRUE_VALUES.has(raw)) return true;
  if (FALSE_VALUES.has(raw)) return false;
  return fallback;
}
