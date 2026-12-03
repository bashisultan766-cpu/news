/**
 * Client-safe contracts for the chat-first Branding Harness.
 *
 * Everything here is JSON-serialisable and free of Node imports. The chat
 * session owns multiple independent brands, each with its own locked Brand DNA,
 * six logo concepts and social campaign set.
 */

import type {
  AdaptiveCollateralItem,
  AspectRatio,
  BrandKit,
  BrandProfile,
  ColorSystem,
  GeneratedAsset,
  ImageryDirection,
  PaletteColor,
  SocialPost,
  StrategyBible,
  TypographySystem,
} from "./types";
import type { MarketResearchDossier, ResearchDossier } from "./harnessTypes";
import type { BrandWorkflow } from "./workflow";

export const LOGO_TECHNIQUES = [
  {
    id: "interlocking",
    label: "Interlocking Monogram / Ligature",
    shortLabel: "Interlocking",
    description:
      "Deconstruct, erase and fuse specific brand letters into one seamless geometric mark via shared stems or negative-space cuts.",
    constructionBrief:
      "Fuse the exact initials into one continuous lattice: shared vertical stems, one optional bridge stroke, optical overlap, no duplicated letter parts, no separate frame.",
  },
  {
    id: "negative-space",
    label: "Clever Negative-Space Mark",
    shortLabel: "Negative Space",
    description:
      "Hide a clean conceptual metaphor inside the counter or cut of the geometry without closing or muddying the silhouette.",
    constructionBrief:
      "Carve exactly one decisive figure-ground surprise inside a simple solid shape; the hidden metaphor must read instantly at 64px and disappear into abstraction at 16px.",
  },
  {
    id: "neo-geometric",
    label: "Abstract Neo-Geometric Symbol",
    shortLabel: "Neo-Geometric",
    description:
      "A pure iconic mark built on mathematical proportion, golden-ratio balance and optical corrections rather than illustration.",
    constructionBrief:
      "Build from 2-4 primitive masses with mathematically consistent radii and one optical correction; no literal object, no decorative detail, no outline-only construction.",
  },
  {
    id: "bespoke-wordmark",
    label: "Bespoke Typographic Wordmark",
    shortLabel: "Bespoke Wordmark",
    description:
      "Custom-modified letterforms with intentional structural cuts, a proprietary ligature or a controlled motion cue — never a raw default typeface.",
    constructionBrief:
      "Draw the exact brand name with at least three authored letterform decisions (cut, spur, ligature, terminal angle), balanced spacing and a single bold silhouette.",
  },
  {
    id: "pictorial",
    label: "Minimalist Pictorial / Iconic Mark",
    shortLabel: "Pictorial",
    description:
      "A distilled ultra-modern silhouette that stays recognisable as a 16px favicon while carrying one product or service truth.",
    constructionBrief:
      "Reduce the subject to a bold filled silhouette with one memorable cut; avoid interior line work, avoid realism, keep the mark unmistakable at favicon scale.",
  },
  {
    id: "modular-emblem",
    label: "Modern Modular Emblem / Dynamic Identity Mark",
    shortLabel: "Modular Emblem",
    description:
      "A versatile container or kinetic module that can flex across packaging, signage, app avatars and motion while staying one system.",
    constructionBrief:
      "Design one repeatable module and an enclosing or implied container; show the mark as a system ready to crop, rotate or multiply, without gradients or ornament.",
  },
  {
    id: "kinetic",
    label: "Kinetic / Dynamic Motion Mark",
    shortLabel: "Kinetic Mark",
    description:
      "A identity built from one repeatable transformation rule — rotation, translation or modular growth — that reads as a still mark and implies movement.",
    constructionBrief:
      "Construct one geometric module and a single transformation rule; freeze the mark at its most legible instant with motion implied by offset echoes, no motion blur or trails.",
  },
  {
    id: "stencil",
    label: "Precision Stencil / Athletic Cut Mark",
    shortLabel: "Stencil Cut",
    description:
      "A high-contrast, bridge-cut letterform system engineered for performance gear, signage and repeatable print at speed.",
    constructionBrief:
      "Cut exactly two controlled bridges into heavy geometric letterforms, keep counters open at sixteen pixels, and align every cut to a single diagonal axis.",
  },
  {
    id: "heritage-seal",
    label: "Contemporary Heritage Seal / Badge",
    shortLabel: "Heritage Seal",
    description:
      "A modern emblem with heritage gravity — a disciplined enclosing device with one ownable interior symbol, never a decorative crest.",
    constructionBrief:
      "Build one clean geometric container with a single interior mark, one tonal inversion and no more than two text-free bands; avoid crests, ribbons and tiny detail.",
  },
  {
    id: "architectural-grid",
    label: "Architectural Line / Grid Monoline Mark",
    shortLabel: "Architectural Grid",
    description:
      "A precise monoline construction derived from a strict grid, where structure itself becomes the brand's signature.",
    constructionBrief:
      "Draw a single continuous monoline path on a sixteen-unit grid with one deliberate intersection and uniform stroke weight; no fills, no gradients, no perspective.",
  },
] as const;

