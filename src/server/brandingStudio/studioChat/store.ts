/**
 * Chat-first studio persistence.
 *
 * Atomic JSON storage for multi-chat sessions, per-chat training instructions
 * and multiple independent brand memories. Assets stay in assetStorage; chats
 * only hold opaque asset references. No client value is ever used as a path.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ChatLogo, ChatSession, ChatSummary, CollateralAsset } from "@/lib/brandingStudio/studioTypes";
import { env } from "@/server/env";

const MAX_CHATS = 30;
const CHAT_ID = /^chat_[A-Za-z0-9_-]{1,64}$/;

type ChatFile = { schema: 1; chats: ChatSession[] };

let cache: ChatSession[] | null = null;
let loadInFlight: Promise<ChatSession[]> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let persistent = true;

export function dataDir(): string {
  const configured = env("BRANDING_DATA_DIR");
  return configured ? path.resolve(configured) : path.join(process.cwd(), "data", "branding");
}

export function chatFile(): string {
  return path.join(dataDir(), "chats.json");
}

export function safeChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID.test(value);
}

export function newChatId(): string {
  return `chat_${randomUUID()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isChat(value: unknown): value is ChatSession {
  if (!isRecord(value)) return false;
  return (
    safeChatId(value.id) &&
    typeof value.title === "string" &&
    typeof value.customInstructions === "string" &&
    Array.isArray(value.messages) &&
    Array.isArray(value.brands) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

/** Older saved chats predate collateral / social arrays; fill them safely. */
function normalizeChat(chat: ChatSession): ChatSession {
  const normalized: ChatSession = {
    ...chat,
    brands: chat.brands.map((brand) => ({
      ...brand,
      logos: Array.isArray(brand.logos) ? brand.logos : [],
      collateral: Array.isArray(brand.collateral) ? brand.collateral : [],
      socialPosts: Array.isArray(brand.socialPosts) ? brand.socialPosts : [],
    })),
  };
  // Never trust a persisted brief shape that predates this field.
  if (normalized.pendingBrief !== undefined && !isRecord(normalized.pendingBrief)) {
    delete normalized.pendingBrief;
  }
  return normalized;
}

