/**
 * Dedicated asset index for the News Revamp Agent.
 *
 * Kept separate from branding assetStorage so a burst of generated article
 * visuals can never evict a user's logos or campaign posts. Same atomic
 * temp-file → rename pattern; opaque server ids only.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { newsDataDir } from "./config";

const MAX_ASSETS = 240;
const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export type NewsAssetRole = "cover" | "inline";

export type NewsAsset = {
  id: string;
  url: string;
  mime: string;
  bytes: number;
  createdAt: string;
  role: NewsAssetRole;
  storyId?: string;
  prompt?: string;
  label?: string;
  alt?: string;
};

export type NewsAssetMetadata = {
  role: NewsAssetRole;
  storyId?: string;
  prompt?: string;
  label?: string;
  alt?: string;
};

type AssetIndex = { schema: 1; assets: NewsAsset[] };

let cache: AssetIndex | null = null;
let loadInFlight: Promise<NewsAsset[]> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

function assetsDir(): string {
  return path.join(newsDataDir(), "assets");
}

function indexFile(): string {
  return path.join(newsDataDir(), "assets.json");
}

function safeId(value: string): boolean {
  return /^asset_[A-Za-z0-9_-]{1,80}$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAsset(value: unknown): value is NewsAsset {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    safeId(value.id) &&
    typeof value.mime === "string" &&
    value.mime in MIME_EXT &&
    typeof value.url === "string" &&
    value.url === `/api/news/assets/${value.id}` &&
    Number.isFinite(Number(value.bytes)) &&
    typeof value.createdAt === "string" &&
    (value.role === "cover" || value.role === "inline") &&
    (value.storyId === undefined || typeof value.storyId === "string") &&
    (value.prompt === undefined || typeof value.prompt === "string") &&
    (value.label === undefined || typeof value.label === "string") &&
    (value.alt === undefined || typeof value.alt === "string")
  );
}

async function readAssets(): Promise<NewsAsset[]> {
  let entries: NewsAsset[] = [];
  try {
    const raw = await readFile(indexFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && parsed.schema === 1 && Array.isArray(parsed.assets)) {
      entries = parsed.assets.filter(isAsset);
    }
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") persistent = false;
  }
  return entries.slice(0, MAX_ASSETS);
}

function loadAssets(): Promise<NewsAsset[]> {
  if (cache) return Promise.resolve(cache.assets);
  if (loadInFlight) return loadInFlight;
  loadInFlight = readAssets()
    .then((entries) => {
      cache = { schema: 1, assets: entries };
      loadInFlight = null;
      return entries;
    })
    .catch((error: unknown) => {
      loadInFlight = null;
      throw error;
    });
  return loadInFlight;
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

export async function saveNewsAsset(
  bytes: Uint8Array,
  mime: string,
  meta: NewsAssetMetadata,
): Promise<NewsAsset> {
  const extension = MIME_EXT[mime.toLowerCase()];
  if (!extension) throw new Error(`Unsupported generated image mime: ${mime}`);
  if (bytes.length === 0) throw new Error("Cannot save an empty image.");

  let asset: NewsAsset | undefined;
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
    const entry: NewsAsset = {
      id,
      url: `/api/news/assets/${id}`,
      mime,
      bytes: bytes.length,
      createdAt: new Date().toISOString(),
      role: meta.role,
      ...(meta.storyId ? { storyId: meta.storyId.slice(0, 80) } : {}),
      ...(meta.prompt ? { prompt: meta.prompt.slice(0, 4000) } : {}),
      ...(meta.label ? { label: meta.label.slice(0, 160) } : {}),
      ...(meta.alt ? { alt: meta.alt.slice(0, 500) } : {}),
    };
    const next = [entry, ...index.filter((item) => item.id !== id)].slice(0, MAX_ASSETS);
    const evicted = index.filter((item) => !next.some((kept) => kept.id === item.id));
    try {
      await atomicWrite(indexFile(), JSON.stringify({ schema: 1, assets: next }, null, 2));
      persistent = true;
    } catch {
      persistent = false;
      await unlink(file).catch(() => undefined);
      throw new Error("The generated image could not be indexed.");
    }
    cache = { schema: 1, assets: next };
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

export async function getNewsAsset(id: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!safeId(id)) return null;
  const assets = await loadAssets();
  const entry = assets.find((item) => item.id === id);
  if (!entry) return null;
  const extension = MIME_EXT[entry.mime];
  if (!extension) return null;
  try {
    const bytes = await readFile(path.join(assetsDir(), `${entry.id}.${extension}`));
    return { bytes: new Uint8Array(bytes), mime: entry.mime };
  } catch {
    return null;
  }
}

export function newsAssetStorageStatus(): { persistent: boolean; count: number } {
  return { persistent, count: cache?.assets.length ?? 0 };
}

/** Test helper only. */
export function resetNewsAssetStore(): void {
  cache = null;
  loadInFlight = null;
  writeChain = Promise.resolve();
  persistent = true;
}
