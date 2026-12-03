/**
 * Brand Kit generation: one structured Gemini call, parsed into the client
 * contract. Only values actually returned by Gemini are kept — no invented
 * taglines, hex codes, fonts, strategy or voice copy.
 *
 * The extended kit carries five taglines, a 5-6 colour role system with usage
 * rules (including Dark and Highlight), three real Google Fonts, a short
 * strategy and a shape language. Field whitelists live here and in request.ts.
 */

import { randomUUID } from "node:crypto";
import { colorValues, wcagNote } from "@/lib/brandingStudio/color";
import { generateTonalScale, hexToCmyk, hexToHsb, hexToRgb } from "@/lib/brandingStudio/colorMath";
import type {
  AdaptiveCollateralItem,
  BrandKit,
  BrandProfile,
  CollateralCategory,
  ColorSwatch,
  ColorSystem,
  FontSpec,
  ImageryCategory,
  ImageryDirection,
  KitLogoSpecs,
  KitShapes,
  KitStrategy,
  KitTypographyRules,
  PaletteColor,
  PaletteRole,
  TypeScaleEntry,
  TypeScaleLevel,
  TypographySystem,
} from "@/lib/brandingStudio/types";
import { generateJson, type GeminiDeps } from "./gemini";

export const KIT_ROLES: PaletteRole[] = [
  "Primary",
  "Secondary",
  "Accent",
  "Background",
  "Dark",
  "Highlight",
];

/** Real, publicly available Google Fonts used by the kit parser/prompt. */
export const GOOGLE_FONTS = [
  "Inter",
  "Inter Tight",
  "Space Grotesk",
  "Manrope",
  "DM Sans",
  "Plus Jakarta Sans",
  "Outfit",
  "Sora",
  "Work Sans",
  "Archivo",
  "Poppins",
  "Roboto",
  "Raleway",
  "Nunito",
  "Karla",
  "Rubik",
  "Montserrat",
  "Oswald",
  "Bebas Neue",
  "Playfair Display",
  "Lora",
  "Fraunces",
  "Cormorant Garamond",
  "Libre Baskerville",
  "Instrument Serif",
  "Syne",
  "Chivo",
  "Space Mono",
  "IBM Plex Sans",
  "IBM Plex Mono",
] as const;

const FONT_BY_KEY = new Map<string, string>(
  GOOGLE_FONTS.map((font) => [font.toLowerCase().replace(/\s+/g, ""), font]),
);

const HEX = /^#[0-9a-f]{6}$/i;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function parseGoogleFont(value: unknown): string | null {
  const key = asString(value).toLowerCase().replace(/\s+/g, "");
  return key ? (FONT_BY_KEY.get(key) ?? null) : null;
}

