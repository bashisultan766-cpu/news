/**
 * Persisted Branding Studio projects.
 *
 * A single atomic JSON file (`data/branding/projects.json`, overridable with
 * BRANDING_DATA_DIR) holds at most 20 schema-3 projects. Ids are allow-listed;
 * no client-supplied value is ever used as a filesystem path.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Project } from "@/lib/brandingStudio/types";
import { env } from "@/server/env";

const SCHEMA = 3;
const MAX_PROJECTS = 20;
const PROJECT_ID = /^proj_[A-Za-z0-9_-]{1,64}$/;

type ProjectFile = { schema: number; projects: Project[] };

let cache: Project[] | null = null;
let loadInFlight: Promise<Project[]> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

function dataDir(): string {
  const configured = env("BRANDING_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "branding");
}

export function projectFile(): string {
  return path.join(dataDir(), "projects.json");
}

export function safeProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isProject(value: unknown): value is Project {
  if (!isRecord(value)) return false;
  return (
    safeProjectId(value.id) &&
    value.schema === SCHEMA &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    isRecord(value.profile) &&
    Array.isArray(value.logos) &&
    Array.isArray(value.packaging) &&
    Array.isArray(value.posts)
  );
}

async function readFromDisk(): Promise<Project[]> {
  try {
    const raw = await readFile(projectFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schema !== SCHEMA || !Array.isArray(parsed.projects)) return [];
    return parsed.projects.filter(isProject).slice(0, MAX_PROJECTS);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";
    if (code !== "ENOENT") persistent = false;
    return cache ?? [];
  }
}

function load(): Promise<Project[]> {
  if (cache) return Promise.resolve(cache);
  if (loadInFlight) return loadInFlight;
  loadInFlight = readFromDisk().then((projects) => {
    cache = projects;
    loadInFlight = null;
    return projects;
  }).catch((error: unknown) => {
    loadInFlight = null;
    throw error;
  });
  return loadInFlight;
}

async function atomicWrite(projects: Project[]): Promise<void> {
  const file = projectFile();
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify({ schema: SCHEMA, projects }, null, 2), "utf8");
    await rename(temp, file);
    persistent = true;
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    persistent = false;
    throw error;
  }
}

export async function getProject(id: string): Promise<Project | null> {
  if (!safeProjectId(id)) return null;
  const projects = await load();
  return projects.find((project) => project.id === id) ?? null;
}

export async function listProjects(limit = 20): Promise<Project[]> {
  const projects = await load();
  const safe = Number.isFinite(limit) ? Math.max(1, Math.min(Math.floor(limit), MAX_PROJECTS)) : 20;
  return projects.slice(0, safe);
}

/** Upsert one project. The server owns `schema` and `updatedAt`. */
export async function saveProject(input: Project): Promise<Project> {
  if (!safeProjectId(input.id)) throw new Error("Invalid project id.");
  const saved: Project = { ...input, schema: SCHEMA, updatedAt: new Date().toISOString() };

  const job = writeChain.then(async () => {
    const projects = await load();
    const next = [saved, ...projects.filter((project) => project.id !== saved.id)].slice(0, MAX_PROJECTS);
    await atomicWrite(next);
    cache = next;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return saved;
}

export function projectStorageStatus(): { persistent: boolean; count: number } {
  return { persistent, count: cache?.length ?? 0 };
}

/** Test helper: forget the cache so a new data directory is picked up. */
export function resetProjectStore(): void {
  cache = null;
  loadInFlight = null;
  writeChain = Promise.resolve();
  persistent = true;
}
