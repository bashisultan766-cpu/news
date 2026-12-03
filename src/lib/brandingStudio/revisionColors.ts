/** Maps casual revision language to vivid FLUX colour terms (client-safe). */

export const COLOR_TRANSLATIONS: { pattern: RegExp; term: string }[] = [
  { pattern: /\b(skiny|skin[\s-]?tone|fingerprint colou?r|fingerprint)\b/i, term: "warm peach-beige skin-tone (#E6B89C)" },
  { pattern: /\b(dark brown|chocolate|deep brown|brown)\b/i, term: "solid deep dark chocolate brown (#3B2314)" },
  { pattern: /\b(black|matte black)\b/i, term: "matte deep black (#0A0A0A)" },
  { pattern: /\b(white|ivory)\b/i, term: "clean matte ivory white (#F6F3EC)" },
  { pattern: /\b(lime|electric lime|neon green)\b/i, term: "electric lime accent (#D8FF4F)" },
  { pattern: /\b(gold|metallic gold)\b/i, term: "refined brushed gold accent (#C6A15B)" },
  { pattern: /\b(navy|blue)\b/i, term: "deep navy blue (#101820)" },
  { pattern: /\b(green|emerald)\b/i, term: "rich emerald green (#0B6E4F)" },
  { pattern: /\b(red|crimson)\b/i, term: "bold crimson red (#C1121F)" },
];

/** Colour terms the user explicitly asked for, in prompt-front order. */
export function revisionColorTerms(note: string): string[] {
  const matches: { term: string; index: number }[] = [];
  for (const { pattern, term } of COLOR_TRANSLATIONS) {
    const match = pattern.exec(note);
    if (match && !matches.some((entry) => entry.term === term)) {
      matches.push({ term, index: match.index ?? 0 });
    }
  }
  return matches.sort((a, b) => a.index - b.index).map((entry) => entry.term);
}

const COLOR_WORDS = /\b(?:navy|blue|white|ivory|black|brown|chocolate|green|emerald|lime|gold|red|crimson|skin(?:[\s-]?tone)?|skiny|peach|beige|yellow|orange|purple|grey|gray|silver)\b/gi;
const HEX = /#[0-9a-f]{6}\b/gi;

/** Remove old colour information from a parent prompt before a rewrite. */
export function stripOldColors(parent: string, note: string): string {
  const keep = new Set(revisionColorTerms(note));
  return parent
    .replace(HEX, "")
    .replace(COLOR_WORDS, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\b(?:in|with|on|using)\s+(?:the\s+)?(?:background|colou?r|palette)\b/gi, "")
    .trim()
    .slice(0, 320);
}

/** Remove old colour words/hexes from any text while preserving user-requested ones. */
export function removeOldColorLanguage(text: string, note: string): string {
  const keep = revisionColorTerms(note).join(" ");
  return text
    .replace(HEX, (hex) => (keep.toUpperCase().includes(hex.toUpperCase()) ? hex : ""))
    .replace(COLOR_WORDS, (word) =>
      new RegExp(word, "i").test(keep) ? word : "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Sentinel used by the critic to confirm user colours win. */
export function revisionPrefix(note: string): string {
  return revisionColorTerms(note).join(", ");
}