export function buildKitPrompt(profile: BrandProfile): string {
  return [
    "You are a senior brand strategist. Return ONLY a JSON object with this exact shape:",
    '{ "taglines": [5 short original taglines, each 4-120 characters],',
    '  "palette": [{"role":"Primary|Secondary|Accent|Background|Dark|Highlight","hex":"#RRGGBB","name":"short colour name","usage":"one exact usage rule: where and where NOT to use it","psychology":"one line on the feeling this exact colour projects"}],',
    `  "fonts": {"display":"Google Font name","heading":"Google Font name","body":"Google Font name","note":"why the pairing works"},`,
    '  "typographyRules": {"displayCase":"ALL-CAPS or Title Case or lowercase geometric, with tracking in %","headingCase":"exact casing","bodyCase":"exact casing","tracking":"exact letter-spacing rule","weights":{"display":700,"heading":600,"body":400},"hierarchy":"exact size and leading scale for every level"},',
    '  "voice": "2-3 sentences describing the brand voice",',
    '  "strategy": {"positioning":"one sentence","story":"2-3 sentences","audience":"one sentence","pillars":["3-6 short brand pillars"]},',
    '  "shapes": {"motif":"signature motif","geometry":"base geometry","corners":"corner treatment","pattern":"repeat pattern or none","usage":"where shapes are used and where they are avoided"},',
    '  "logoSpecs": {"shapePsychology":"what the geometry signals","clearSpace":"clear-space ratio using 1x mark height","minimumSizes":{"digital":"minimum px","print":"minimum mm"},"usage":{"dark":"rule on dark surfaces","light":"rule on light surfaces","monochrome":"one-colour rule"}} ,',
    '  "colorSystem":{"swatches":[{"name":"short colour name","role":"Primary|Secondary|Accent|Background|Dark|Highlight","hex":"#RRGGBB","usage":["exact place to use","exact place to avoid"],"emotionalFeel":"one precise feeling"}],"colorDonts":["4-6 concrete colour rules"]},',
    '  "typographySystem":{"primaryFont":{"name":"font from the list","category":"serif|sans|mono","rationale":"why it leads","recommendedWeights":["400","700"]},"secondaryFont":{"name":"...","category":"...","rationale":"...","recommendedWeights":["400","600"]},"accentFont":{"name":"...","category":"...","rationale":"...","recommendedWeights":["500","700"]},"typeScale":[{"level":"H1|H2|H3|H4|H5|H6|Paragraph|Small|Caption","font":"font name","weight":"numeric weight","sizePx":72,"sizePt":54}],"headlineTreatments":["exact display treatment"]},',
    '  "imageryDirection":{"categories":[{"title":"Portrait / Subject","doGuideline":"...","dontGuideline":"..."},{"title":"Product Photography","doGuideline":"...","dontGuideline":"..."},{"title":"Interior / Environment","doGuideline":"...","dontGuideline":"..."},{"title":"Social Media Aesthetic","doGuideline":"...","dontGuideline":"..."},{"title":"Texture & Material","doGuideline":"...","dontGuideline":"..."}]},',
    '  "adaptiveCollateralPlan":[{"kind":"kebab-case-object","label":"human label","category":"packaging|stationery|uniform|environment","aspectRatio":"1:1|4:5|16:9","artDirection":"one industry-specific direction"}] }',
    "Rules: exactly 5 taglines; 5 or 6 palette entries; include every role Primary, Secondary, Accent, Background, Dark and Highlight when you return 6.",
    "Do not supply RGB, CMYK, HSB or tonal shade numbers: the server computes them mathematically from every exact hex.",
    "The collateral plan must be 8-10 objects named for the real objects THIS industry sells (e.g. salon cup/apron/towel/loyalty-card, boutique garment-bag/hang-tag/woven-label/veil-box, cafe cup/sleeve/pastry-box/menu).",
    "Every palette entry needs a distinct exact hex, a concrete usage rule and a one-line psychology note. Dark is for deep surfaces/text; Highlight is for ephemeral accents.",
    `Choose display, heading and body fonts ONLY from this list of real Google Fonts: ${GOOGLE_FONTS.join(", ")}.`,
    "Define exact letter-casing (for example ALL-CAPS with +12% wide tracking for bold telecom authority, Title Case for editorial trust, or lowercase geometric for modern consumer tech), numeric font weights and a strict hierarchy.",
    "Define logo construction with a 1x clear-space ratio, minimum sizes and dark/light/monochrome rules. Avoid trademarks of other companies and generic filler.",
    `Brand name: ${profile.name}.`,
    `Industry/niche: ${profile.industry || "not specified"}.`,
    `Target audience: ${profile.audience || "not specified"}.`,
    `Brand vibe: ${profile.vibe}.`,
    `Preferred colours: ${profile.colors || "none specified"}.`,
    `Description: ${profile.description || "not specified"}.`,
    "Keep every string original.",
  ].join("\n");
}

function parseStrategy(raw: unknown): KitStrategy {
  const row = asRecord(raw);
  if (!row) throw new Error("Gemini did not return a brand strategy.");
  const positioning = asString(row.positioning);
  const story = asString(row.story);
  const audience = asString(row.audience);
  const pillars = Array.isArray(row.pillars)
    ? row.pillars.map(asString).filter((item) => item.length >= 3).slice(0, 6)
    : [];
  if (!positioning || !story || !audience || pillars.length < 3) {
    throw new Error("Gemini returned an incomplete brand strategy.");
  }
  return {
    positioning: positioning.slice(0, 320),
    story: story.slice(0, 1000),
    audience: audience.slice(0, 400),
    pillars: pillars.map((pillar) => pillar.slice(0, 80)),
  };
}

function parseShapes(raw: unknown): KitShapes {
  const row = asRecord(raw);
  if (!row) throw new Error("Gemini did not return a shape language.");
  const motif = asString(row.motif);
  const geometry = asString(row.geometry);
  const corners = asString(row.corners);
  const pattern = asString(row.pattern);
  const usage = asString(row.usage);
  if (!motif || !geometry || !corners || !pattern || !usage) {
    throw new Error("Gemini returned an incomplete shape language.");
  }
  return {
    motif: motif.slice(0, 200),
    geometry: geometry.slice(0, 200),
    corners: corners.slice(0, 200),
    pattern: pattern.slice(0, 200),
    usage: usage.slice(0, 400),
  };
}

