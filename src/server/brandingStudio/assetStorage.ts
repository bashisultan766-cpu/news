/**
 * Backend asset storage for the Branding Studio.
 *
 * Generated images are real PNG/JPEG/WebP files under data/branding/assets,
 * written atomically and referenced by an opaque id. Kits are stored as JSON.
 * All paths are derived from server-side ids only — no client-controlled path
 * is ever joined to the data directory.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import { validateImageBytes } from "@/server/imageValidation";
import type { BrandKit, GeneratedAsset } from "@/lib/brandingStudio/types";

const MAX_ASSETS = 100;
const MAX_KITS = 60;

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

type AssetIndex = { schema: number; assets: GeneratedAsset[] };
type KitIndex = { schema: number; kits: BrandKit[] };

let assetCache: AssetIndex | null = null;
let kitCache: KitIndex | null = null;
let assetLoad: Promise<GeneratedAsset[]> | null = null;
let kitLoad: Promise<BrandKit[]> | null = null;
let persistent = true;
let overCap = false;
let writeChain: Promise<void> = Promise.resolve();

function dataDir(): string {
  const configured = env("BRANDING_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "branding");
}

function assetsDir(): string {
  return path.join(dataDir(), "assets");
}

function assetIndexFile(): string {
  return path.join(dataDir(), "assets.json");
}

function kitIndexFile(): string {
  return path.join(dataDir(), "kits.json");
}

function chatsFile(): string {
  return path.join(dataDir(), "chats.json");
}

function projectsFile(): string {
  return path.join(dataDir(), "projects.json");
}

/**
 * Pure reference collector. Any asset id mentioned by a chat or project is
 * considered referenced — prompts, versions, locked logos, cutouts and
 * projects all live in those records. Over-retention is preferable to silently
 * deleting the master logo a brand depends on.
 */
export function collectReferencedAssetIds(
  sources: readonly string[],
  index: readonly GeneratedAsset[] = [],
): Set<string> {
  const refs = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(/\basset_[A-Za-z0-9_-]{1,80}\b/g)) refs.add(match[0]);
  }
  for (const entry of index) {
    if (entry.cutoutFor) refs.add(entry.cutoutFor);
    if (entry.cutoutUrl) {
      const id = entry.cutoutUrl.split("/").filter(Boolean).pop();
      if (id) refs.add(id);
    }
  }
  return refs;
}

async function referencedAssets(index: readonly GeneratedAsset[]): Promise<Set<string>> {
  const sources: string[] = [];
  for (const file of [chatsFile(), projectsFile()]) {
    try {
      sources.push(await readFile(/* turbopackIgnore: true */ file, "utf8"));
    } catch {
      // Missing or unreadable store: keep existing assets rather than guessing.
    }
  }
  return collectReferencedAssetIds(sources, index);
}

function safeId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(id);
}

function parseIndex<T>(raw: string, key: "assets" | "kits"): T[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    if (row.schema !== 1 || !Array.isArray(row[key])) return [];
    return row[key].filter((entry): entry is T => Boolean(entry) && typeof entry === "object") as T[];
  } catch {
    return [];
  }
}

function isAsset(value: unknown): value is GeneratedAsset {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<GeneratedAsset>;
  const optionalText = (field: unknown, max: number) =>
    field === undefined || (typeof field === "string" && field.length <= max);
  return (
    typeof row.id === "string" &&
    safeId(row.id) &&
    typeof row.mime === "string" &&
    row.mime in MIME_EXT &&
    row.url === `/api/branding/assets/${row.id}` &&
    optionalText(row.prompt, 2000) &&
    optionalText(row.label, 120) &&
    (row.promptSource === undefined || row.promptSource === "gemini" || row.promptSource === "error") &&
    (row.agentTrace === undefined ||
      (Array.isArray(row.agentTrace) && row.agentTrace.length <= 12 && row.agentTrace.every((step) => typeof step === "string"))) &&
    optionalText(row.cutoutFor, 120) &&
    optionalText(row.cutoutUrl, 120) &&
    optionalText(row.checksum, 64) &&
    (row.kind === undefined ||
      row.kind === "logo" ||
      row.kind === "post" ||
      row.kind === "packaging" ||
      row.kind === "other")
  );
}

const KIT_ROLES = new Set(["Primary", "Secondary", "Accent", "Background", "Dark", "Highlight"]);
const KIT_HEX = /^#[0-9a-f]{6}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Reject stale or malformed kits from an old index before serving the gallery. */
function isKit(value: unknown): value is BrandKit {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || !safeId(value.id) || !isRecord(value.profile)) return false;
  if (!Array.isArray(value.taglines) || value.taglines.length === 0) return false;
  if (!Array.isArray(value.palette)) return false;
  for (const entry of value.palette) {
    if (!isRecord(entry)) return false;
    if (typeof entry.role !== "string" || !KIT_ROLES.has(entry.role)) return false;
    if (typeof entry.hex !== "string" || !KIT_HEX.test(entry.hex)) return false;
    if (typeof entry.usage !== "string") return false;
  }
  const fonts = value.fonts;
  return (
    isRecord(fonts) &&
    typeof fonts.heading === "string" &&
    typeof fonts.body === "string" &&
    typeof value.voice === "string"
  );
}

