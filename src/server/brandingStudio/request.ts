/** Whitelist validation for Branding Studio request bodies (untrusted input). */

import {
  ASPECT_RATIOS,
  BRAND_VIBES,
  PACKAGING_KINDS,
  POST_TYPES,
  STUDIO_STEPS,
  type AspectRatio,
  type BrandKit,
  type BrandProfile,
  type GeneratedAsset,
  type KitShapes,
  type KitStrategy,
  type LogoConceptId,
  type LogoVersion,
  type PackagingItem,
  type PackagingKind,
  type PaletteColor,
  type PaletteRole,
  type PostType,
  type Project,
  type SocialPost,
} from "@/lib/brandingStudio/types";
import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import { isRecord, oneOf, stringList, text } from "@/server/validate";
import { parseGoogleFont } from "./brandKit";

const ROLES: PaletteRole[] = ["Primary", "Secondary", "Accent", "Background", "Dark", "Highlight"];
const HEX = /^#[0-9a-f]{6}$/i;
const ASSET_ID = /^asset_[A-Za-z0-9_-]{1,64}$/;
const KIT_ID = /^kit_[A-Za-z0-9_-]{1,80}$/;
const PROJECT_ID = /^proj_[A-Za-z0-9_-]{1,64}$/;
const LOGO_CONCEPT_IDS: readonly LogoConceptId[] = [
  "icon", "wordmark", "monogram", "emblem", "abstract", "stamp",
];

export function parseProfile(value: unknown): BrandProfile {
  const input = isRecord(value) ? value : {};
  return {
    name: text(input.name, "", 80),
    industry: text(input.industry, "", 120),
    audience: text(input.audience, "", 200),
    vibe: oneOf(input.vibe, BRAND_VIBES, "Minimalist"),
    colors: text(input.colors, "", 200),
    description: text(input.description, "", 2000),
  };
}

export function validProfile(profile: BrandProfile): boolean {
  return profile.name.length >= 2 && profile.description.length >= 10;
}

function parsePalette(value: unknown): PaletteColor[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<PaletteRole>();
  const palette: PaletteColor[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const role = item.role as PaletteRole;
    const hex = text(item.hex, "", 10);
    const usage = text(item.usage, "", 180);
    if (!ROLES.includes(role) || seen.has(role) || !HEX.test(hex) || !usage) continue;
    seen.add(role);
    palette.push({ role, hex: hex.toUpperCase(), name: text(item.name, "", 40), usage });
  }
  return palette.slice(0, 6);
}

function parseStrategy(value: unknown): KitStrategy | undefined {
  if (!isRecord(value)) return undefined;
  const positioning = text(value.positioning, "", 320);
  const story = text(value.story, "", 1000);
  const audience = text(value.audience, "", 400);
  const pillars = stringList(value.pillars, 6).map((item) => item.slice(0, 80));
  if (!positioning || !story || !audience || pillars.length < 3) return undefined;
  return { positioning, story, audience, pillars };
}

function parseShapes(value: unknown): KitShapes | undefined {
  if (!isRecord(value)) return undefined;
  const motif = text(value.motif, "", 200);
  const geometry = text(value.geometry, "", 200);
  const corners = text(value.corners, "", 200);
  const pattern = text(value.pattern, "", 200);
  const usage = text(value.usage, "", 400);
  if (!motif || !geometry || !corners || !pattern || !usage) return undefined;
  return { motif, geometry, corners, pattern, usage };
}

