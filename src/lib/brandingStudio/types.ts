/**
 * Client-safe contract for the unified Branding Studio.
 *
 * No credentials, no Node modules. Every generated asset is a real file saved
 * by the backend and referenced by an opaque id; the client never receives a
 * filesystem path or a provider key.
 */

import type { Cmyk, Rgb } from "./color";
import type { Hsb } from "./colorMath";

export const BRAND_VIBES = ["Minimalist", "Luxury", "Bold Tech", "Playful", "Corporate"] as const;
export type BrandVibe = (typeof BRAND_VIBES)[number];

export const POST_TYPES = [
  "Brand Launch / Awareness",
  "Product Showcase",
  "Promotional Offer",
  "Quote / Tip Card",
  "Instagram Story / Reel Cover",
  "Brand Cover / Web Banner",
] as const;
export type PostType = (typeof POST_TYPES)[number];

export const ASPECT_RATIOS = ["1:1", "4:5", "9:16", "16:9"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

/** The global TLDs used by the Branding Studio availability gate. */
export const BRAND_TLDS = ["com", "co", "io", "ai", "pk", "ae"] as const;

export const LOGO_CONCEPT_IDS = [
  "icon",
  "wordmark",
  "monogram",
  "emblem",
  "abstract",
  "stamp",
] as const;
export type LogoConceptId = (typeof LOGO_CONCEPT_IDS)[number];

export const PACKAGING_KINDS = ["shopper", "box", "stickers", "card"] as const;
export type PackagingKind = (typeof PACKAGING_KINDS)[number];

export const STUDIO_STEPS = ["intake", "kit", "logos", "assets"] as const;
export type StudioStep = (typeof STUDIO_STEPS)[number];

export type BrandProfile = {
  name: string;
  industry: string;
  audience: string;
  vibe: BrandVibe;
  colors: string;
  description: string;
  /** Exact product categories supplied by the client; never inferred away. */
  products?: string;
  /** Exact target country / market supplied by the client. */
  market?: string;
};

export type PaletteRole = "Primary" | "Secondary" | "Accent" | "Background" | "Dark" | "Highlight";
export type PaletteColor = {
  role: PaletteRole;
  hex: string;
  name: string;
  usage: string;
  /** Deterministic digital/print and accessibility values for the Brand Bible. */
  rgb?: { r: number; g: number; b: number };
  cmyk?: { c: number; m: number; y: number; k: number };
  psychology?: string;
  contrast?: string;
};

/* ── Optional agency-grade Brand Bible contracts ─────────────────────────
 * Every field below is optional so brands saved by earlier schemas keep
 * parsing unchanged. New values are either model-authored or computed from
 * exact hex values by colorMath.ts — never invented.
 */

export type CoreValue = { title: string; description: string };
export type VoiceCharacteristic = { trait: string; description: string };
export type VoiceExample = { insteadOf: string; say: string };

export type StrategyBible = {
  brandStory: string;
  vision: string;
  mission: string;
  purpose: string;
  manifestoQuote: string;
  /** 4-6 values. */
  coreValues: CoreValue[];
  /** 6-8 personality traits. */
  brandPersonality: string[];
  /** 5-6 feelings the brand should evoke. */
  emotionalFeeling: string[];
  /** 8-12 searchable brand keywords. */
  brandKeywords: string[];
  targetAudience: { primary: string; secondary?: string; lifestyle: string[]; needs: string[] };
  brandVoice: { summary: string; characteristics: VoiceCharacteristic[]; examples: VoiceExample[] };
  visualPositioning: string;
};

export type ColorSwatch = {
  name: string;
  role: string;
  hex: string;
  rgb: Rgb;
  cmyk: Cmyk;
  hsb: Hsb;
  /** Concrete places to use (and avoid) this exact swatch. */
  usage: string[];
  emotionalFeel: string;
};

export type ColorSystem = {
  swatches: ColorSwatch[];
  /** Exact dominant/secondary/accent hex codes at 60/30/10. */
  ratio603010: { dominant: string; secondary: string; accent: string };
  /** 6-12 deterministic tonal tints/shades of the primary colours. */
  extendedShades: string[];
  /** 4-6 concrete colour rules. */
  colorDonts: string[];
};

export type FontSpec = {
  name: string;
  category: string;
  rationale: string;
  recommendedWeights: string[];
};

export type TypeScaleLevel =
  | "H1" | "H2" | "H3" | "H4" | "H5" | "H6"
  | "Paragraph" | "Small" | "Caption";

export type TypeScaleEntry = {
  level: TypeScaleLevel;
  font: string;
  weight: string;
  sizePx: number;
  sizePt: number;
};

export type TypographySystem = {
  primaryFont: FontSpec;
  secondaryFont: FontSpec;
  accentFont: FontSpec;
  typeScale: TypeScaleEntry[];
  headlineTreatments: string[];
};

export type ImageryCategory = {
  title: string;
  doGuideline: string;
  dontGuideline: string;
};

export type ImageryDirection = {
  /** 4-6 categories with explicit Do / Don't guidance. */
  categories: ImageryCategory[];
};

export type CollateralCategory = "packaging" | "stationery" | "uniform" | "environment";

export type AdaptiveCollateralItem = {
  kind: string;
  label: string;
  category: CollateralCategory;
  aspectRatio: "1:1" | "4:5" | "16:9";
  artDirection: string;
};

export type KitStrategy = {
  positioning: string;
  story: string;
  audience: string;
  pillars: string[];
};

export type KitShapes = {
  motif: string;
  geometry: string;
  corners: string;
  pattern: string;
  usage: string;
};

/** Executive letter-casing and hierarchy rules used in every application. */
export type KitTypographyRules = {
  displayCase: string;
  headingCase: string;
  bodyCase: string;
  tracking: string;
  weights: { display: number; heading: number; body: number };
  hierarchy: string;
};

/** Construction and usage specs that turn a mark into a usable logo system. */
export type KitLogoSpecs = {
  shapePsychology: string;
  clearSpace: string;
  minimumSizes: { digital: string; print: string };
  usage: { dark: string; light: string; monochrome: string };
};

export type BrandKit = {
  id: string;
  profile: BrandProfile;
  /** Five agency-grade taglines. */
  taglines: string[];
  palette: PaletteColor[];
  fonts: { display: string; heading: string; body: string; note: string };
  voice: string;
  strategy?: KitStrategy;
  shapes?: KitShapes;
  typographyRules?: KitTypographyRules;
  logoSpecs?: KitLogoSpecs;
  /** Optional Brand Bible extensions; absent on brands saved by older schemas. */
  colorSystem?: ColorSystem;
  typographySystem?: TypographySystem;
  imageryDirection?: ImageryDirection;
  adaptiveCollateralPlan?: AdaptiveCollateralItem[];
  model: string;
  createdAt: string;
};

export type PromptSource = "gemini" | "error";

export type GeneratedAsset = {
  /** Opaque id used only through /api/branding/assets/[id]. */
  id: string;
  /** Same relative URL, safe to use as an <img src> or download href. */
  url: string;
  mime: string;
  bytes: number;
  /** SHA-256 of the exact stored bytes; used to verify the locked master logo. */
  checksum?: string;
  width?: number;
  height?: number;
  createdAt: string;
  kind?: "logo" | "post" | "packaging" | "other";
  label?: string;
  /** Engineered image prompt used to generate it. */
  prompt?: string;
  promptSource?: PromptSource;
  agentTrace?: string[];
  /** URL of the derived transparent PNG cutout, when available. */
  cutoutUrl?: string;
  /** Internal marker: this asset is a cutout derived from the given asset id. */
  cutoutFor?: string;
};

export type LogoConcept = {
  id: LogoConceptId;
  label: string;
  prompt: string;
  promptSource?: PromptSource;
  agentTrace?: string[];
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
};

export type LogoGenerationResult = {
  kitId: string;
  concepts: LogoConcept[];
  model: string;
};

export type LogoVersion = {
  id: string;
  parentId?: string;
  version: number;
  concept: LogoConceptId;
  label: string;
  prompt: string;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
  engineeredPrompt?: EngineeredPrompt;
  critique?: CritiqueVerdict;
  promptSource?: PromptSource;
  agentTrace?: string[];
  createdAt: string;
};

export const NAME_ARCHETYPES = [
  "Modern Tech",
  "Cultural / Regional Resonance",
  "Abstract Global",
  "Compound / Invented",
  "Minimalist Luxury",
] as const;

export type NameArchetype = (typeof NAME_ARCHETYPES)[number];

export type NameSuggestion = { name: string; rationale: string; archetype?: string };

export type PackagingItem = {
  id: string;
  kind: PackagingKind;
  label: string;
  prompt: string;
  promptSource?: PromptSource;
  agentTrace?: string[];
  rationale: string;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
  createdAt: string;
};

export type SocialPost = {
  id: string;
  kitId: string;
  asset: GeneratedAsset | null;
  caption: string;
  hashtags: string[];
  prompt: string;
  postType: PostType;
  aspectRatio: AspectRatio;
  model: string;
  status: "ok" | "error";
  note?: string;
  promptSource?: PromptSource;
  agentTrace?: string[];
  createdAt: string;
};

/** Kept as an alias for older internal callers. */
export type SocialPostResult = SocialPost;

import type {
  AgencyBrandKit,
  CritiqueVerdict,
  EngineeredPrompt,
  ResearchDossier,
} from "./harnessTypes";

export type Project = {
  id: string;
  schema: 3 | 4;
  createdAt: string;
  updatedAt: string;
  step: StudioStep;
  lockedName: string | null;
  mode: "own" | "discover" | "";
  description: string;
  profile: BrandProfile;
  reportId?: string;
  report?: unknown;
  suggestions?: NameSuggestion[];
  candidates?: NameSuggestion[];
  kit?: BrandKit;
  dossier?: ResearchDossier;
  agencyKit?: AgencyBrandKit;
  nameCheckOverride?: { name: string; verdict: string; at: string };
  varietyCount?: 3 | 4;
  designStyle?: string;
  imageSteps?: number;
  logos: LogoVersion[];
  activeLogoId?: string;
  packaging: PackagingItem[];
  posts: SocialPost[];
};

export type BrandingStatus = {
  configured: boolean;
  textProvider: "gemini";
  textModel: string;
  textConfigured: boolean;
  imageProvider: "cloudflare" | "gemini";
  imageModel: string;
  imageConfigured: boolean;
  imageAccounts?: { total: number; available: number; activeIndex: number; exhausted: number; coolingDown: number };
  assetStorage: { persistent: boolean; count: number };
};
