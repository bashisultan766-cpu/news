"use client";

/**
 * Chat-first state. Every chat is an isolated workspace: switching sessions
 * hydrates only that chat, aborts any in-flight stream and resets transient UI.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatBrand,
  ChatLogo,
  ChatMessage,
  ChatSession,
  ChatSummary,
  ChatTurnInput,
  ChatTurnResult,
  CollateralAsset,
} from "@/lib/brandingStudio/studioTypes";
import { request, requestSse } from "@/components/branding/api";

export type StudioProgress = {
  percent: number;
  label: string;
  completedLogos: number;
  totalLogos: number;
  done?: number;
  total?: number;
  active?: number;
  failed?: number;
  approved?: number;
};

export type StepStatus = "running" | "done" | "success" | "error" | "failed" | "revision" | "retrying" | "warning" | "pending" | "approved";

export type StudioStep = { stage: string; label: string; status: StepStatus; detail?: string };

export type StudioStatus = {
  configured: boolean;
  textProvider: string;
  textModel: string;
  textConfigured: boolean;
  imageProvider: string;
  imageModel: string;
  imageConfigured: boolean;
  imageAccounts: {
    configured: number;
    total?: number;
    healthy?: number;
    activeIndex: number;
    exhausted: number;
    cooldown: number;
    activeLabel?: string | null;
  };
  assetStorage: { persistent: boolean; count: number; overCap?: boolean };
  auth?: { required: boolean; configured: boolean; authenticated: boolean; mode: string };
};

type ChatListPayload = { chats: ChatSummary[] };

export type ChatStudioApi = {
  booting: boolean;
  busy: boolean;
  error: string;
  progress: StudioProgress | null;
  /** Human-readable live agent steps derived from SSE stage/trace frames. */
  steps: StudioStep[];
  /** Live, in-flight brands keyed by brandId. Never shared across brands. */
  liveBrands: Record<string, ChatBrand>;
  summaries: ChatSummary[];
  chat: ChatSession | null;
  status: StudioStatus | null;
  statusError: string;
  newChat: () => Promise<void>;
  openChat: (id: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  saveInstructions: (value: string) => Promise<void>;
  selectBrand: (id: string) => Promise<void>;
  send: (input: ChatTurnInput) => Promise<boolean>;
  /** Abort the active generation without losing the composer draft. */
  stop: () => void;
  /** Per-card retry: never sets global busy, never posts a chat message. */
  retryingIds: Record<string, boolean>;
  retryErrors: Record<string, string>;
  retryAsset: (brandId: string, kind: "logo" | "collateral", assetId: string) => Promise<boolean>;
  dismissRetryError: (assetId: string) => void;
  dismissError: () => void;
  refreshStatus: () => Promise<void>;
  /** Exchange the server token for a signed session cookie. */
  unlock: (token: string) => Promise<boolean>;
  unlockError: string;
};

function summaryOf(chat: ChatSession): ChatSummary {
  return {
    id: chat.id,
    title: chat.title,
    brandCount: chat.brands.length,
    messageCount: chat.messages.length,
    updatedAt: chat.updatedAt,
  };
}