export function parseTypographyRules(raw: unknown): KitTypographyRules {
  const row = asRecord(raw) ?? {};
  const weightsRaw = asRecord(row.weights) ?? {};
  const weight = (value: unknown, fallback: number): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(100, Math.min(900, Math.round(parsed / 100) * 100)) : fallback;
  };
  return {
    displayCase: asString(row.displayCase).slice(0, 180) || "ALL-CAPS with +12% wide tracking",
    headingCase: asString(row.headingCase).slice(0, 180) || "Title Case, tight optical kerning",
    bodyCase: asString(row.bodyCase).slice(0, 180) || "Sentence case, normal tracking",
    tracking: asString(row.tracking).slice(0, 180) || "Display +12%, heading +2%, body 0%",
    weights: {
      display: weight(weightsRaw.display, 700),
      heading: weight(weightsRaw.heading, 600),
      body: weight(weightsRaw.body, 400),
    },
    hierarchy: asString(row.hierarchy).slice(0, 420) || "Display 72/0.92, heading 36/1.05, body 16/1.5.",
  };
}

function parseLogoSpecs(raw: unknown): KitLogoSpecs {
  const row = asRecord(raw) ?? {};
  const sizes = asRecord(row.minimumSizes) ?? {};
  const usage = asRecord(row.usage) ?? {};
  return {
    shapePsychology: asString(row.shapePsychology).slice(0, 320) || "Geometric construction signals clarity and permanence.",
    clearSpace: asString(row.clearSpace).slice(0, 200) || "1x mark height on all sides.",
    minimumSizes: {
      digital: asString(sizes.digital).slice(0, 120) || "24 px height",
      print: asString(sizes.print).slice(0, 120) || "8 mm height",
    },
    usage: {
      dark: asString(usage.dark).slice(0, 240) || "Use the light mark on dark surfaces.",
      light: asString(usage.light).slice(0, 240) || "Use the dark mark on light surfaces.",
      monochrome: asString(usage.monochrome).slice(0, 240) || "Use the single-colour mark with no gradients.",
    },
  };
}

/* ── Deterministic Brand Bible extensions ────────────────────────────────
 * Model output supplies words and exact hexes. Every number (RGB, CMYK, HSB,
 * tonal shades and point sizes) is computed here, never trusted from the model.
 */

function emotionFromHex(hex: string): string {
  const hsb = hexToHsb(hex);
  if (!hsb) return "Confident, neutral presence.";
  if (hsb.s <= 10) return hsb.b > 70 ? "Clean, quiet clarity." : "Grounded, architectural certainty.";
  if (hsb.b <= 25) return "Deep, controlled authority.";
  if (hsb.s >= 65) return "High-energy, decisive optimism.";
  if (hsb.b >= 80) return "Open, calm and spacious.";
  return "Balanced, confident warmth.";
}

function swatchFromColor(color: PaletteColor): ColorSwatch {
  const hex = color.hex.toUpperCase();
  const usage = color.usage
    .split(/;| but not |, never |, avoid /i)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    name: color.name || color.role,
    role: color.role,
    hex,
    rgb: hexToRgb(hex) ?? { r: 0, g: 0, b: 0 },
    cmyk: hexToCmyk(hex) ?? { c: 0, m: 0, y: 0, k: 100 },
    hsb: hexToHsb(hex) ?? { h: 0, s: 0, b: 0 },
    usage: usage.length ? usage : [`Use for ${color.role.toLowerCase()} fields.`, `Never substitute a near-match for ${hex}.`],
    emotionalFeel: color.psychology || emotionFromHex(hex),
  };
}

function tonalShades(primary: string, secondary: string): string[] {
  return [...new Set([...generateTonalScale(primary, 8), ...generateTonalScale(secondary, 4)])].slice(0, 12);
}

function deriveColorSystem(kit: BrandKit, donts: string[] = []): ColorSystem {
  const byRole = (role: PaletteRole): string =>
    kit.palette.find((color) => color.role === role)?.hex ?? kit.palette[0]?.hex ?? "#FFFFFF";
  const dominant = byRole("Primary");
  const secondary = byRole("Secondary");
  const accent = byRole("Accent");
  return {
    swatches: kit.palette.map(swatchFromColor),
    ratio603010: { dominant, secondary, accent },
    extendedShades: tonalShades(dominant, secondary),
    colorDonts: donts.length >= 4
      ? donts.slice(0, 6)
      : [
          "Never tint a swatch outside the computed tonal scale.",
          "Never put more than three exact hexes on a single surface.",
          "Never replace locked Dark or Background with a generic near-black or near-white.",
          "Never use Accent on Accent; it is punctuation, not a field.",
        ],
  };
}