async function readFromDisk(): Promise<ChatSession[]> {
  try {
    const raw = await readFile(chatFile(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schema !== 1 || !Array.isArray(parsed.chats)) return [];
    return parsed.chats.filter(isChat).slice(0, MAX_CHATS).map(normalizeChat);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
    if (code !== "ENOENT") persistent = false;
    return cache ?? [];
  }
}

function load(): Promise<ChatSession[]> {
  if (cache) return Promise.resolve(cache);
  if (loadInFlight) return loadInFlight;
  loadInFlight = readFromDisk().then((chats) => {
    cache = chats;
    loadInFlight = null;
    return chats;
  }).catch((error: unknown) => {
    loadInFlight = null;
    throw error;
  });
  return loadInFlight;
}

async function atomicWrite(chats: ChatSession[]): Promise<void> {
  const file = chatFile();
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

export async function listChats(): Promise<ChatSummary[]> {
  const chats = await load();
  return chats
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((chat) => ({
      id: chat.id,
      title: chat.title,
      brandCount: chat.brands.length,
      messageCount: chat.messages.length,
      updatedAt: chat.updatedAt,
    }));
}

export async function getChat(id: string): Promise<ChatSession | null> {
  if (!safeChatId(id)) return null;
  const chats = await load();
  const cached = chats.find((chat) => chat.id === id);
  if (cached) return cached;
  // Next.js can instantiate this module once per route bundle. A chat created
  // through the API route must still be visible to the PDF/print route, so a
  // cache miss re-reads the durable file before declaring the chat missing.
  const disk = await readFromDisk();
  const found = disk.find((chat) => chat.id === id) ?? null;
  if (found) cache = disk;
  return found;
}

/** All chats, for cross-project naming memory. Never returns asset bytes. */
export async function allChats(): Promise<ChatSession[]> {
  return load();
}

export async function saveChat(input: ChatSession): Promise<ChatSession> {
  if (!safeChatId(input.id)) throw new Error("Invalid chat id.");
  const saved: ChatSession = normalizeChat({ ...input, updatedAt: new Date().toISOString() });
  const job = writeChain.then(async () => {
    const chats = await load();
    const next = [saved, ...chats.filter((chat) => chat.id !== saved.id)].slice(0, MAX_CHATS);
    await atomicWrite(next);
    cache = next;
  });
  writeChain = job.catch(() => undefined);
  await job;
  return saved;
}

export function createChat(title = "Untitled brand chat"): ChatSession {
  const at = new Date().toISOString();
  return {
    id: newChatId(),
    title: title.slice(0, 80),
    customInstructions: "",
    messages: [],
    brands: [],
    createdAt: at,
    updatedAt: at,
  };
}

export async function createAndSaveChat(title?: string): Promise<ChatSession> {
  return saveChat(createChat(title));
}

export async function updateChat(
  id: string,
  patch: Partial<Pick<ChatSession, "title" | "customInstructions" | "messages" | "brands" | "activeBrandId" | "nameCandidates" | "pendingBrief">>,
): Promise<ChatSession | null> {
  const existing = await getChat(id);
  if (!existing) return null;
  const next: ChatSession = {
    ...existing,
    ...(typeof patch.title === "string" ? { title: patch.title.replace(/\s+/g, " ").trim().slice(0, 80) || existing.title } : {}),
    ...(typeof patch.customInstructions === "string"
      ? { customInstructions: patch.customInstructions.slice(0, 6000) }
      : {}),
    ...(Array.isArray(patch.messages) ? { messages: patch.messages } : {}),
    ...(Array.isArray(patch.brands) ? { brands: patch.brands } : {}),
    ...(Array.isArray(patch.nameCandidates) ? { nameCandidates: patch.nameCandidates.slice(0, 10) } : {}),
    ...(patch.pendingBrief ? { pendingBrief: patch.pendingBrief } : {}),
    ...(patch.activeBrandId === undefined
      ? {}
      : { activeBrandId: patch.activeBrandId }),
    updatedAt: new Date().toISOString(),
  };
  return saveChat(normalizeChat(next));
}

/**
 * Replace exactly ONE card inside one brand of one chat. Runs inside the
 * existing writeChain so concurrent retries on different cards cannot lose each
 * other's result. chat.messages is deliberately never touched — a retry is not
 * a chat turn and must never spam the thread.
 */
export async function replaceBrandAsset(
  chatId: string,
  brandId: string,
  kind: "logo" | "collateral",
  targetId: string,
  nextItem: ChatLogo | CollateralAsset,
): Promise<ChatSession | null> {
  if (!safeChatId(chatId) || !brandId || !targetId) return null;
  const job = writeChain.then(async (): Promise<ChatSession | null> => {
    const chats = await load();
    const index = chats.findIndex((chat) => chat.id === chatId);
    if (index < 0) return null;
    const current = normalizeChat(chats[index]!);
    const brands = current.brands.map((brand) => {
      if (brand.id !== brandId) return brand;
      if (kind === "logo") {
        return {
          ...brand,
          logos: brand.logos.map((logo) => (logo.id === targetId ? nextItem as ChatLogo : logo)),
        };
      }
      return {
        ...brand,
        collateral: brand.collateral.map((item) => (item.id === targetId ? nextItem as CollateralAsset : item)),
      };
    });
    const next: ChatSession = { ...current, brands, updatedAt: new Date().toISOString() };
    chats[index] = next;
    await atomicWrite(chats);
    cache = chats;
    return next;
  });
  writeChain = job.then(() => undefined, () => undefined);
  return job;
}

export async function deleteChat(id: string): Promise<boolean> {
  if (!safeChatId(id)) return false;
  let removed = false;
  const job = writeChain.then(async () => {
    const chats = await load();
    const next = chats.filter((chat) => chat.id !== id);
    removed = next.length !== chats.length;
    if (removed) {
      await atomicWrite(next);
      cache = next;
    }
  });
  writeChain = job.catch(() => undefined);
  await job;
  return removed;
}

export function chatStorageStatus(): { persistent: boolean; count: number } {
  return { persistent, count: cache?.length ?? 0 };
}

/** Test helper. */
export function resetChatStore(): void {
  cache = null;
  loadInFlight = null;
  writeChain = Promise.resolve();
  persistent = true;
}
