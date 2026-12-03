/**
 * Small file-backed TTL cache shared by the branding research bridge.
 *
 * The FastAPI engine keeps its own in-memory cache; this layer avoids even a
 * round trip for repeated name, competitor and presence checks across server
 * restarts. Writes are atomic (temp file → rename) and never block a request
 * on cache failure.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { researchCacheDir } from "./config";

type CacheEntry<T> = { at: number; value: T };

function filePath(namespace: string, key: string): string {
  const safeNamespace = namespace.replace(/[^a-z0-9_-]/gi, "_").slice(0, 60) || "shared";
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return path.join(researchCacheDir(), `${safeNamespace}-${digest}.json`);
}

export async function cacheRead<T>(namespace: string, key: string, ttlMs: number): Promise<T | null> {
  try {
    const raw = await readFile(filePath(namespace, key), "utf8");
    const entry = JSON.parse(raw) as CacheEntry<T>;
    if (typeof entry?.at === "number" && Date.now() - entry.at <= ttlMs && entry.value !== undefined) {
      return entry.value;
    }
  } catch {
    // A missing or corrupt entry is a cache miss.
  }
  return null;
}

export async function cacheWrite<T>(namespace: string, key: string, value: T): Promise<void> {
  const file = filePath(namespace, key);
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temp, JSON.stringify({ at: Date.now(), value } satisfies CacheEntry<T>), "utf8");
    await rename(temp, file);
  } catch {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

export async function cached<T>(
  namespace: string,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const hit = await cacheRead<T>(namespace, key, ttlMs);
  if (hit !== null) return hit;
  const value = await loader();
  await cacheWrite(namespace, key, value);
  return value;
}