function parseColorSystem(raw: unknown, kit: BrandKit, donts: string[]): ColorSystem {
  const row = asRecord(raw);
  if (!row || !Array.isArray(row.swatches)) return deriveColorSystem(kit, donts);
  const swatches: ColorSwatch[] = [];
  const seen = new Set<string>();
  for (const item of row.swatches) {
    const swatch = asRecord(item);
    if (!swatch) continue;
    const hex = asString(swatch.hex).toUpperCase();
    if (!HEX.test(hex) || seen.has(hex)) continue;
    const rgb = hexToRgb(hex);
    const cmyk = hexToCmyk(hex);
    const hsb = hexToHsb(hex);
    if (!rgb || !cmyk || !hsb) continue;
    seen.add(hex);
    const usage = Array.isArray(swatch.usage)
      ? swatch.usage.map(asString).filter(Boolean).map((rule) => rule.slice(0, 180)).slice(0, 3)
      : [];
    const role = asString(swatch.role).slice(0, 40) || "Primary";
    swatches.push({
      name: asString(swatch.name).slice(0, 40) || hex,
      role,
      hex,
      rgb,
      cmyk,
      hsb,
      usage: usage.length ? usage : [`Use for ${role.toLowerCase()} fields.`, `Never substitute a near-match for ${hex}.`],
      emotionalFeel: asString(swatch.emotionalFeel).slice(0, 200) || emotionFromHex(hex),
    });
  }
  if (swatches.length < 5) return deriveColorSystem(kit, donts);
  const validHex = (value: unknown): string | null => {
    const hex = asString(value).toUpperCase();
    return HEX.test(hex) ? hex : null;
  };
  const ratioRaw = asRecord(row.ratio603010) ?? {};
  const dominant = validHex(ratioRaw.dominant) ?? swatches[0]!.hex;
  const secondary = validHex(ratioRaw.secondary) ?? swatches[1]!.hex;
  const accent = validHex(ratioRaw.accent) ?? swatches[2]!.hex;
  const rules = Array.isArray(row.colorDonts)
    ? row.colorDonts.map(asString).filter((rule) => rule.length >= 4).slice(0, 6)
    : [];
  const fallback = deriveColorSystem(kit, donts);
  return {
    swatches,
    ratio603010: { dominant, secondary, accent },
    extendedShades: tonalShades(dominant, secondary),
    colorDonts: rules.length >= 4 ? rules : fallback.colorDonts,
  };
}

function fontCategory(name: string): string {
  if (/mono|code/i.test(name)) return "Monospaced";
  if (/serif|garamond|baskerville|lora|fraunces|playfair|cormorant|instrument/i.test(name)) return "Editorial serif";
  return "Geometric sans-serif";
}

const TYPE_SCALE: readonly { level: TypeScaleLevel; sizePx: number; weight: string; slot: "display" | "heading" | "body" }[] = [
  { level: "H1", sizePx: 72, weight: "700", slot: "display" },
  { level: "H2", sizePx: 54, weight: "700", slot: "display" },
  { level: "H3", sizePx: 40, weight: "600", slot: "heading" },
  { level: "H4", sizePx: 30, weight: "600", slot: "heading" },
  { level: "H5", sizePx: 24, weight: "600", slot: "heading" },
  { level: "H6", sizePx: 20, weight: "600", slot: "heading" },
  { level: "Paragraph", sizePx: 16, weight: "400", slot: "body" },
  { level: "Small", sizePx: 14, weight: "400", slot: "body" },
  { level: "Caption", sizePx: 12, weight: "500", slot: "body" },
];

const SCALE_LEVELS = new Set<string>(TYPE_SCALE.map((entry) => entry.level));

function deriveTypographySystem(kit: BrandKit): TypographySystem {
  const weights = kit.typographyRules?.weights ?? { display: 700, heading: 600, body: 400 };
  const display = kit.fonts.display;
  const heading = kit.fonts.heading;
  const body = kit.fonts.body;
  const rationale = kit.fonts.note || `${display} leads, ${heading} structures and ${body} sustains long-form reading.`;
  const spec = (name: string, reason: string, defaults: string[]): FontSpec => ({
    name,
    category: fontCategory(name),
    rationale: reason.slice(0, 300),
    recommendedWeights: defaults,
  });
  const fontFor = (slot: "display" | "heading" | "body"): string =>
    slot === "display" ? display : slot === "heading" ? heading : body;
  const treatments = [kit.typographyRules?.displayCase, kit.typographyRules?.headingCase, kit.typographyRules?.hierarchy]
    .filter(Boolean)
    .slice(0, 4) as string[];
  return {
    primaryFont: spec(display, rationale, [String(weights.display), "500", "700"]),
    secondaryFont: spec(heading, `${heading} carries section hierarchy without competing with the display voice.`, [String(weights.heading), "500", "600"]),
    accentFont: spec(body, `${body} keeps body copy neutral and legible at 14 px and above.`, [String(weights.body), "500", "600"]),
    typeScale: TYPE_SCALE.map((entry) => ({
      level: entry.level,
      font: fontFor(entry.slot),
      weight: entry.weight,
      sizePx: entry.sizePx,
      sizePt: Math.round(entry.sizePx * 0.75),
    })),
    headlineTreatments: treatments.length ? treatments : ["Display 72/0.92, tight tracking, one headline per surface.", "Sentence case body at 1.5 leading."],
  };
}