export type LogoTechniqueId = (typeof LOGO_TECHNIQUES)[number]["id"];

export function logoTechnique(id: string) {
  return LOGO_TECHNIQUES.find((entry) => entry.id === id) ?? LOGO_TECHNIQUES[0];
}

export type BrandStrategy = {
  archetype: string;
  archetypeRationale: string;
  positioning: string;
  audience: string;
  emotionalTriggers: string[];
  clichesToAvoid: string[];
  visualMetaphors: string[];
  brandStory: string;
  pillars: string[];
  tone: string;
};

export type ColorUsageRule = {
  /** 60-30-10 discipline, expressed as percentages. */
  primaryShare: number;
  secondaryShare: number;
  accentShare: number;
  rule: string;
};

export type BrandTypography = {
  display: string;
  heading: string;
  body: string;
  displayRules: string;
  bodyRules: string;
  letteringCharacter: string;
  tone: string;
  casing: { display: string; heading: string; body: string; tracking: string };
  weights: { display: number; heading: number; body: number };
  hierarchy: string;
};

export type BrandShapes = {
  motif: string;
  geometry: string;
  corners: string;
  pattern: string;
  usage: string;
  supergraphic: string;
  grid: string;
};

/** Logo construction rules: shape psychology, clear space, sizes, usage. */
export type LogoConstruction = {
  shapePsychology: string;
  clearSpace: string;
  minimumSizes: { digital: string; print: string };
  usage: { dark: string; light: string; monochrome: string };
};

export type BrandDNA = {
  id: string;
  strategy: BrandStrategy;
  colors: PaletteColor[];
  colorUsage: ColorUsageRule;
  typography: BrandTypography;
  shapes: BrandShapes;
  logoConstruction: LogoConstruction;
  voice: string;
  rationale: { palette: string; fonts: string; shapes: string; voice: string };
  /** Client-facing style direction and product applications for the Brand Sheet. */
  styleDirection?: {
    finish: string;
    mood: string;
    imagery: string;
    dos: string[];
    donts: string[];
  };
  kitApplications?: {
    deliverables: string[];
    applications: string[];
  };
  /** Optional agency-grade Brand Bible extensions (backward compatible). */
  strategyBible?: StrategyBible;
  colorSystem?: ColorSystem;
  typographySystem?: TypographySystem;
  imageryDirection?: ImageryDirection;
  adaptiveCollateralPlan?: AdaptiveCollateralItem[];
  /** Cross-brand originality audit, attached after the DNA is parsed. */
  differentiation?: {
    conflicts: { brandName: string; score: number; reasons: string[] }[];
    note: string;
  };
  model: string;
  createdAt: string;
};

export type LogoConceptSpec = {
  technique: LogoTechniqueId;
  label: string;
  conceptName: string;
  rationale: string;
  construction: string;
  silhouette: string;
  negativeSpace: string;
  colorPlan: string;
};

export type LogoPrompt = {
  technique: LogoTechniqueId;
  prompt: string;
  negativePrompt: string;
  composition: string;
  typography: string;
  model: string;
};

export type LogoCritique = {
  technique: LogoTechniqueId;
  approved: boolean;
  /** 0-10 judge score. 8.5 is the approval line. */
  score: number;
  issues: string[];
  refinedPrompt?: string;
  model: string;
  /** deterministic | gemini | fallback */
  source: "deterministic" | "gemini" | "fallback";
};

export type LogoVersionRecord = {
  id: string;
  prompt: string;
  note: string;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  createdAt: string;
};

export type ChatLogo = {
  id: string;
  technique: LogoTechniqueId;
  label: string;
  conceptName: string;
  rationale: string;
  concept: LogoConceptSpec;
  prompt: string;
  negativePrompt: string;
  critique: LogoCritique;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
  /** A failed lane can be retried independently without rebuilding the brand. */
  retryable?: boolean;
  versions: LogoVersionRecord[];
  createdAt: string;
};

export type SocialCampaignPost = {
  id: string;
  ratio: AspectRatio;
  layout: string;
  headline: string;
  subhead: string;
  cta: string;
  caption: string;
  hashtags: string[];
  prompt: string;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
  createdAt: string;
};

export type TraceStatus = "running" | "done" | "success" | "error" | "failed" | "revision" | "retrying" | "warning" | "pending" | "approved";

export type ChatTraceStep = {
  stage: string;
  label: string;
  status: TraceStatus;
  /** Key-free explanation of WHY a step failed, revised or retried. */
  detail?: string;
  at: string;
};

export type AssetVersion = {
  id: string;
  prompt: string;
  note: string;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  createdAt: string;
};

export type CollateralAsset = {
  id: string;
  kind:
    | "box"
    | "shopper"
    | "stickers-tags"
    | "stationery"
    | "packaging-3d"
    | "storefront"
    | "executive-kit"
    | "social-launch"
    /** Industry-specific kinds supplied by Brand DNA's adaptive collateral plan. */
    | (string & {});
  label: string;
  conceptName: string;
  rationale: string;
  construction: string;
  prompt: string;
  negativePrompt: string;
  critique: LogoCritique;
  asset: GeneratedAsset | null;
  status: "ok" | "error";
  note?: string;
  retryable?: boolean;
  versions: AssetVersion[];
  createdAt: string;
};

