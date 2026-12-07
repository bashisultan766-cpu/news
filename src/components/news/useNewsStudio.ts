"use client";

/** State and networking for the Newsroom & Columnist Revamp workspace. */

import { useCallback, useEffect, useRef, useState } from "react";
import { readSse } from "@/components/branding/sse";
import {
  newspaperById,
  type NewsChatAction,
  type NewsChatGetResponse,
  type NewsChatMessage,
  type NewsChatSession,
  type NewsChatSummary,
  type NewsRevampTarget,
  type NewsStatusResponse,
  type NewsStory,
  type NewspaperId,
  type RevampArticle,
  type RevampArticlePreview,
  type RevampStage,
} from "@/lib/news/types";

export type NewsPhase = "booting" | "idle" | "researching" | "revamping";

export type NewsStudioApi = {
  chat: NewsChatSession | null;
  chats: NewsChatSummary[];
  status: NewsStatusResponse | null;
  phase: NewsPhase;
  busy: boolean;
  error: string | null;
  stage: RevampStage | null;
  preview: RevampArticlePreview | null;
  article: RevampArticle | null;
  newspaper: NewspaperId;
  category: string;
  pendingMessage: string | null;
  activeTarget: NewsRevampTarget | null;
  featuredStory: NewsStory | null;
  selectNewspaper: (id: NewspaperId) => void;
  sendMessage: (
    message: string,
    categoryOverride?: string,
    editMessageId?: string,
    newspaperOverride?: NewspaperId,
  ) => Promise<void>;
  editMessage: (messageId: string, message: string) => Promise<void>;
  researchCategory: (id: string, newspaperOverride?: NewspaperId) => void;
  revampStory: (target: NewsRevampTarget, story?: NewsStory) => void;
  retryRevamp: () => void;
  cancelRevamp: () => void;
  openArticle: (article: RevampArticle) => void;
  openChat: (id: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  newSession: () => void;
  dismissError: () => void;
  refreshStatus: () => Promise<void>;
};

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function summaryOf(chat: NewsChatSession): NewsChatSummary {
  return {
    id: chat.id,
    title: chat.title,
    newspaper: chat.newspaper,
    messageCount: chat.messages.length,
    storyCount: chat.latestStories.length,
    updatedAt: chat.updatedAt,
  };
}

function localRevampMessage(article: RevampArticle, target: NewsRevampTarget): NewsChatMessage {
  return {
    id: `msg_local_${article.id.replace(/^revamp_/, "")}`.slice(0, 90),
    role: "assistant",
    content: `Revamp ready by ${article.columnistName}: “${article.heading}”.`,
    at: new Date().toISOString(),
    kind: "revamp",
    revampTarget: target,
  };
}

export function useNewsStudio(): NewsStudioApi {
  const [chat, setChat] = useState<NewsChatSession | null>(null);
  const [chats, setChats] = useState<NewsChatSummary[]>([]);
  const [status, setStatus] = useState<NewsStatusResponse | null>(null);
  const [phase, setPhase] = useState<NewsPhase>("booting");
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<RevampStage | null>(null);
  const [preview, setPreview] = useState<RevampArticlePreview | null>(null);
  const [article, setArticle] = useState<RevampArticle | null>(null);
  const [newspaper, setNewspaper] = useState<NewspaperId>("global");
  const [category, setCategory] = useState("inmate-news");
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<NewsRevampTarget | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const lastTargetRef = useRef<NewsRevampTarget | null>(null);
  const lastStoryRef = useRef<NewsStory | null>(null);

  const upsertSummary = useCallback((session: NewsChatSession) => {
    const summary = summaryOf(session);
    setChats((current) =>
      [summary, ...current.filter((item) => item.id !== summary.id)]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .slice(0, 20),
    );
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/news/status", { cache: "no-store" });
      if (!response.ok) return;
      const payload = await readJson<NewsStatusResponse>(response);
      if (payload) setStatus(payload);
    } catch {
      // Advisory status only.
    }
  }, []);

  const adoptLatestChat = useCallback(async () => {
    try {
      const response = await fetch("/api/news/chat", { cache: "no-store" });
      if (!response.ok) return;
      const payload = await readJson<NewsChatGetResponse>(response);
      if (!payload) return;
      setChat(payload.chat);
      setChats(payload.chats);
      setPreview(null);
      setStage(null);
      setActiveTarget(null);
      if (payload.chat) {
        setNewspaper(payload.chat.newspaper ?? "global");
        setCategory(payload.chat.category);
        setArticle(payload.chat.revamps[0] ?? null);
      } else {
        setArticle(null);
      }
    } catch {
      // Keep current view if re-sync fails.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      try {
        const [chatResponse, statusResponse] = await Promise.all([
          fetch("/api/news/chat", { cache: "no-store" }),
          fetch("/api/news/status", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (chatResponse.ok) {
          const payload = await readJson<NewsChatGetResponse>(chatResponse);
          if (payload && !cancelled) {
            setChat(payload.chat);
            setChats(payload.chats);
            if (payload.chat) {
              setNewspaper(payload.chat.newspaper ?? "global");
              setCategory(payload.chat.category);
              if (payload.chat.revamps[0]) setArticle(payload.chat.revamps[0]);
            }
          }
        } else {
          setError("Your saved news sessions could not be loaded. Check the data directory.");
        }
        if (statusResponse.ok) {
          const payload = await readJson<NewsStatusResponse>(statusResponse);
          if (payload && !cancelled) setStatus(payload);
        }
      } catch {
        if (!cancelled) setError("The news agent could not reach the local server.");
      } finally {
        if (!cancelled) setPhase("idle");
      }
    };
    void boot();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, []);

  const openChat = useCallback(async (id: string) => {
    if (!id) return;
    abortRef.current?.abort();
    setPhase("booting");
    setError(null);
    try {
      const response = await fetch(`/api/news/chat?chatId=${encodeURIComponent(id)}`, { cache: "no-store" });
      const payload = await readJson<NewsChatGetResponse>(response);
      if (!response.ok || !payload) {
        setError("That session could not be loaded.");
        return;
      }
      setChat(payload.chat);
      setChats(payload.chats);
      setPreview(null);
      setStage(null);
      setActiveTarget(null);
      lastTargetRef.current = null;
      lastStoryRef.current = null;
      setArticle(payload.chat?.revamps[0] ?? null);
      setNewspaper(payload.chat?.newspaper ?? "global");
      setCategory(payload.chat?.category ?? "inmate-news");
    } catch {
      setError("That session could not be loaded.");
    } finally {
      setPhase("idle");
    }
  }, []);

  const revamp = useCallback(
    async (target: NewsRevampTarget, options?: { story?: NewsStory; chatId?: string }) => {
      const chatId = options?.chatId ?? chat?.id;
      if (!chatId) {
        setError("Fetch stories before revamping one.");
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      lastTargetRef.current = target;
      lastStoryRef.current = options?.story ?? null;
      setActiveTarget(target);
      setError(null);
      setPreview(null);
      setArticle(null);
      setStage({ stage: "scrape", label: "Starting columnist revamp…" });
      setPhase("revamping");
      let completed = false;

      try {
        const response = await fetch("/api/news/revamp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chatId,
            storyId: target.storyId,
            rank: target.rank,
            newspaper: options?.story?.newspaper ?? newspaper,
            ...(options?.story ? { story: options.story } : {}),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const payload = await readJson<{ error?: string }>(response);
          setError(payload?.error ?? "The revamp could not start. Please retry.");
          if (response.status === 400 || response.status === 404) void adoptLatestChat();
          return;
        }

        await readSse(response, (frame) => {
          let data: unknown;
          try {
            data = JSON.parse(frame.data);
          } catch {
            return;
          }
          if (frame.event === "stage") {
            setStage(data as RevampStage);
          } else if (frame.event === "article") {
            setPreview(data as RevampArticlePreview);
          } else if (frame.event === "done") {
            const payload = data as { article?: RevampArticle };
            if (!payload.article) return;
            completed = true;
            setArticle(payload.article);
            setPreview(null);
            setStage(null);
            setChat((current) => {
              if (!current) return current;
              const already = current.revamps.some((item) => item.id === payload.article!.id);
              const message = localRevampMessage(payload.article!, target);
              const hasMessage = current.messages.some((item) => item.id === message.id);
              return {
                ...current,
                revamps: already ? current.revamps : [payload.article!, ...current.revamps].slice(0, 12),
                messages: hasMessage ? current.messages : [...current.messages, message].slice(-120),
              };
            });
            void refreshStatus();
          } else if (frame.event === "error") {
            const payload = data as { message?: string };
            completed = true;
            setError(payload.message ?? "The revamp failed. Nothing was saved.");
          }
        });

        if (!completed && !controller.signal.aborted) {
          setError("The revamp stream ended before the article was ready. Please retry.");
        }
      } catch (caught) {
        const aborted = caught instanceof DOMException && caught.name === "AbortError";
        if (!aborted) {
          setError(caught instanceof Error ? caught.message : "The revamp failed. Please retry.");
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setPhase((current) => (current === "revamping" ? "idle" : current));
        setStage(null);
      }
    },
    [adoptLatestChat, chat?.id, newspaper, refreshStatus],
  );

  const sendMessage = useCallback(
    async (
      raw: string,
      categoryOverride?: string,
      editMessageId?: string,
      newspaperOverride?: NewspaperId,
    ) => {
      const message = raw.trim();
      if (!message || phase !== "idle") return;
      const targetPaper = newspaperOverride ?? newspaper;
      const paperMeta = newspaperById(targetPaper);
      setError(null);
      setPendingMessage(message);
      setPhase("researching");
      let nextAction: NewsChatAction | null = null;
      let activeChatId = chat?.id;

      try {
        const response = await fetch("/api/news/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(chat?.id ? { chatId: chat.id } : {}),
            message,
            newspaper: targetPaper,
            ...(paperMeta ? { region: paperMeta.region, language: paperMeta.language } : {}),
            ...(categoryOverride ? { categoryOverride } : {}),
            ...(editMessageId ? { editMessageId } : {}),
          }),
        });
        const payload = await readJson<{ chat?: NewsChatSession; action?: NewsChatAction; error?: string }>(response);
        if (payload?.chat) {
          activeChatId = payload.chat.id;
          setChat(payload.chat);
          setNewspaper(payload.chat.newspaper ?? targetPaper);
          setCategory(payload.chat.category);
          upsertSummary(payload.chat);
        }
        if (!response.ok) {
          setError(payload?.error ?? "The news request failed. Please retry.");
          return;
        }
        if (payload?.action) {
          nextAction = payload.action;
          if (payload.action.type === "research") {
            setArticle(null);
            setPreview(null);
            setStage(null);
          }
        }
      } catch {
        setError("The news agent could not reach the local server.");
      } finally {
        setPendingMessage(null);
        setPhase("idle");
      }

      if (nextAction?.type === "revamp") {
        void revamp(nextAction.target, activeChatId ? { chatId: activeChatId } : undefined);
      }
    },
    [chat?.id, newspaper, phase, revamp, upsertSummary],
  );

  const editMessage = useCallback(
    async (messageId: string, message: string) => {
      await sendMessage(message, undefined, messageId);
    },
    [sendMessage],
  );

  const selectNewspaper = useCallback((id: NewspaperId) => {
    setNewspaper(id);
  }, []);

  const researchCategory = useCallback(
    (id: string, newspaperOverride?: NewspaperId) => {
      if (phase !== "idle") return;
      const targetPaper = newspaperOverride ?? newspaper;
      if (newspaperOverride) setNewspaper(newspaperOverride);
      setCategory(id);
      const paperLabel = newspaperById(targetPaper)?.label ?? "Global Newspaper";
      void sendMessage(`Get me 10 latest stories in ${paperLabel} for category ${id}.`, id, undefined, targetPaper);
    },
    [newspaper, phase, sendMessage],
  );

  const revampStory = useCallback(
    (target: NewsRevampTarget, story?: NewsStory) => {
      void revamp(target, story ? { story } : undefined);
    },
    [revamp],
  );

  const retryRevamp = useCallback(() => {
    const target = lastTargetRef.current;
    if (!target) return;
    const story = lastStoryRef.current;
    void revamp(target, story ? { story } : undefined);
  }, [revamp]);

  const cancelRevamp = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase("idle");
    setStage(null);
    setPreview(null);
    setError("Revamp cancelled. Nothing was saved.");
  }, []);

  const openArticle = useCallback((next: RevampArticle) => {
    setArticle(next);
    setPreview(null);
    setStage(null);
    setError(null);
  }, []);

  const renameChat = useCallback(async (id: string, title: string) => {
    try {
      const response = await fetch(`/api/news/chat/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) return;
      const updated = await readJson<NewsChatSession>(response);
      if (!updated) return;
      setChats((current) =>
        current.map((item) =>
          item.id === id ? { ...item, title: updated.title, updatedAt: updated.updatedAt } : item,
        ),
      );
      setChat((current) => (current?.id === id ? updated : current));
    } catch {
      // Ignore rename failure.
    }
  }, []);

  const deleteChat = useCallback(
    async (id: string) => {
      try {
        const response = await fetch(`/api/news/chat/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!response.ok) return;
        setChats((current) => current.filter((item) => item.id !== id));
        if (chat?.id === id) {
          setChat(null);
          setArticle(null);
          setPreview(null);
          setStage(null);
        }
      } catch {
        // Ignore delete failure.
      }
    },
    [chat?.id],
  );

  const newSession = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    lastTargetRef.current = null;
    lastStoryRef.current = null;
    setChat(null);
    setArticle(null);
    setPreview(null);
    setStage(null);
    setActiveTarget(null);
    setError(null);
    setNewspaper("global");
    setCategory("inmate-news");
    setPhase("idle");
  }, []);

  const dismissError = useCallback(() => setError(null), []);

  const featuredStory = chat?.latestStories[0] ?? chat?.runs[0]?.stories[0] ?? null;

  return {
    chat,
    chats,
    status,
    phase,
    busy: phase === "researching" || phase === "revamping",
    error,
    stage,
    preview,
    article,
    newspaper,
    category,
    pendingMessage,
    activeTarget,
    featuredStory,
    selectNewspaper,
    sendMessage,
    editMessage,
    researchCategory,
    revampStory,
    retryRevamp,
    cancelRevamp,
    openArticle,
    openChat,
    renameChat,
    deleteChat,
    newSession,
    dismissError,
    refreshStatus,
  };
}
