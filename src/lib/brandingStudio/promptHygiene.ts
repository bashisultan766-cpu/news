/** Shared prompt hygiene for icon-only, solid-fill FLUX logo prompts. Client-safe. */

import type { LogoConceptId } from "./types";

export const BANNED_WIREFRAME_TERMS = [
  "8-point grid",
  "grid structure",
  "construction lines",
  "90-degree intersections",
  "razor-sharp vectors",
  "architectural intersections",
  "thumbprint motif",
  "wireframe",
  "blueprint",
];

const NO_TEXT_PATTERNS = [
  /\bremove\s+(?:the\s+)?[\w'-]+\s+text\b/i,
  /\bremove\s+(?:all\s+)?text\b/i,
  /\bno\s+text\b/i,
  /\bwithout\s+(?:any\s+)?text\b/i,
  /\btext[\s-]?free\b/i,
  /\bonly\s+(?:the\s+)?(?:alphabets?|letters?|initials?)\b/i,
  /\b(?:just|only)\s+(?:the\s+)?initials?\b/i,
  /\bicon[\s-]?only\b/i,
  /\bsymbol[\s-]?only\b/i,
  /\bmonogram\s+only\b/i,
  /\bdrop\s+the\s+wordmark\b/i,
];

const ICON_ONLY_CONCEPTS: LogoConceptId[] = ["icon", "monogram", "abstract"];

/** True when the final prompt must never contain the full brand name. */
export function wantsIconOnly(
  revisionNote: string | undefined,
  concept?: LogoConceptId,
): boolean {
  if (revisionNote && NO_TEXT_PATTERNS.some((pattern) => pattern.test(revisionNote))) return true;
  return concept !== undefined && ICON_ONLY_CONCEPTS.includes(concept);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Removes every case-insensitive occurrence of the full brand name string. */
export function stripBrandNameText(prompt: string, brandName: string): string {
  if (!brandName.trim()) return prompt;
  return prompt
    .replace(new RegExp(escapeRegExp(brandName.trim()), "gi"), "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Removes wireframe-inducing jargon that makes FLUX draw thin stick shapes. */
export function stripWireframeJargon(prompt: string): string {
  let cleaned = prompt;
  for (const term of BANNED_WIREFRAME_TERMS) {
    cleaned = cleaned.replace(new RegExp(escapeRegExp(term), "gi"), "");
  }
  return cleaned.replace(/\s{2,}/g, " ").trim();
}

/** Enforces the 45-75 word upper bound for FLUX logo prompts. */
export function capWords(prompt: string, max = 75): string {
  const words = prompt.split(/\s+/).filter(Boolean);
  return words.length > max ? words.slice(0, max).join(" ") : prompt;
}
