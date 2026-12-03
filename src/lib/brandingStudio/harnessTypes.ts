/** Client-safe contracts for the live Gemini brand harness. No env, no Node. */

import type {
  AspectRatio,
  BrandKit,
  BrandProfile,
  LogoConceptId,
  PackagingKind,
  PostType,
} from "./types";

export const AGENT_TRACE = ["Research", "Designer", "Architect", "Critic", "FLUX"] as const;

export const DESIGN_MASTER_STYLES = [
  "Swiss Minimalist",
  "Luxury Editorial",
  "Bold Athletic / Sportswear",
  "Vibrant Consumer / Telecom",
  "Modern Tech / SaaS",
] as const;
export type DesignMasterStyle = (typeof DESIGN_MASTER_STYLES)[number];

export const QUALITY_STEPS = [4, 5, 6, 7, 8] as const;
export type QualitySteps = (typeof QUALITY_STEPS)[number];

export function qualitySteps(value: unknown, fallback: QualitySteps = 6): QualitySteps {
  const parsed = Number(value);
  return QUALITY_STEPS.includes(parsed as QualitySteps) ? (parsed as QualitySteps) : fallback;
}

export const STYLE_DIRECTIVES: Record<DesignMasterStyle, string> = {
  "Swiss Minimalist": "Ultra-clean geometry, grid discipline, crisp negative space, restrained 1-2 colour palette, grotesk sans serif, exact alignment, no decoration.",
  "Luxury Editorial": "Refined serif or high-contrast monogram, generous whitespace, matte deep surfaces with subtle metallic accent, restrained elegance, editorial spacing.",
  "Bold Athletic / Sportswear": "Sharp kinetic angles, aggressive diagonal motion, high-energy contrast, bold condensed sans, speed-lines, sport-performance intensity.",
  "Vibrant Consumer / Telecom": "Bold colour blocking, signature brand shapes, confident geometric mass, friendly consumer energy, clear shelf impact.",
  "Modern Tech / SaaS": "Abstract precision mark, modular geometry, sleek dark/light surfaces, restrained glow-free accents, technical clarity.",
};

export type ArchitectTarget =
  | { kind: "logo"; concept: LogoConceptId }
  | { kind: "packaging"; packagingKind: PackagingKind; variety: number }
  | { kind: "post"; postType: PostType; aspectRatio: AspectRatio; variety: number };

export type ResearchDossier = {
  id: string;
  profile: BrandProfile;
  category: string;
  audienceInsights: string[];
  keywordThemes: string[];
  visualSignals: string[];
  competitorNames: string[];
  positioningGaps: string[];
  symbolStory: string;
  caveat: string;
  model: string;
  createdAt: string;
  /** Provenance for each research insight, required by the harness audit. */
  sources?: { source: "live-grounded" | "model-derived"; insight: string }[];
};

export type MarketResearchDossier = {
  id: string;
  brandName: string;
  industry: string;
  products: string;
  market: string;
  competitorLandscape: { name: string; positioning: string; source: "live-web" | "inferred"; url?: string }[];
  visualTrends: { trend: string; source: "live-web" | "inferred" }[];
  clichesToAvoid: { cliche: string; source: "live-web" | "inferred" }[];
  differentiation: string;
  audience: string;
  caveat: string;
  createdAt: string;
};

export type AgencyBrandKit = {
  kit: BrandKit;
  dossierId: string;
  rationale: { palette: string; fonts: string; shapes: string; voice: string };
  model: string;
  /** Extended DNA produced by the 2026 Identity Architect. */
  dna?: import("./studioTypes").BrandDNA;
};

export type EngineeredPrompt = {
  id: string;
  target: ArchitectTarget;
  prompt: string;
  model: string;
  createdAt: string;
};

export type CritiqueIssue = {
  code: "brand-name" | "palette" | "logo-lockup" | "gibberish" | "length" | "composition" | "craft";
  detail: string;
};

export type CritiqueVerdict = {
  prompt: string;
  passed: boolean;
  issues: CritiqueIssue[];
  revisions: 0 | 1;
  model: string;
};

export type HarnessEvent =
  | { type: "stage"; stage: string; message: string }
  | { type: "progress"; percent: number; label: string; completedLogos: number; totalLogos: number; done?: number; total?: number; active?: number; failed?: number; approved?: number; brandId?: string }
  | { type: "trace"; stage: string; label: string; status: "running" | "done" | "success" | "error" | "failed" | "revision" | "retrying" | "warning" | "pending" | "approved"; detail?: string; brandId?: string }
  | { type: "chat_ack"; message: string }
  | { type: "brand_dna"; brand: unknown }
  | { type: "logo_ready"; brandId: string; logo: unknown; index: number; total: number }
  | { type: "logo_failed"; brandId: string; logoId: string; index: number; total: number; message: string; technique?: string; label?: string; conceptName?: string }
  | { type: "collateral_ready"; brandId: string; collateral: unknown; index: number; total: number }
  | { type: "collateral_failed"; brandId: string; assetId: string; index: number; total: number; message: string; kind?: string; label?: string; conceptName?: string }
  | { type: "asset_updated"; brandId: string; kind: "logo" | "collateral" | "post"; asset: unknown; version: unknown }
  | { type: "workflow"; brandId: string; workflow: unknown; message: string }
  | { type: "complete"; message: string; brandId?: string }
  | { type: "error"; message: string }
  | { type: "done" };

export type MasterSelection = {
  logos?: boolean;
  packaging?: PackagingKind[];
  posts?: { postType: PostType; aspectRatio: AspectRatio }[];
  varietyCount?: 3 | 4;
};