function sortChats(chats: ChatSummary[]): ChatSummary[] {
  return [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Patch exactly one card of one brand — the only workspace mutation a retry makes. */
function patchBrandItem(
  brand: ChatBrand,
  brandId: string,
  kind: "logo" | "collateral",
  assetId: string,
  item: ChatLogo | CollateralAsset,
): ChatBrand {
  if (brand.id !== brandId) return brand;
  if (kind === "logo") {
    return { ...brand, logos: brand.logos.map((logo) => (logo.id === assetId ? item as ChatLogo : logo)) };
  }
  return {
    ...brand,
    collateral: brand.collateral.map((entry) => (entry.id === assetId ? item as CollateralAsset : entry)),
  };
}

function syncUrl(id: string): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  url.searchParams.set("chat", id);
  window.history.replaceState({}, "", url.toString());
}

export function useChatStudio(): ChatStudioApi {
  const [booting, setBooting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<StudioProgress | null>(null);
  const [steps, setSteps] = useState<StudioStep[]>([]);
  const [liveBrands, setLiveBrands] = useState<Record<string, ChatBrand>>({});
  const [summaries, setSummaries] = useState<ChatSummary[]>([]);
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [retryingIds, setRetryingIds] = useState<Record<string, boolean>>({});
  const [retryErrors, setRetryErrors] = useState<Record<string, string>>({});
  const [unlockError, setUnlockError] = useState("");

  const bootRef = useRef(false);
  const generationRef = useRef(0);
  const streamRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const chatIdRef = useRef<string | null>(null);
  const turnGenerationRef = useRef<string | null>(null);

  const syncSummary = useCallback((session: ChatSession) => {
    setSummaries((prev) => sortChats([summaryOf(session), ...prev.filter((item) => item.id !== session.id)]));
  }, []);

  const resetTransient = useCallback(() => {
    streamRef.current?.abort();
    streamRef.current = null;
    generationRef.current += 1;
    setBusy(false);
    setError("");
    setProgress(null);
    setSteps([]);
    setLiveBrands({});
    turnGenerationRef.current = null;
  }, []);

  const openChat = useCallback(
    async (id: string) => {
      // Abort the previous chat's stream and invalidate its events, but never
      // gate navigation on `busy` — that lock silently swallowed every click.
      resetTransient();
      const generation = generationRef.current;
      try {
        const result = await request<ChatSession>(`/api/branding/chats/${id}`);
        if (generation !== generationRef.current) return;
        if (!result.ok) {
          setError(`Couldn't open that chat: ${result.error}`);
          return;
        }
        setChat(result.data);
        syncSummary(result.data);
        syncUrl(id);
      } catch {
        if (generation === generationRef.current) {
          setError("Couldn't open that chat. Check your connection and try again.");
        }
      }
    },
    [syncSummary, resetTransient],
  );

  const createChat = useCallback(async (): Promise<ChatSession | null> => {
    try {
      const result = await request<ChatSession>("/api/branding/chats", { method: "POST", body: {} });
      if (!result.ok) {
        setError(`Couldn't create a new chat: ${result.error}`);
        return null;
      }
      return result.data;
    } catch {
      setError("Couldn't create a new chat. Check your connection and try again.");
      return null;
    }
  }, []);

  const newChat = useCallback(async () => {
    resetTransient();
    const generation = generationRef.current;
    const created = await createChat();
    if (!created || generation !== generationRef.current) return;
    setSummaries((prev) => sortChats([summaryOf(created), ...prev.filter((item) => item.id !== created.id)]));
    setChat(created);
    syncUrl(created.id);
  }, [createChat, resetTransient]);

  const bootstrap = useCallback(async () => {
    const list = await request<ChatListPayload>("/api/branding/chats");
    if (!list.ok) {
      setError(list.error);
      setBooting(false);
      return;
    }
    const chats = sortChats(list.data.chats);
    setSummaries(chats);
    const requested = typeof window !== "undefined"
      ? new URL(window.location.href).searchParams.get("chat")
      : null;
    const target = chats.find((item) => item.id === requested) ?? chats[0];
    if (target) await openChat(target.id);
    else {
      const created = await createChat();
      if (created) {
        setChat(created);
        setSummaries((prev) => sortChats([summaryOf(created), ...prev.filter((item) => item.id !== created.id)]));
        syncUrl(created.id);
      }
    }
    setBooting(false);
  }, [createChat, openChat]);

  const refreshStatus = useCallback(async () => {
    const result = await request<StudioStatus>("/api/branding/status");
    if (result.ok) {
      setStatus(result.data);
      setStatusError("");
    } else {
      setStatusError(result.error);
    }
  }, []);

  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    void bootstrap();
    void refreshStatus();
  }, [bootstrap, refreshStatus]);

  const renameChat = useCallback(async (id: string, title: string) => {
    const clean = title.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!clean) return;
    const result = await request<ChatSession>(`/api/branding/chats/${id}`, {
      method: "PATCH",
      body: { title: clean },
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSummaries((prev) => sortChats(prev.map((item) => (item.id === id ? { ...item, title: result.data.title, updatedAt: result.data.updatedAt } : item))));
    setChat((prev) => (prev && prev.id === id ? { ...prev, title: result.data.title } : prev));
  }, []);

  const deleteChat = useCallback(async (id: string) => {
    const result = await request<{ ok: boolean }>(`/api/branding/chats/${id}`, { method: "DELETE" });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const remaining = summaries.filter((item) => item.id !== id);
    setSummaries(remaining);
    if (chat?.id === id) {
      resetTransient();
      setChat(null);
      if (remaining[0]) await openChat(remaining[0].id);
      else await newChat();
    }
  }, [chat?.id, newChat, openChat, resetTransient, summaries]);

  const saveInstructions = useCallback(async (value: string) => {
    const current = chat;
    if (!current) return;
    const result = await request<ChatSession>(`/api/branding/chats/${current.id}`, {
      method: "PATCH",
      body: { customInstructions: value.slice(0, 6000) },
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setChat((prev) => (prev && prev.id === current.id ? { ...prev, customInstructions: result.data.customInstructions } : prev));
  }, [chat]);

  const selectBrand = useCallback(async (id: string) => {
    const current = chat;
    if (!current || current.activeBrandId === id) return;
    setChat((prev) => (prev ? { ...prev, activeBrandId: id } : prev));
    const result = await request<ChatSession>(`/api/branding/chats/${current.id}`, {
      method: "PATCH",
      body: { activeBrandId: id },
    });
    if (!result.ok) setError(result.error);
  }, [chat]);

  const send = useCallback(async (input: ChatTurnInput) => {
    const current = chat;
    if (!current || busy) return false;
    const generation = generationRef.current;
    stopRequestedRef.current = false;
    const controller = new AbortController();
    streamRef.current = controller;

    const optimistic: ChatMessage = {
      id: `local_${Date.now()}`,
      role: "user",
      content: input.message.trim(),
      kind: "text",
      createdAt: new Date().toISOString(),
    };
    setChat((prev) => {
      if (!prev) return prev;
      const editIndex = input.editMessageId
        ? prev.messages.findIndex((item) => item.id === input.editMessageId)
        : -1;
      const kept = editIndex >= 0 ? prev.messages.slice(0, editIndex) : prev.messages;
      return { ...prev, messages: [...kept, optimistic] };
    });
    setBusy(true);
    setError("");
    setProgress({ percent: 0, label: "Thinking...", completedLogos: 0, totalLogos: 0 });
    setSteps([{ stage: "studio", label: "Understanding your request…", status: "running" }]);

    const result = await requestSse<ChatTurnResult>(
      `/api/branding/chats/${current.id}/turn`,
      input,
      (event, data) => {
        if (generation !== generationRef.current) return;
        const identity = data as { chatId?: unknown; brandId?: unknown; generation?: unknown };
        if (typeof identity.chatId === "string" && identity.chatId !== current.id) return;
        if (typeof identity.generation === "string") {
          if (turnGenerationRef.current === null) turnGenerationRef.current = identity.generation;
          else if (turnGenerationRef.current !== identity.generation) return;
        }
        const frameBrandId = typeof identity.brandId === "string" ? identity.brandId : null;
        /** Apply a frame to exactly one brand in exactly this chat. */
        const setLiveBrandFor = (id: string, updater: (brand: ChatBrand) => ChatBrand): void => {
          setLiveBrands((prev) => {
            const base = prev[id] ?? current.brands.find((brand) => brand.id === id);
            if (!base) return prev;
            return { ...prev, [id]: updater(base) };
          });
        };
        if (event === "stage") {
          const row = data as { message?: unknown };
          const label = typeof row.message === "string" ? row.message.trim() : "";
          if (!label) return;
          setSteps((prev) => {
            if (prev[prev.length - 1]?.label === label) return prev;
            // Previous running steps become completed history, never duplicates.
            const history = prev
              .filter((item) => item.label !== label)
              .map((item) => item.status === "running" ? { ...item, status: "done" as const } : item);
            return [...history, { stage: "studio", label, status: "running" as const }].slice(-6);
          });
        } else if (event === "trace") {
          const row = data as { stage?: unknown; label?: unknown; status?: unknown; detail?: unknown };
          const stage = typeof row.stage === "string" ? row.stage : "agent";
          const label = typeof row.label === "string" ? row.label : stage;
          const allowed: StepStatus[] = ["running", "done", "success", "error", "failed", "revision", "retrying", "warning", "pending", "approved"];
          const status: StepStatus = allowed.includes(row.status as StepStatus) ? row.status as StepStatus : "running";
          const detail = typeof row.detail === "string" ? row.detail : undefined;
          setSteps((prev) => {
            const last = prev[prev.length - 1];
            if (last?.stage === stage && last.label === label && last.status === status && last.detail === detail) return prev;
            // Key by label so a stage + trace pair can never render twice.
            const withoutMatch = prev.filter((item) => item.label !== label);
            return [...withoutMatch, { stage, label, status, ...(detail ? { detail } : {}) }].slice(-4);
          });
        } else if (event === "progress") {
          const row = data as Partial<StudioProgress>;
          if (typeof row.percent === "number") {
            const next: StudioProgress = {
              percent: row.percent,
              label: typeof row.label === "string" ? row.label : "Working...",
              completedLogos: row.completedLogos ?? row.done ?? 0,
              totalLogos: row.totalLogos ?? row.total ?? 0,
              ...(typeof row.done === "number" ? { done: row.done } : {}),
              ...(typeof row.total === "number" ? { total: row.total } : {}),
              ...(typeof row.active === "number" ? { active: row.active } : {}),
              ...(typeof row.failed === "number" ? { failed: row.failed } : {}),
              ...(typeof row.approved === "number" ? { approved: row.approved } : {}),
            };
            // Identical consecutive progress frames must not re-render the line.
            setProgress((prev) => (
              prev?.label === next.label && prev.percent === next.percent &&
              prev.completedLogos === next.completedLogos && prev.totalLogos === next.totalLogos &&
              prev.failed === next.failed
                ? prev
                : next
            ));
          }
        } else if (event === "chat_ack") {
          const row = data as { message?: unknown };
          if (typeof row.message === "string") {
            setChat((prev) => prev ? {
              ...prev,
              messages: [...prev.messages, {
                id: `ack_${Date.now()}`, role: "assistant", content: row.message as string, kind: "text", createdAt: new Date().toISOString(),
              }],
            } : prev);
          }
        } else if (event === "brand_dna") {
          const row = data as { brand?: ChatBrand };
          if (row.brand && frameBrandId) {
            setLiveBrands((prev) => ({ ...prev, [frameBrandId]: row.brand as ChatBrand }));
          }
        } else if (event === "logo_ready") {
          const row = data as { logo?: ChatLogo };
          if (row.logo && frameBrandId) {
            setLiveBrandFor(frameBrandId, (prev) => {
              const logos = Array.isArray(prev.logos) ? prev.logos : [];
              if (logos.some((item) => item.id === row.logo!.id)) return prev;
              return { ...prev, logos: [...logos, row.logo as ChatLogo] };
            });
          }
        } else if (event === "logo_failed") {
          const row = data as { logoId?: string; message?: string; technique?: string; label?: string; conceptName?: string };
          if (row.logoId && frameBrandId) {
            setLiveBrandFor(frameBrandId, (prev) => {
              const logos = Array.isArray(prev.logos) ? prev.logos : [];
              if (logos.some((item) => item.id === row.logoId)) return prev;
              return {
                ...prev,
                logos: [...logos, {
                  id: row.logoId as string,
                  technique: (row.technique ?? "interlocking") as ChatLogo["technique"],
                  label: row.label ?? "Pending direction",
                  conceptName: row.conceptName ?? row.label ?? "Pending direction",
                  rationale: "",
                  concept: {} as never,
                  prompt: "",
                  negativePrompt: "",
                  critique: {
                    technique: (row.technique ?? "interlocking") as ChatLogo["technique"],
                    approved: false, score: 0, issues: [], model: "none", source: "fallback",
                  },
                  asset: null,
                  status: "error",
                  note: row.message ?? "We couldn't finish this direction yet.",
                  retryable: true,
                  versions: [],
                  createdAt: new Date().toISOString(),
                }],
              };
            });
          }
        } else if (event === "collateral_ready") {
          const row = data as { collateral?: CollateralAsset };
          if (row.collateral && frameBrandId) {
            setLiveBrandFor(frameBrandId, (prev) => {
              const items = Array.isArray(prev.collateral) ? prev.collateral : [];
              if (items.some((item) => item.id === row.collateral!.id)) return prev;
              return { ...prev, collateral: [...items, row.collateral as CollateralAsset] };
            });
          }
        } else if (event === "collateral_failed") {
          const row = data as { assetId?: string; message?: string; kind?: string; label?: string; conceptName?: string };
          const kind = (["box", "shopper", "stickers-tags", "stationery"] as const)
            .find((candidate) => candidate === row.kind) ?? "box";
          if (row.assetId && frameBrandId) {
            setLiveBrandFor(frameBrandId, (prev) => {
              const items = Array.isArray(prev.collateral) ? prev.collateral : [];
              if (items.some((item) => item.id === row.assetId)) return prev;
              return {
                ...prev,
                collateral: [...items, {
                  id: row.assetId as string, kind, label: row.label ?? "Pending piece",
                  conceptName: row.conceptName ?? row.label ?? "Pending piece",
                  rationale: "", construction: "", prompt: "", negativePrompt: "",
                  critique: { technique: "modular-emblem", approved: false, score: 0, issues: [], model: "none", source: "fallback" },
                  asset: null, status: "error", note: row.message ?? "We couldn't finish this piece yet.", retryable: true, versions: [], createdAt: new Date().toISOString(),
                }],
              };
            });
          }
        } else if (event === "asset_updated") {
          const row = data as { kind?: string; asset?: ChatLogo | CollateralAsset };
          if (row.asset && frameBrandId && (row.kind === "logo" || row.kind === "collateral")) {
            setLiveBrandFor(frameBrandId, (prev) => {
              if (row.kind === "logo") {
                const logo = row.asset as ChatLogo;
                return { ...prev, logos: (Array.isArray(prev.logos) ? prev.logos : []).map((item) => (item.id === logo.id ? logo : item)) };
              }
              const item = row.asset as CollateralAsset;
              return { ...prev, collateral: (Array.isArray(prev.collateral) ? prev.collateral : []).map((entry) => (entry.id === item.id ? item : entry)) };
            });
          }
        } else if (event === "workflow") {
          const row = data as { brandId?: unknown; workflow?: unknown };
          if (typeof row.brandId === "string" && row.workflow) {
            setLiveBrandFor(row.brandId, (prev) => ({ ...prev, workflow: row.workflow as ChatBrand["workflow"] }));
            setChat((prev) => prev && prev.id === current.id ? {
              ...prev,
              brands: prev.brands.map((item) => item.id === row.brandId ? { ...item, workflow: row.workflow as ChatBrand["workflow"] } : item),
            } : prev);
          }
        } else if (event === "complete") {
          setProgress((prev) => prev ? { ...prev, percent: 100, label: "Complete" } : null);
        }
      },
      controller.signal,
      900_000,
    );

    if (generation !== generationRef.current) return false;

    if (result.ok) {
      const session = result.data.chat;
      setChat(session);
      setLiveBrands({});
      turnGenerationRef.current = null;
      syncSummary(session);
      setProgress(null);
      setSteps([]);
      setBusy(false);
      streamRef.current = null;
      return true;
    }
    if (stopRequestedRef.current) {
      setProgress(null);
      setSteps([]);
      setBusy(false);
      setLiveBrands({});
      turnGenerationRef.current = null;
      streamRef.current = null;
      return false;
    }
    setError(result.error);
    setProgress(null);
    setSteps([]);
    setBusy(false);
    setLiveBrands({});
    turnGenerationRef.current = null;
    streamRef.current = null;
    const fresh = await request<ChatSession>(`/api/branding/chats/${current.id}`);
    if (fresh.ok && generation === generationRef.current) setChat(fresh.data);
    return false;
  }, [busy, chat, syncSummary]);

  useEffect(() => {
    chatIdRef.current = chat?.id ?? null;
  }, [chat]);

  useEffect(() => () => streamRef.current?.abort(), []);

  const retryAsset = useCallback(async (
    brandId: string,
    kind: "logo" | "collateral",
    assetId: string,
  ): Promise<boolean> => {
    const current = chat;
    if (!current || retryingIds[assetId]) return false;
    const chatId = current.id;
    setRetryingIds((prev) => ({ ...prev, [assetId]: true }));
    setRetryErrors((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
    try {
      const result = await request<{ ok: true; item: ChatLogo | CollateralAsset }>(
        `/api/branding/chats/${chatId}/retry`,
        { method: "POST", body: { brandId, kind, assetId }, timeoutMs: 300_000 },
      );
      // A chat switch while the request was in flight must not leak the card
      // into another workspace.
      if (chatIdRef.current !== chatId) return false;
      if (!result.ok) {
        setRetryErrors((prev) => ({ ...prev, [assetId]: result.error }));
        return false;
      }
      setChat((prev) => prev && prev.id === chatId ? {
        ...prev,
        brands: prev.brands.map((brand) => patchBrandItem(brand, brandId, kind, assetId, result.data.item)),
      } : prev);
      setLiveBrands((prev) => {
        const base = prev[brandId] ?? current.brands.find((brand) => brand.id === brandId);
        if (!base) return prev;
        return { ...prev, [brandId]: patchBrandItem(base, brandId, kind, assetId, result.data.item) };
      });
      return true;
    } catch {
      if (chatIdRef.current === chatId) {
        setRetryErrors((prev) => ({ ...prev, [assetId]: "The retry could not be completed. Try again." }));
      }
      return false;
    } finally {
      setRetryingIds((prev) => {
        const next = { ...prev };
        delete next[assetId];
        return next;
      });
    }
  }, [chat, retryingIds]);

  const stop = useCallback(() => {
    if (!streamRef.current) return;
    stopRequestedRef.current = true;
    streamRef.current.abort();
    streamRef.current = null;
    // Invalidate every in-flight frame, then force a full resync so partial
    // optimistic cards cannot survive the aborted turn.
    generationRef.current += 1;
    turnGenerationRef.current = null;
    setLiveBrands({});
    setBusy(false);
    setProgress(null);
    const chatId = chatIdRef.current;
    if (!chatId) return;
    void request<ChatSession>(`/api/branding/chats/${chatId}`).then((fresh) => {
      if (fresh.ok && chatIdRef.current === chatId) setChat(fresh.data);
    });
  }, []);

  const dismissRetryError = useCallback((assetId: string) => {
    setRetryErrors((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  }, []);

  const unlock = useCallback(async (token: string): Promise<boolean> => {
    const result = await request<{ ok: true }>("/api/branding/auth", {
      method: "POST",
      body: { token },
    });
    if (!result.ok) {
      setUnlockError(result.error);
      return false;
    }
    setUnlockError("");
    await refreshStatus();
    return true;
  }, [refreshStatus]);

  return {
    booting,
    busy,
    error,
    progress,
    steps,
    liveBrands,
    summaries,
    chat,
    status,
    statusError,
    newChat,
    openChat: (id) => openChat(id),
    renameChat,
    deleteChat,
    saveInstructions,
    selectBrand,
    send,
    stop,
    retryingIds,
    retryErrors,
    retryAsset,
    dismissRetryError,
    dismissError: () => setError(""),
    refreshStatus,
    unlock,
    unlockError,
  };
}
