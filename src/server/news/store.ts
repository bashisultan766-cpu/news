/**
 * Atomic persistence for News Revamp Agent sessions.
 *
 * Mirrors studioChat/store.ts exactly: an in-process write chain, a single
 * flight disk load, and temp-file → rename writes so a crash can never leave a
 * half-written chats.json. Only server-generated ids are used as keys.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  NewsChatMessage,
  NewsChatSession,
  NewsChatSummary,
  NewsResearchRun,
  NewsRevampTarget,
  RevampArticle,
} from "@/lib/news/types";
import { newsDataDir } from "./config";
import {
  isRecord,
  normalizeRevampArticle,
  normalizeRun,
  normalizeStories,
  normalizeStory,
} from "./normalize";

const MAX_CHATS = 20;
const MAX_MESSAGES = 120;
const MAX_RUNS = 24;
const MAX_REVAMPS = 6;
const CHAT_ID = /^news_[A-Za-z0-9_-]{1,64}$/;
const MESSAGE_ID = /^msg_[A-Za-z0-9_-]{1,80}$/;
const RUN_ID = /^run_[A-Za-z0-9_-]{1,80}$/;

type ChatFile = { schema: 1; chats: NewsChatSession[] };

let cache: NewsChatSession[] | null = null;
let loadInFlight: Promise<NewsChatSession[]> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

export function newsChatFile(): string {
  return path.join(newsDataDir(), "chats.json");
}

export function safeNewsChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID.test(value);
}

export function newNewsChatId(): string {
  return `news_${randomUUID()}`;
}

export function newNewsMessageId(): string {
  return `msg_${randomUUID()}`;
}

export function newNewsRunId(): string {
  return `run_${randomUUID()}`;
}

function iso(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function normalizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeTarget(value: unknown): NewsRevampTarget | undefined {
  if (!isRecord(value)) return undefined;
  const storyId = text(value.storyId, 80);
  const rank = Number(value.rank);
  const headline = text(value.headline, 400);
  if (!/^story_[A-Za-z0-9_-]{6,64}$/.test(storyId) || !Number.isInteger(rank) || rank < 1 || rank > 10) {
    return undefined;
  }
  return { storyId, rank, headline };
}

function normalizeMessage(value: unknown): NewsChatMessage | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 90);
  const at = iso(value.at);
  const role = value.role === "assistant" ? "assistant" : value.role === "user" ? "user" : null;
  if (!MESSAGE_ID.test(id) || !at || !role) return null;
  const content = text(value.content, 6000);
  if (!content.trim()) return null;
  const kind =
    value.kind === "research" || value.kind === "revamp" || value.kind === "error" || value.kind === "text"
      ? value.kind
      : undefined;
  const stories = kind === "research" ? normalizeStories(value.stories) : [];
  const runId = text(value.runId, 90);
  return {
    id,
    role,
    content,
    at,
    ...(kind ? { kind } : {}),
    ...(RUN_ID.test(runId) ? { runId } : {}),
    ...(stories.length ? { stories } : {}),
    revampTarget: normalizeTarget(value.revampTarget),
  };
}

function normalizeRevamps(value: unknown): RevampArticle[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeRevampArticle)
    .filter((article): article is RevampArticle => Boolean(article))
    .slice(0, MAX_REVAMPS);
}

function normalizeChat(value: unknown): NewsChatSession | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, 80);
  const createdAt = iso(value.createdAt);
  const updatedAt = iso(value.updatedAt);
  if (!CHAT_ID.test(id) || !createdAt || !updatedAt) return null;

  const messages = Array.isArray(value.messages)
    ? value.messages.map(normalizeMessage).filter((message): message is NewsChatMessage => Boolean(message)).slice(-MAX_MESSAGES)
    : [];
  const runs = Array.isArray(value.runs)
    ? value.runs.map(normalizeRun).filter((run): run is NewsResearchRun => Boolean(run)).slice(0, MAX_RUNS)
    : [];
  const latestStories = normalizeStories(value.latestStories);
  const fallbackStories = latestStories.length ? latestStories : runs[0]?.stories ?? [];

  const topic = text(value.topic, 240).trim();
  const subQueries = normalizeStringArray(value.subQueries, 4, 200);
  const seenStoryUrls = normalizeStringArray(value.seenStoryUrls, 500, 2048);

  return {
    id,
    title: text(value.title, 90).trim() || "News research",
    messages,
    runs,
    latestStories: fallbackStories,
    revamps: normalizeRevamps(value.revamps),
    category: text(value.category, 60) || "global",
    region: text(value.region, 20) || "wt-wt",
    ...(topic ? { topic } : {}),
    ...(subQueries.length ? { subQueries } : {}),
    ...(seenStoryUrls.length ? { seenStoryUrls } : {}),
    createdAt,
    updatedAt,
  };
}

type DiskChats = { ok: true; chats: NewsChatSession[] } | { ok: false };

async function readFromDiskResult(): Promise<DiskChats> {
  try {
    const raw = await readFile(newsChatFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schema !== 1 || !Array.isArray(parsed.chats)) return { ok: false };
    return {
      ok: true,
      chats: parsed.chats
        .map(normalizeChat)
        .filter((chat): chat is NewsChatSession => Boolean(chat))
        .slice(0, MAX_CHATS),
    };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code === "ENOENT") return { ok: true, chats: [] };
    persistent = false;
    return { ok: false };
  }
}

async function readFromDisk(): Promise<NewsChatSession[]> {
  const result = await readFromDiskResult();
  return result.ok ? result.chats : cache ?? [];
}

function load(): Promise<NewsChatSession[]> {
  if (cache) return Promise.resolve(cache);
  if (loadInFlight) return loadInFlight;
  loadInFlight = readFromDisk()
    .then((chats) => {
      cache = chats;
      loadInFlight = null;
      return chats;
    })
    .catch((error: unknown) => {
      loadInFlight = null;
      throw error;
    });
  return loadInFlight;
}

async function atomicWrite(chats: NewsChatSession[]): Promise<void> {
  const file = newsChatFile();
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify({ schema: 1, chats }, null, 2), "utf8");
    await rename(temp, file);
    persistent = true;
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    persistent = false;
    throw error;
  }
}

export function createNewsChat(category = "global", region = "wt-wt"): NewsChatSession {
  const at = new Date().toISOString();
  return {
    id: newNewsChatId(),
    title: "New research",
    messages: [],
    runs: [],
    latestStories: [],
    revamps: [],
    category,
    region,
    topic: "",
    subQueries: [],
    seenStoryUrls: [],
    createdAt: at,
    updatedAt: at,
  };
}

export async function listNewsChats(): Promise<NewsChatSummary[]> {
  const chats = await load();
  return chats
    .slice()
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .map((chat) => ({
      id: chat.id,
      title: chat.title,
      messageCount: chat.messages.length,
      storyCount: chat.latestStories.length,
      updatedAt: chat.updatedAt,
    }));
}

export async function getNewsChat(id: string): Promise<NewsChatSession | null> {
  if (!safeNewsChatId(id)) return null;
  const chats = await load();
  return chats.find((chat) => chat.id === id) ?? null;
}

/**
 * Re-read one session straight from disk, bypassing the process cache.
 *
 * A long-lived worker can serve a cached session that predates a save made by
 * another worker. Routes call this when a requested story or session is
 * missing from the cached copy, before rejecting the request.
 */