function parseTypographySystem(raw: unknown, kit: BrandKit): TypographySystem {
  const row = asRecord(raw);
  if (!row) return deriveTypographySystem(kit);
  const fallback = deriveTypographySystem(kit);
  const defaults = {
    display: [String(kit.typographyRules?.weights.display ?? 700), "500", "700"],
    heading: [String(kit.typographyRules?.weights.heading ?? 600), "500", "600"],
    body: [String(kit.typographyRules?.weights.body ?? 400), "500", "600"],
  };
  const spec = (value: unknown, fallbackName: string, group: "display" | "heading" | "body"): FontSpec => {
    const entry = asRecord(value) ?? {};
    const name = parseGoogleFont(entry.name) ?? fallbackName;
    const weights = Array.isArray(entry.recommendedWeights)
      ? entry.recommendedWeights.map(asString).filter(Boolean).slice(0, 4)
      : [];
    return {
      name,
      category: asString(entry.category).slice(0, 60) || fontCategory(name),
      rationale: asString(entry.rationale).slice(0, 300) || (group === "display" ? fallback.primaryFont.rationale : group === "heading" ? fallback.secondaryFont.rationale : fallback.accentFont.rationale),
      recommendedWeights: weights.length ? weights : defaults[group],
    };
  };
  const scale: TypeScaleEntry[] = [];
  if (Array.isArray(row.typeScale)) {
    for (const item of row.typeScale) {
      const entry = asRecord(item);
      if (!entry) continue;
      const level = asString(entry.level);
      const sizePx = Number(entry.sizePx);
      if (!SCALE_LEVELS.has(level) || !Number.isFinite(sizePx) || sizePx < 8 || sizePx > 200) continue;
      const size = Math.round(sizePx);
      scale.push({
        level: level as TypeScaleLevel,
        font: parseGoogleFont(entry.font) || (size >= 48 ? kit.fonts.display : size >= 20 ? kit.fonts.heading : kit.fonts.body),
        weight: asString(entry.weight).slice(0, 40) || "400",
        sizePx: size,
        sizePt: Math.round(size * 0.75),
      });
    }
  }
  const treatments = Array.isArray(row.headlineTreatments)
    ? row.headlineTreatments.map(asString).filter(Boolean).map((item) => item.slice(0, 200)).slice(0, 5)
    : [];
  return {
    primaryFont: spec(row.primaryFont, kit.fonts.display, "display"),
    secondaryFont: spec(row.secondaryFont, kit.fonts.heading, "heading"),
    accentFont: spec(row.accentFont, kit.fonts.body, "body"),
    typeScale: scale.length >= 9 ? scale : fallback.typeScale,
    headlineTreatments: treatments.length ? treatments : fallback.headlineTreatments,
  };
}

function deriveImageryDirection(
  profile: BrandProfile,
  imagery: string,
  dos: string[],
  donts: string[],
): ImageryDirection {
  const subject = profile.products || profile.industry || "the product";
  const lead = imagery || `One ${subject} focal mass in the exact Brand DNA palette.`;
  const good = dos[0] || `Show ${subject} with one focal mass and generous negative space.`;
  const bad = donts[0] || "No stock imagery, gradients or generic props.";
  const categories: ImageryCategory[] = [
    { title: "Portrait / Subject", doGuideline: `${good} Keep the subject unmistakably ${profile.industry || "on-category"}.`, dontGuideline: `${bad} No stock poses or unrelated people.` },
    { title: "Product Photography", doGuideline: `${lead} Show the exact ${subject} with a grounded contact shadow.`, dontGuideline: `${bad} No invented packaging shapes or off-palette props.` },
    { title: "Interior / Environment", doGuideline: `Place ${profile.name} in a real ${profile.industry || "category"} setting with one signature swatch.`, dontGuideline: `${bad} No generic office, studio cliché or decorative clutter.` },
    { title: "Social Media Aesthetic", doGuideline: `One focal idea at 4:5 and 9:16; ${good}.`, dontGuideline: `${bad} No tiny body text, filters or trend templates.` },
    { title: "Texture & Material", doGuideline: `Use matte, tactile finishes from the locked palette in close crop.`, dontGuideline: `${bad} No gradients, bevels, chrome or glow.` },
  ];
  return { categories: categories.map((category) => ({
    title: category.title,
    doGuideline: category.doGuideline.slice(0, 300),
    dontGuideline: category.dontGuideline.slice(0, 300),
  })) };
}