export function parseKit(value: unknown): BrandKit | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, "", 120);
  if (!KIT_ID.test(id)) return null;

  const taglines = stringList(value.taglines, 5).map((item) => item.slice(0, 120));
  const palette = parsePalette(value.palette);
  const fonts = isRecord(value.fonts) ? value.fonts : {};
  const display = parseGoogleFont(fonts.display) ?? "";
  const heading = parseGoogleFont(fonts.heading) ?? "";
  const body = parseGoogleFont(fonts.body) ?? "";
  const voice = text(value.voice, "", 1400);
  if (taglines.length < 5 || palette.length < 5 || !display || !heading || !body || !voice) return null;

  const strategy = parseStrategy(value.strategy);
  const shapes = parseShapes(value.shapes);
  return {
    id,
    profile: parseProfile(value.profile),
    taglines,
    palette,
    fonts: { display, heading, body, note: text(fonts.note, "", 200) },
    voice,
    ...(strategy ? { strategy } : {}),
    ...(shapes ? { shapes } : {}),
    model: text(value.model, "", 80),
    createdAt: text(value.createdAt, "", 40),
  };
}

export function parsePackagingKind(value: unknown): PackagingKind {
  return oneOf(value, PACKAGING_KINDS, "box");
}

export function parseLogoConcept(value: unknown): LogoConceptId | null {
  return typeof value === "string" && (LOGO_CONCEPT_IDS as readonly string[]).includes(value)
    ? (value as LogoConceptId)
    : null;
}

export function parsePostType(value: unknown): PostType {
  return oneOf(value, POST_TYPES, POST_TYPES[0]);
}

/** Sensible defaults for the six supported post types. */
export function aspectRatioForPost(postType: PostType): AspectRatio {
  if (postType === "Instagram Story / Reel Cover") return "9:16";
  if (postType === "Brand Cover / Web Banner") return "16:9";
  return "1:1";
}

/** Client input wins; unrecognised values fall back to a per-type default. */
export function parseAspectRatio(value: unknown, postType?: PostType): AspectRatio {
  if (typeof value === "string" && (ASPECT_RATIOS as readonly string[]).includes(value)) {
    return value as AspectRatio;
  }
  return postType ? aspectRatioForPost(postType) : "1:1";
}

export function validAssetId(value: unknown): string | null {
  const id = text(value, "", 120);
  return ASSET_ID.test(id) ? id : null;
}

/** Logo versions use `proj_`/`ver_` ids, not asset ids. */
export function validVersionId(value: unknown): string | null {
  const id = text(value, "", 100);
  return /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null;
}

function parseAsset(value: unknown): GeneratedAsset | null {
  if (!isRecord(value)) return null;
  const id = validAssetId(value.id);
  if (!id || value.url !== `/api/branding/assets/${id}`) return null;
  if (typeof value.bytes !== "number" || !Number.isFinite(value.bytes)) return null;
  const kindRaw = value.kind;
  const kind =
    typeof kindRaw === "string" && ["logo", "post", "packaging", "other"].includes(kindRaw)
      ? (kindRaw as GeneratedAsset["kind"])
      : undefined;
  return {
    id,
    url: `/api/branding/assets/${id}`,
    mime: oneOf(value.mime, ["image/png", "image/jpeg", "image/webp"] as const, "image/png"),
    bytes: Math.max(0, Math.floor(value.bytes)),
    createdAt: text(value.createdAt, "", 40),
    ...(kind ? { kind } : {}),
    ...(typeof value.width === "number" ? { width: Math.floor(value.width) } : {}),
    ...(typeof value.height === "number" ? { height: Math.floor(value.height) } : {}),
    ...(typeof value.label === "string" ? { label: text(value.label, "", 120) } : {}),
    ...(typeof value.prompt === "string" ? { prompt: text(value.prompt, "", 2000) } : {}),
    ...(value.promptSource === "gemini" || value.promptSource === "error"
      ? { promptSource: value.promptSource }
      : {}),
    ...(Array.isArray(value.agentTrace)
      ? { agentTrace: stringList(value.agentTrace, 12).map((step) => step.slice(0, 80)) }
      : {}),
    ...(typeof value.cutoutFor === "string" ? { cutoutFor: text(value.cutoutFor, "", 120) } : {}),
    ...(typeof value.cutoutUrl === "string" ? { cutoutUrl: text(value.cutoutUrl, "", 120) } : {}),
  };
}

