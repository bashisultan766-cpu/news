/** Pure name, slug and TLD normalisation for the checker. */

import { CHECK_TLDS, type CheckTld } from "./types";

export const MAX_NAME_LENGTH = 64;

export type NameValidation =
  | { ok: true; name: string; slug: string }
  | { ok: false; error: string };

/** Collapse whitespace without changing the user's chosen casing. */
export function normalizeName(input: string): string {
  return input.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}

/** Compact, DNS-safe label used for domains, packages and handles. */
export function nameToSlug(input: string): string {
  const ascii = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const slug = ascii
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);

  return slug;
}

export function validateName(input: string): NameValidation {
  const name = normalizeName(input);
  if (name.length < 2) {
    return { ok: false, error: "Enter a brand name with at least 2 characters." };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return { ok: false, error: `Keep the name under ${MAX_NAME_LENGTH} characters.` };
  }
  if (!/[\p{L}\p{N}]/u.test(name)) {
    return { ok: false, error: "The name needs at least one letter or number." };
  }
  // Allow letters, marks, numbers, spaces and common brand punctuation. This
  // rejects control characters and path/URL fragments before they reach any
  // outbound request.
  if (!/^[\p{L}\p{M}\p{N} '&.\-]+$/u.test(name)) {
    return {
      ok: false,
      error: "Use letters, numbers, spaces, hyphens, apostrophes, ampersands or periods.",
    };
  }

  const slug = nameToSlug(name);
  if (slug.length < 2) {
    return { ok: false, error: "The name needs at least two letters or numbers for a domain check." };
  }

  return { ok: true, name, slug };
}

/** Keep only the supported TLDs; an empty selection means all of them. */
export function normalizeTlds(input: unknown): CheckTld[] {
  const requested = Array.isArray(input)
    ? input.filter((value): value is string => typeof value === "string")
    : [];

  const allowed = new Set<string>(CHECK_TLDS);
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const value of requested) {
    const tld = value.trim().toLowerCase().replace(/^\.+/, "");
    if (!allowed.has(tld) || seen.has(tld)) continue;
    seen.add(tld);
    cleaned.push(tld);
  }

  return cleaned.length > 0 ? (cleaned as CheckTld[]) : [...CHECK_TLDS];
}

export function domainTargets(slug: string, tlds: CheckTld[]): string[] {
  // Keep 1:1 with `tlds` so orchestrator index pairing stays correct for .pk / .com.pk.
  return tlds.map((tld) => `${slug}.${tld}`);
}

export function registrarUrl(domain: string): string {
  return `https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(domain)}`;
}

/** Human-like queries used by the search mini-agent. */
export function searchQueries(name: string): string[] {
  return [`"${name}"`, `"${name}" brand OR company OR startup OR product`];
}