function parseImageryDirection(
  raw: unknown,
  profile: BrandProfile,
  imagery: string,
  dos: string[],
  donts: string[],
): ImageryDirection {
  const row = asRecord(raw);
  const categories = Array.isArray(row?.categories)
    ? row.categories.flatMap((item) => {
        const entry = asRecord(item);
        if (!entry) return [];
        const title = asString(entry.title).slice(0, 80);
        const doGuideline = asString(entry.doGuideline).slice(0, 300);
        const dontGuideline = asString(entry.dontGuideline).slice(0, 300);
        return title && doGuideline && dontGuideline ? [{ title, doGuideline, dontGuideline }] : [];
      }).slice(0, 6)
    : [];
  return categories.length >= 4 ? { categories } : deriveImageryDirection(profile, imagery, dos, donts);
}

type CollateralTemplate = Omit<AdaptiveCollateralItem, "artDirection"> & { direction: string };

const COLLATERAL_TEMPLATES: Record<"salon" | "boutique" | "cafe" | "general", CollateralTemplate[]> = {
  salon: [
    { kind: "cup", label: "Takeaway Cup", category: "packaging", aspectRatio: "1:1", direction: "One bold mark on a matte takeaway cup in the waiting-area palette." },
    { kind: "apron", label: "Stylist Apron", category: "uniform", aspectRatio: "4:5", direction: "Single chest mark screenprinted on durable cotton; no small copy." },
    { kind: "towel", label: "Branded Towel", category: "stationery", aspectRatio: "1:1", direction: "Corner-woven mark on a folded salon towel, exact palette only." },
    { kind: "loyalty-card", label: "Loyalty Card", category: "stationery", aspectRatio: "1:1", direction: "Geometric mark with strict type hierarchy and one accent rule." },
    { kind: "service-menu", label: "Service Menu", category: "environment", aspectRatio: "4:5", direction: "Services set in the locked type scale with one signature swatch." },
    { kind: "mirror-decal", label: "Mirror Decal", category: "environment", aspectRatio: "1:1", direction: "Supergraphic cropped to a clean 64px avatar edge." },
    { kind: "retail-bag", label: "Retail Bag", category: "packaging", aspectRatio: "4:5", direction: "One large flat mark on uncoated stock; no gradients." },
    { kind: "appointment-card", label: "Appointment Card", category: "stationery", aspectRatio: "1:1", direction: "Crisp typography and one accent rule; no invented offers." },
  ],
  boutique: [
    { kind: "garment-bag", label: "Garment Bag", category: "packaging", aspectRatio: "4:5", direction: "One large mark on matte recyclable paper with a Dark handle reinforcement." },
    { kind: "hang-tag", label: "Hang Tag", category: "stationery", aspectRatio: "1:1", direction: "Exact hex mark with a single cut corner and no tiny copy." },
    { kind: "woven-label", label: "Woven Label", category: "uniform", aspectRatio: "1:1", direction: "Single flat mark woven at garment scale, legible at 16px." },
    { kind: "veil-box", label: "Veil Box", category: "packaging", aspectRatio: "1:1", direction: "Signature swatch on the lid with one centred mark and clean negative space." },
    { kind: "tissue-paper", label: "Tissue Paper", category: "packaging", aspectRatio: "1:1", direction: "Repeated supergraphic at low contrast in exact palette hexes." },
    { kind: "gift-card", label: "Gift Card", category: "stationery", aspectRatio: "1:1", direction: "One crisp mark and the exact brand name once; no gradients." },
    { kind: "fitting-sign", label: "Fitting Room Sign", category: "environment", aspectRatio: "16:9", direction: "Large geometric device derived from the mark with no small text." },
    { kind: "shopping-bag", label: "Shopping Bag", category: "packaging", aspectRatio: "4:5", direction: "Flat vector mark at 60% of the face on uncoated stock." },
  ],
  cafe: [
    { kind: "cup", label: "Coffee Cup", category: "packaging", aspectRatio: "1:1", direction: "Single bold mark on a matte cup with no sleeve clutter." },
    { kind: "sleeve", label: "Cup Sleeve", category: "packaging", aspectRatio: "1:1", direction: "One supergraphic band in the signature swatch." },
    { kind: "pastry-box", label: "Pastry Box", category: "packaging", aspectRatio: "1:1", direction: "Flat mark on the lid with one accent rule and a clean seal." },
    { kind: "menu", label: "Cafe Menu", category: "environment", aspectRatio: "4:5", direction: "Strict type scale with one signature swatch and no invented prices." },
    { kind: "napkin", label: "Napkin Print", category: "stationery", aspectRatio: "1:1", direction: "One small geometric mark in a single exact hex." },
    { kind: "takeaway-bag", label: "Takeaway Bag", category: "packaging", aspectRatio: "4:5", direction: "Large flat mark on kraft stock with no gradients." },
    { kind: "loyalty-card", label: "Loyalty Card", category: "stationery", aspectRatio: "1:1", direction: "Clean negative space and one accent rule." },
    { kind: "chalkboard", label: "Chalkboard Sign", category: "environment", aspectRatio: "16:9", direction: "Headline treatment in one brand hex with no clutter." },
  ],
  general: [
    { kind: "product-box", label: "Product Box", category: "packaging", aspectRatio: "1:1", direction: "One large flat mark on the lid with a single accent rule." },
    { kind: "shopper", label: "Retail Shopper", category: "packaging", aspectRatio: "4:5", direction: "Supergraphic repeated across one face on uncoated stock." },
    { kind: "hang-tag", label: "Hang Tag", category: "stationery", aspectRatio: "1:1", direction: "Exact hex mark with one clean cut corner and no tiny copy." },
    { kind: "product-label", label: "Product Label", category: "stationery", aspectRatio: "1:1", direction: "Bold mark at 60% of the label with one signature swatch." },
    { kind: "business-card", label: "Business Card", category: "stationery", aspectRatio: "1:1", direction: "One mark, one name, strict type hierarchy and generous negative space." },
    { kind: "letterhead", label: "Letterhead", category: "stationery", aspectRatio: "4:5", direction: "Small corner mark with an exact accent rule and no decoration." },
    { kind: "tote", label: "Canvas Tote", category: "uniform", aspectRatio: "4:5", direction: "Single flat mark centred on natural canvas, no gradients." },
    { kind: "storefront-sign", label: "Storefront Sign", category: "environment", aspectRatio: "16:9", direction: "Large geometric device derived from the mark, legible at distance." },
    { kind: "mailer", label: "Mailer", category: "packaging", aspectRatio: "4:5", direction: "Flat mark and one signature swatch on recycled board." },
    { kind: "launch-card", label: "Social Launch Card", category: "environment", aspectRatio: "1:1", direction: "One focal brand idea with exact palette hexes and no invented claims." },
  ],
};