function parseNameSuggestions(value: unknown): { name: string; rationale: string }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const output: { name: string; rationale: string }[] = [];
  for (const item of value.slice(0, 30)) {
    if (typeof item === "string") {
      const name = text(item, "", 80);
      if (name) output.push({ name, rationale: "" });
    } else if (isRecord(item)) {
      const name = text(item.name, "", 80);
      if (name) output.push({ name, rationale: text(item.rationale, "", 300) });
    }
  }
  return output;
}

function parseVersion(value: number | undefined, fallback: number): number {
  const raw = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(999, Math.floor(raw)));
}

function parseLogoVersion(value: unknown): LogoVersion | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, "", 100);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const concept = parseLogoConcept(value.concept);
  if (!concept) return null;
  const parentId = validVersionId(value.parentId);
  return {
    id,
    ...(parentId ? { parentId } : {}),
    version: parseVersion(value.version as number | undefined, 1),
    concept,
    label: text(value.label, "", 120),
    prompt: text(value.prompt, "", 4000),
    asset: parseAsset(value.asset),
    status: oneOf(value.status, ["ok", "error"] as const, "error"),
    ...(typeof value.note === "string" ? { note: text(value.note, "", 600) } : {}),
    ...(isRecord(value.engineeredPrompt)
      ? { engineeredPrompt: sanitizeReportValue(value.engineeredPrompt, 0) as never }
      : {}),
    ...(isRecord(value.critique) ? { critique: sanitizeReportValue(value.critique, 0) as never } : {}),
    ...(value.promptSource === "gemini" || value.promptSource === "error" ? { promptSource: value.promptSource } : {}),
    ...(Array.isArray(value.agentTrace) ? { agentTrace: stringList(value.agentTrace, 12) } : {}),
    createdAt: text(value.createdAt, "", 40),
  };
}

function parsePackagingItem(value: unknown): PackagingItem | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, "", 100);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  return {
    id,
    kind: parsePackagingKind(value.kind),
    label: text(value.label, "", 120),
    prompt: text(value.prompt, "", 4000),
    rationale: text(value.rationale, "", 1000),
    asset: parseAsset(value.asset),
    status: oneOf(value.status, ["ok", "error"] as const, "error"),
    ...(typeof value.note === "string" ? { note: text(value.note, "", 600) } : {}),
    ...(value.promptSource === "gemini" || value.promptSource === "error" ? { promptSource: value.promptSource } : {}),
    ...(Array.isArray(value.agentTrace) ? { agentTrace: stringList(value.agentTrace, 12) } : {}),
    createdAt: text(value.createdAt, "", 40),
  };
}

function parseSocialPost(value: unknown): SocialPost | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, "", 100);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return null;
  const kitId = text(value.kitId, "", 120);
  if (!KIT_ID.test(kitId)) return null;
  return {
    id,
    kitId,
    asset: parseAsset(value.asset),
    caption: text(value.caption, "", 2000),
    hashtags: stringList(value.hashtags, 12),
    prompt: text(value.prompt, "", 4000),
    postType: parsePostType(value.postType),
    aspectRatio: parseAspectRatio(value.aspectRatio, parsePostType(value.postType)),
    model: text(value.model, "", 80),
    status: oneOf(value.status, ["ok", "error"] as const, "error"),
    ...(typeof value.note === "string" ? { note: text(value.note, "", 600) } : {}),
    ...(value.promptSource === "gemini" || value.promptSource === "error" ? { promptSource: value.promptSource } : {}),
    ...(Array.isArray(value.agentTrace) ? { agentTrace: stringList(value.agentTrace, 12) } : {}),
    createdAt: text(value.createdAt, "", 40),
  };
}

function parseArray<T>(value: unknown, parser: (item: unknown) => T | null, limit: number): T[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) return null;
  const output: T[] = [];
  for (const item of value) {
    const parsed = parser(item);
    if (!parsed) return null;
    output.push(parsed);
  }
  return output;
}