async function readAssets(): Promise<GeneratedAsset[]> {
  let entries: GeneratedAsset[] = [];
  try {
    const raw = await readFile(assetIndexFile(), "utf8");
    entries = parseIndex<GeneratedAsset>(raw, "assets").filter(isAsset);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") persistent = false;
  }
  return entries;
}

function loadAssets(): Promise<GeneratedAsset[]> {
  if (assetCache) return Promise.resolve(assetCache.assets);
  if (assetLoad) return assetLoad;
  // Single-flight: a concurrent gallery read and a save must not race a stale
  // disk snapshot over the freshly written cache.
  assetLoad = readAssets().then((entries) => {
    assetCache = { schema: 1, assets: entries };
    assetLoad = null;
    return entries;
  }).catch((error: unknown) => {
    assetLoad = null;
    throw error;
  });
  return assetLoad;
}

async function readKits(): Promise<BrandKit[]> {
  let entries: BrandKit[] = [];
  try {
    const raw = await readFile(kitIndexFile(), "utf8");
    entries = parseIndex<BrandKit>(raw, "kits").filter(isKit);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") persistent = false;
  }
  return entries.slice(0, MAX_KITS);
}

function loadKits(): Promise<BrandKit[]> {
  if (kitCache) return Promise.resolve(kitCache.kits);
  if (kitLoad) return kitLoad;
  kitLoad = readKits().then((entries) => {
    kitCache = { schema: 1, kits: entries };
    kitLoad = null;
    return entries;
  }).catch((error: unknown) => {
    kitLoad = null;
    throw error;
  });
  return kitLoad;
}

async function atomicWrite(file: string, body: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, body, "utf8");
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

export type AssetMetadata = {
  prompt?: string;
  label?: string;
  promptSource?: "gemini" | "error";
  agentTrace?: string[];
  cutoutFor?: string;
  width?: number;
  height?: number;
};

export type StoredAsset = {
  bytes: Uint8Array;
  mime: string;
  prompt?: string;
  label?: string;
  promptSource?: "gemini" | "error";
  agentTrace?: string[];
  cutoutFor?: string;
  cutoutUrl?: string;
  kind?: GeneratedAsset["kind"];
};