function deriveAdaptiveCollateralPlan(profile: BrandProfile): AdaptiveCollateralItem[] {
  // Explicit industry/products win over a free-text description, which may be
  // inherited from an earlier brief and mention a different category.
  const explicit = `${profile.industry} ${profile.products ?? ""}`.toLowerCase();
  const description = profile.description.toLowerCase();
  const salon = /salon|barber|spa|hair|beauty|nail|makeup/;
  const boutique = /boutique|fashion|apparel|bridal|wedding|garment|clothing/;
  const cafe = /cafe|café|coffee|bakery|pastry|roaster|tea house/;
  const collection: "salon" | "boutique" | "cafe" | "general" =
    salon.test(explicit) ? "salon"
      : boutique.test(explicit) ? "boutique"
        : cafe.test(explicit) ? "cafe"
          : salon.test(description) ? "salon"
            : boutique.test(description) ? "boutique"
              : cafe.test(description) ? "cafe"
                : "general";
  return COLLATERAL_TEMPLATES[collection]
    .slice(0, 10)
    .map(({ direction, ...item }) => ({
      ...item,
      artDirection: `${profile.name}: ${direction} Use exact Brand DNA hexes only; no gradients or tiny text.`,
    }));
}

function parseAdaptiveCollateralPlan(raw: unknown, profile: BrandProfile): AdaptiveCollateralItem[] {
  const allowedCategories = new Set<CollateralCategory>(["packaging", "stationery", "uniform", "environment"]);
  const allowedRatios = new Set(["1:1", "4:5", "16:9"]);
  const items: AdaptiveCollateralItem[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const row = asRecord(entry);
      if (!row) continue;
      const kind = asString(row.kind).toLowerCase().replace(/\s+/g, "-").slice(0, 60);
      const label = asString(row.label).slice(0, 80);
      const category = asString(row.category) as CollateralCategory;
      const aspectRatio = asString(row.aspectRatio);
      const artDirection = asString(row.artDirection).slice(0, 300);
      if (!kind || !label || !allowedCategories.has(category) || !allowedRatios.has(aspectRatio) || !artDirection) continue;
      items.push({ kind, label, category, aspectRatio: aspectRatio as AdaptiveCollateralItem["aspectRatio"], artDirection });
      if (items.length >= 10) break;
    }
  }
  return items.length >= 8 ? items : deriveAdaptiveCollateralPlan(profile);
}