/**
 * Persisted check reports are untrusted on PUT. Strip dangerous keys, bound
 * sizes and drop any URL that is not a safe external http(s) link, so a crafted
 * project cannot persist a `javascript:` href into the availability panel.
 */
function sanitizeReportValue(value: unknown, depth: number): unknown {
  if (depth > 10) return undefined;
  if (typeof value === "string") return value.slice(0, 2000);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) {
    return value
      .slice(0, 100)
      .map((item) => sanitizeReportValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }
  if (!isRecord(value)) return undefined;

  const output: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(value).slice(0, 100)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    const clean = sanitizeReportValue(raw, depth + 1);
    if (clean === undefined) continue;
    if ((key === "url" || key === "registrarUrl") && typeof clean === "string" && !isSafeExternalUrl(clean)) {
      // Drop the whole row: an evidence item without a safe link is unusable.
      return undefined;
    }
    output[key] = clean;
  }
  return output;
}

/** Full allow-list for PUT /api/branding/project. Unknown keys are dropped. */
export function parseProject(value: unknown): Project | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, "", 100);
  if (!PROJECT_ID.test(id) || (value.schema !== 3 && value.schema !== 4)) return null;
  const createdAt = text(value.createdAt, "", 40);
  const updatedAt = text(value.updatedAt, "", 40);
  if (!createdAt || !updatedAt) return null;
  const profile = parseProfile(value.profile);
  const logos = parseArray(value.logos, parseLogoVersion, 60);
  const packaging = parseArray(value.packaging, parsePackagingItem, 60);
  const posts = parseArray(value.posts, parseSocialPost, 100);
  if (!logos || !packaging || !posts) return null;
  const activeLogoId = validVersionId(value.activeLogoId);
  const kit = parseKit(value.kit);
  const report = isRecord(value.report)
    ? (sanitizeReportValue(value.report, 0) as Record<string, unknown> | undefined)
    : undefined;
  const dossier = isRecord(value.dossier)
    ? (sanitizeReportValue(value.dossier, 0) as never)
    : undefined;
  const agencyKit = isRecord(value.agencyKit)
    ? (sanitizeReportValue(value.agencyKit, 0) as never)
    : undefined;
  const nameCheckOverride = isRecord(value.nameCheckOverride)
    ? {
        name: text(value.nameCheckOverride.name, "", 80),
        verdict: text(value.nameCheckOverride.verdict, "", 40),
        at: text(value.nameCheckOverride.at, "", 40),
      }
    : undefined;

  return {
    id,
    schema: 4,
    createdAt,
    updatedAt,
    step: oneOf(value.step, STUDIO_STEPS, "intake"),
    lockedName: typeof value.lockedName === "string" ? text(value.lockedName, "", 80) || null : null,
    mode: oneOf(value.mode, ["own", "discover", ""] as const, ""),
    description: text(value.description, "", 2000),
    profile,
    ...(typeof value.reportId === "string" ? { reportId: text(value.reportId, "", 120) } : {}),
    ...(report ? { report } : {}),
    ...(parseNameSuggestions(value.suggestions) ? { suggestions: parseNameSuggestions(value.suggestions) } : {}),
    ...(parseNameSuggestions(value.candidates) ? { candidates: parseNameSuggestions(value.candidates) } : {}),
    ...(kit ? { kit } : {}),
    ...(dossier ? { dossier } : {}),
    ...(agencyKit ? { agencyKit } : {}),
    ...(nameCheckOverride ? { nameCheckOverride } : {}),
    ...(value.varietyCount === 3 || value.varietyCount === 4 ? { varietyCount: value.varietyCount } : {}),
    ...(typeof value.designStyle === "string" ? { designStyle: text(value.designStyle, "", 60) } : {}),
    ...(typeof value.imageSteps === "number" && value.imageSteps >= 4 && value.imageSteps <= 8
      ? { imageSteps: Math.floor(value.imageSteps) }
      : {}),
    logos,
    ...(activeLogoId ? { activeLogoId } : {}),
    packaging,
    posts,
  };
}