export type ChatBrand = {
  id: string;
  profile: BrandProfile;
  dna: BrandDNA;
  kit: BrandKit;
  dossier: ResearchDossier;
  marketResearch?: MarketResearchDossier;
  logos: ChatLogo[];
  collateral: CollateralAsset[];
  activeLogoId?: string;
  lockedLogoId?: string;
  /** ISO timestamp of the human approval that locked the master logo. */
  lockedAt?: string;
  /** Persistent, validated approval state. Older brands derive it on read. */
  workflow?: BrandWorkflow;
  socialPosts: SocialCampaignPost[];
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  kind: "text" | "brand" | "logos" | "social" | "error";
  brandId?: string;
  trace?: ChatTraceStep[];
  createdAt: string;
};

export type NameEvidenceStatus = "verified-fact" | "user-assumption" | "proposed-concept" | "requires-substantiation";

export type NameCandidate = {
  name: string;
  positioning: string;
  verification: "verified-unique" | "unverified-review" | "conflict" | "manual-review";
  reason: string;
  /** Naming archetype returned by the brainstorm agent, when available. */
  archetype?: string;
  /** TLDs the live check confirmed as available, e.g. [".com"]. */
  availableDomains?: string[];
  /** Rich Naming Director fields; optional for legacy saved candidates. */
  pronunciation?: string;
  construction?: string;
  territory?: string;
  strategicRationale?: string;
  industryRelevance?: string;
  targetMarketFit?: string;
  linguisticConcerns?: string[];
  evidenceStatus?: NameEvidenceStatus;
  screeningStatus?: "CLEAR" | "TAKEN" | "CONFLICT" | "UNVERIFIED" | "MANUAL REVIEW";
  researchRefs?: string[];
  model?: string;
  score?: number;
};

/** Image bytes supplied by the composer as a data payload (never a filename). */
export type ReferenceImage = { base64: string; mimeType: string };

/** Brief facts carried across turns until a brand build actually succeeds. */
export type PendingBrief = {
  industry: string;
  products: string;
  market: string;
  audience: string;
  vibe: BrandProfile["vibe"];
  description: string;
};

export type NamingIntakeState = {
  /** Original business brief preserved across intake turns. */
  brief?: string;
  questions: { id: string; question: string; why: string }[];
  answers: Record<string, string>;
  industry?: string;
  niche?: string;
  status: "awaiting-answers" | "complete";
  createdAt: string;
};

export type ChatSession = {
  id: string;
  title: string;
  customInstructions: string;
  messages: ChatMessage[];
  brands: ChatBrand[];
  activeBrandId?: string;
  /** Pending brainstormed names awaiting the user's selection. */
  nameCandidates?: NameCandidate[];
  /** Multi-turn brief memory — survives name changes and blocked builds. */
  pendingBrief?: PendingBrief;
  /** A chosen name awaiting the mandatory "THIS IS MY FINAL BRAND NAME" confirmation. */
  pendingName?: { name: string; verification: string; brief: PendingBrief };
  /** Dynamic naming intake answers collected before candidate generation. */
  namingIntake?: NamingIntakeState;
  createdAt: string;
  updatedAt: string;
};

export type ChatSummary = {
  id: string;
  title: string;
  brandCount: number;
  messageCount: number;
  updatedAt: string;
};

export type ChatAction =
  | "auto"
  | "greeting"
  | "general-chat"
  | "brand-consultation"
  | "brainstorm-names"
  | "brand-discovery"
  | "create-brand"
  | "create-brands"
  | "regenerate-logos"
  | "regenerate-logo"
  | "customize-logo"
  | "customize-asset"
  | "lock-logo"
  | "naming-new-round"
  | "naming-direction"
  | "reject-name"
  | "confirm-name"
  | "approve-logo-generation"
  | "approve-master-logo"
  | "approve-full-branding"
  | "retry-stage"
  | "social";

export type ChatTurnInput = {
  message: string;
  /** Rewind to this saved user message, replace it and replay from there. */
  editMessageId?: string;
  action?: ChatAction;
  /** Explicit logo count requested by the client, clamped to 1-10. */
  logoCount?: number;
  /** Optional explicit names for batch creation. */
  brandNames?: string[];
  /** Real image bytes from the composer, used to guide rendering. */
  referenceImage?: ReferenceImage;
  brandId?: string;
  logoId?: string;
  /** Click-to-edit target on any generated visual. */
  assetId?: string;
  assetKind?: "logo" | "collateral" | "post";
  assetEdit?: string;
  products?: string;
  market?: string;
  ratios?: AspectRatio[];
  audience?: string;
  facilities?: string;
  /**
   * Internal-only flag for legacy full-build tests. The HTTP route never
   * accepts it from a client; production always uses explicit approval stages.
   */
  fullBrandingAuthorized?: boolean;
};

export type ChatTurnResult = {
  chat: ChatSession;
  message: ChatMessage;
};