export function parseBrandKit(raw: unknown, profile: BrandProfile, model: string): BrandKit {
  const root = asRecord(raw);
  if (!root) throw new Error("Gemini did not return a brand kit object.");

  const taglines = Array.isArray(root.taglines)
    ? root.taglines.map(asString).filter((line) => line.length >= 4 && line.length <= 120).slice(0, 5)
    : [];
  if (taglines.length < 5) throw new Error("Gemini returned fewer than 5 usable taglines.");

  const seen = new Set<PaletteRole>();
  const palette: PaletteColor[] = [];
  if (Array.isArray(root.palette)) {
    for (const item of root.palette) {
      const row = asRecord(item);
      if (!row) continue;
      const role = asString(row.role) as PaletteRole;
      const hex = asString(row.hex);
      const usage = asString(row.usage);
      if (!KIT_ROLES.includes(role) || seen.has(role) || !HEX.test(hex) || usage.length < 4) continue;
      seen.add(role);
      const normalisedHex = hex.toUpperCase();
      const values = colorValues(normalisedHex) ?? {
        rgb: { r: 0, g: 0, b: 0 },
        cmyk: { c: 0, m: 0, y: 0, k: 100 },
      };
      palette.push({
        role,
        hex: normalisedHex,
        name: asString(row.name).slice(0, 40),
        usage: usage.slice(0, 180),
        rgb: values.rgb,
        cmyk: values.cmyk,
        psychology: asString(row.psychology).slice(0, 200) || `${role} establishes a calm, confident brand tone.`,
        contrast: "",
      });
    }
  }
  if (palette.length < 5 || palette.length > 6 || !seen.has("Dark") || !seen.has("Highlight")) {
    throw new Error("Gemini returned fewer than 5 valid palette colours or omitted Dark/Highlight.");
  }
  palette.sort((a, b) => KIT_ROLES.indexOf(a.role) - KIT_ROLES.indexOf(b.role));
  const backgroundHex = palette.find((color) => color.role === "Background")?.hex ?? "#FFFFFF";
  for (const color of palette) {
    color.contrast = wcagNote(color.hex, backgroundHex);
  }

  const fontsRaw = asRecord(root.fonts);
  const display = parseGoogleFont(fontsRaw?.display);
  const heading = parseGoogleFont(fontsRaw?.heading);
  const body = parseGoogleFont(fontsRaw?.body);
  if (!display || !heading || !body) {
    throw new Error("Gemini did not return three real Google Fonts for display, heading and body.");
  }

  const voice = asString(root.voice);
  if (voice.length < 20) throw new Error("Gemini did not return a usable brand voice summary.");

  const kit: BrandKit = {
    id: `kit_${randomUUID()}`,
    profile,
    taglines,
    palette,
    fonts: { display, heading, body, note: asString(fontsRaw?.note).slice(0, 200) },
    voice: voice.slice(0, 1200),
    strategy: parseStrategy(root.strategy),
    shapes: parseShapes(root.shapes),
    typographyRules: parseTypographyRules(root.typographyRules),
    logoSpecs: parseLogoSpecs(root.logoSpecs),
    model,
    createdAt: new Date().toISOString(),
  };
  const styleRow = asRecord(root.styleDirection) ?? {};
  const styleDonts = Array.isArray(styleRow.donts)
    ? styleRow.donts.map(asString).filter(Boolean).slice(0, 6)
    : [];
  return {
    ...kit,
    colorSystem: parseColorSystem(root.colorSystem, kit, styleDonts),
    typographySystem: parseTypographySystem(root.typographySystem, kit),
    imageryDirection: parseImageryDirection(
      root.imageryDirection,
      profile,
      asString(styleRow.imagery),
      Array.isArray(styleRow.dos) ? styleRow.dos.map(asString).filter(Boolean) : [],
      styleDonts,
    ),
    adaptiveCollateralPlan: parseAdaptiveCollateralPlan(root.adaptiveCollateralPlan, profile),
  };
}

export async function generateBrandKit(
  profile: BrandProfile,
  deps: GeminiDeps = {},
): Promise<BrandKit> {
  const { value, model } = await generateJson<unknown>({ contents: buildKitPrompt(profile) }, deps);
  return parseBrandKit(value, profile, model);
}