export async function reloadNewsChat(id: string): Promise<NewsChatSession | null> {
  if (!safeNewsChatId(id)) return null;
  let found: NewsChatSession | null = null;
  const job = writeChain.then(async () => {
    const result = await readFromDiskResult();
    if (!result.ok) {
      found = cache?.find((chat) => chat.id === id) ?? null;
      return;
    }
    cache = result.chats;
    found = result.chats.find((chat) => chat.id === id) ?? null;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return found;
}

export async function saveNewsChat(input: NewsChatSession): Promise<NewsChatSession | null> {
  const normalized = normalizeChat({
    ...input,
    updatedAt: new Date().toISOString(),
  });
  if (!normalized) throw new Error("Invalid news chat.");
  const job = writeChain.then(async () => {
    const chats = await load();
    const next = [normalized, ...chats.filter((chat) => chat.id !== normalized.id)].slice(0, MAX_CHATS);
    await atomicWrite(next);
    cache = next;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return normalized;
}

export async function createAndSaveNewsChat(category = "global", region = "wt-wt"): Promise<NewsChatSession | null> {
  return saveNewsChat(createNewsChat(category, region));
}

/**
 * Read-modify-write inside the write chain. The latest typed session is loaded
 * immediately before the updater runs, so a long research/revamp request cannot
 * clobber a message saved by another tab.
 */
export async function mutateNewsChat(
  id: string,
  updater: (current: NewsChatSession) => NewsChatSession | null,
): Promise<NewsChatSession | null> {
  if (!safeNewsChatId(id)) return null;
  let saved: NewsChatSession | null = null;
  const job = writeChain.then(async () => {
    const chats = await load();
    const index = chats.findIndex((chat) => chat.id === id);
    if (index < 0) return;
    const current = chats[index]!;
    const updated = updater(current);
    if (!updated) return;
    const normalized = normalizeChat({ ...updated, updatedAt: new Date().toISOString() });
    if (!normalized) return;
    const next = [normalized, ...chats.filter((chat) => chat.id !== id)].slice(0, MAX_CHATS);
    await atomicWrite(next);
    cache = next;
    saved = normalized;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return saved;
}

export async function appendNewsMessage(id: string, message: NewsChatMessage): Promise<NewsChatSession | null> {
  return mutateNewsChat(id, (current) => ({
    ...current,
    messages: [...current.messages, message].slice(-MAX_MESSAGES),
  }));
}

function rebuildSeenUrls(messages: readonly NewsChatMessage[]): string[] {
  const out: string[] = [];
  const push = (value: string | null | undefined) => {
    if (value && !out.includes(value)) out.push(value);
  };
  for (const message of messages) {
    if (message.kind !== "research") continue;
    for (const story of message.stories ?? []) {
      push(story.sourceUrl);
      for (const source of story.verification.sources) push(source.url);
    }
  }
  return out.slice(0, 500);
}

/** ChatGPT-style re-send: drop the chosen user message and everything after it. */
export async function truncateNewsChatFrom(id: string, messageId: string): Promise<NewsChatSession | null> {
  if (!safeNewsChatId(id)) return null;
  return mutateNewsChat(id, (current) => {
    const index = current.messages.findIndex(
      (message) => message.id === messageId && message.role === "user",
    );
    if (index < 0) return current;

    const removed = current.messages.slice(index);
    const cutoff = current.messages[index]!.at;
    const runIds = new Set(removed.map((message) => message.runId).filter(Boolean));
    const storyIds = new Set(
      removed.map((message) => message.revampTarget?.storyId).filter(Boolean),
    );
    const messages = current.messages.slice(0, index);
    const runs = current.runs.filter(
      (run) => !runIds.has(run.id) && run.createdAt < cutoff,
    );
    const lastResearch = [...messages].reverse().find((message) => message.kind === "research");

    return {
      ...current,
      messages,
      runs,
      revamps: current.revamps.filter(
        (article) => !storyIds.has(article.storyId) && article.createdAt < cutoff,
      ),
      latestStories: lastResearch?.stories ?? runs[0]?.stories ?? [],
      seenStoryUrls: rebuildSeenUrls(messages),
    };
  });
}

export async function addNewsRevamp(id: string, article: RevampArticle): Promise<NewsChatSession | null> {
  return mutateNewsChat(id, (current) => ({
    ...current,
    revamps: [article, ...current.revamps.filter((item) => item.id !== article.id)].slice(0, MAX_REVAMPS),
  }));
}

/** Rename a session title from the newsroom rail. */
export async function renameNewsChat(id: string, title: string): Promise<NewsChatSession | null> {
  const clean = text(title, 90).trim();
  if (!clean) return null;
  return mutateNewsChat(id, (current) => ({ ...current, title: clean }));
}

/** Delete a session from the newsroom rail. */
export async function deleteNewsChat(id: string): Promise<boolean> {
  if (!safeNewsChatId(id)) return false;
  let removed = false;
  const job = writeChain.then(async () => {
    const chats = await load();
    const next = chats.filter((chat) => chat.id !== id);
    if (next.length === chats.length) return;
    await atomicWrite(next);
    cache = next;
    removed = true;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return removed;
}

export function newsChatStorageStatus(): { persistent: boolean; chats: number } {
  return { persistent, chats: cache?.length ?? 0 };
}

/** Test helper only. */
export function resetNewsChatStore(): void {
  cache = null;
  loadInFlight = null;
  writeChain = Promise.resolve();
  persistent = true;
}