export async function saveAsset(
  bytes: Uint8Array,
  mime: string,
  kind: "logo" | "post" | "packaging" | "other" = "other",
  meta: AssetMetadata = {},
): Promise<GeneratedAsset> {
  const extension = MIME_EXT[mime.toLowerCase()];
  if (!extension) throw new Error(`Unsupported generated image mime: ${mime}`);
  if (bytes.length === 0) throw new Error("Cannot save an empty image.");
  // Generated bytes are untrusted too: verify the signature, declared MIME and
  // dimensions before anything touches the disk.
  const validated = validateImageBytes(bytes, mime, {
    maxBytes: 20_000_000,
    maxWidth: 10_000,
    maxHeight: 10_000,
    allowAnimated: false,
  });

  let asset: GeneratedAsset | undefined;
  const job = writeChain.then(async () => {
    const id = `asset_${randomUUID()}`;
    const file = path.join(assetsDir(), `${id}.${extension}`);
    await mkdir(assetsDir(), { recursive: true });
    const tempImage = `${file}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempImage, bytes);
      await rename(tempImage, file);
    } catch (error) {
      await unlink(tempImage).catch(() => undefined);
      throw error;
    }

    const index = await loadAssets();
    const entry: GeneratedAsset = {
      id,
      url: `/api/branding/assets/${id}`,
      mime,
      bytes: bytes.length,
      checksum: createHash("sha256").update(bytes).digest("hex"),
      createdAt: new Date().toISOString(),
      kind,
      ...(meta.prompt ? { prompt: meta.prompt.slice(0, 2000) } : {}),
      ...(meta.label ? { label: meta.label.slice(0, 120) } : {}),
      ...(meta.promptSource ? { promptSource: meta.promptSource } : {}),
      ...(meta.agentTrace?.length ? { agentTrace: meta.agentTrace.slice(0, 12).map((step) => step.slice(0, 80)) } : {}),
      ...(meta.cutoutFor ? { cutoutFor: meta.cutoutFor } : {}),
      ...(validated.width !== undefined ? { width: validated.width } : meta.width !== undefined ? { width: meta.width } : {}),
      ...(validated.height !== undefined ? { height: validated.height } : meta.height !== undefined ? { height: meta.height } : {}),
    };
    const next = [entry, ...index.filter((item) => item.id !== id)];
    // Reference-aware retention: never evict an asset still used by a chat,
    // project, locked logo, version or cutout. If everything is referenced the
    // index soft-caps and reports overCap instead of deleting live artwork.
    const refs = await referencedAssets(next);
    const kept: GeneratedAsset[] = [];
    let unreferencedBudget = MAX_ASSETS;
    for (const item of next) {
      if (refs.has(item.id)) kept.push(item);
      else if (unreferencedBudget > 0) {
        kept.push(item);
        unreferencedBudget -= 1;
      }
    }
    const evicted = next.filter((item) => !kept.some((keptItem) => keptItem.id === item.id));
    try {
      await atomicWrite(assetIndexFile(), JSON.stringify({ schema: 1, assets: kept }, null, 2));
      persistent = true;
    } catch {
      persistent = false;
      await unlink(file).catch(() => undefined);
      throw new Error("The generated image could not be indexed.");
    }
    assetCache = { schema: 1, assets: kept };
    overCap = kept.length > MAX_ASSETS;
    for (const old of evicted) {
      const oldExtension = MIME_EXT[old.mime];
      if (oldExtension) {
        await unlink(path.join(assetsDir(), `${old.id}.${oldExtension}`)).catch(() => undefined);
      }
    }
    asset = entry;
  });
  writeChain = job.catch(() => undefined);
  await job;
  if (!asset) throw new Error("The image could not be saved.");
  return asset;
}

/** Attach a derived transparent cutout to its source asset. */
export async function linkCutout(assetId: string, cutoutId: string): Promise<void> {
  if (!safeId(assetId) || !safeId(cutoutId)) return;
  const job = writeChain.then(async () => {
    const entries = await loadAssets();
    const index = entries.findIndex((entry) => entry.id === assetId);
    if (index < 0) return;
    entries[index] = {
      ...entries[index]!,
      cutoutUrl: `/api/branding/assets/${cutoutId}`,
    };
    await atomicWrite(assetIndexFile(), JSON.stringify({ schema: 1, assets: entries }, null, 2));
    assetCache = { schema: 1, assets: entries };
  });
  writeChain = job.catch(() => undefined);
  await job;
}

export async function getAsset(id: string): Promise<StoredAsset | null> {
  if (!safeId(id)) return null;
  const entries = await loadAssets();
  const entry = entries.find((asset) => asset.id === id);
  if (!entry) return null;
  const extension = MIME_EXT[entry.mime];
  if (!extension) return null;
  try {
    const bytes = await readFile(path.join(assetsDir(), `${id}.${extension}`));
    return {
      bytes: new Uint8Array(bytes),
      mime: entry.mime,
      ...(entry.prompt ? { prompt: entry.prompt } : {}),
      ...(entry.label ? { label: entry.label } : {}),
      ...(entry.promptSource ? { promptSource: entry.promptSource } : {}),
      ...(entry.agentTrace?.length ? { agentTrace: entry.agentTrace } : {}),
      ...(entry.cutoutFor ? { cutoutFor: entry.cutoutFor } : {}),
      ...(entry.cutoutUrl ? { cutoutUrl: entry.cutoutUrl } : {}),
      ...(entry.kind ? { kind: entry.kind } : {}),
    };
  } catch {
    return null;
  }
}

export async function listAssets(limit = 20): Promise<GeneratedAsset[]> {
  const entries = await loadAssets();
  const safe = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), MAX_ASSETS)) : 20;
  return entries.slice(0, safe);
}

export async function saveKit(kit: BrandKit): Promise<void> {
  if (!isKit(kit)) throw new Error("The brand kit is missing required extended fields.");
  const job = writeChain.then(async () => {
    const kits = await loadKits();
    const next = [kit, ...kits.filter((entry) => entry.id !== kit.id)].slice(0, MAX_KITS);
    try {
      await atomicWrite(kitIndexFile(), JSON.stringify({ schema: 1, kits: next }, null, 2));
      persistent = true;
    } catch {
      persistent = false;
      throw new Error("The brand kit could not be saved.");
    }
    kitCache = { schema: 1, kits: next };
  });
  writeChain = job.catch(() => undefined);
  await job;
}

export async function getKit(id: string): Promise<BrandKit | null> {
  if (!safeId(id)) return null;
  const kits = await loadKits();
  const found = kits.find((kit) => kit.id === id);
  return found && isKit(found) ? found : null;
}

export async function listKits(limit = 10): Promise<BrandKit[]> {
  const kits = await loadKits();
  const safe = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), MAX_KITS)) : 10;
  return kits.slice(0, safe);
}

export function storageStatus(): { persistent: boolean; count: number; overCap: boolean } {
  return { persistent, count: assetCache?.assets.length ?? 0, overCap };
}

/** Test helper: forget cached indexes so a new data directory is picked up. */
export function resetBrandingStore(): void {
  assetCache = null;
  kitCache = null;
  assetLoad = null;
  kitLoad = null;
  persistent = true;
  overCap = false;
  writeChain = Promise.resolve();
}
