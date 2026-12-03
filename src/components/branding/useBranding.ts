"use client";

/**
 * Unified Branding Studio state machine.
 *
 * Owns the whole four-step workspace: intake + availability, the identity kit,
 * six logo concepts with revisions, packaging and social assets, abortable API
 * calls, toasts, and debounced/explicit project persistence via /api/branding/project.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NameCheckReport, ProgressStage } from "@/lib/nameChecker/types";
import {
  BRAND_TLDS,
  LOGO_CONCEPT_IDS,
  PACKAGING_KINDS,
  POST_TYPES,
  STUDIO_STEPS,
  type AspectRatio,
  type BrandingStatus,
  type BrandKit,
  type BrandProfile,
  type GeneratedAsset,
  type LogoConcept,
  type LogoConceptId,
  type LogoGenerationResult,
  type LogoVersion,
  type NameSuggestion,
  type PackagingItem,
  type PackagingKind,
  type PostType,
  type Project,
  type SocialPost,
  type StudioStep,
} from "@/lib/brandingStudio/types";
import { buildBrandBookHtml, buildBrandBookJson } from "@/lib/brandingStudio/export";
import { buildZip, type ZipFile } from "@/lib/brandingStudio/zip";
import type { ToastItem, ToastTone } from "@/components/studio/context";
import type { AgencyBrandKit, DesignMasterStyle, EngineeredPrompt, HarnessEvent, MasterSelection, QualitySteps, ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import { DESIGN_MASTER_STYLES, QUALITY_STEPS } from "@/lib/brandingStudio/harnessTypes";
import { downloadText, errorMessage, friendlyError, request, requestSse, slugify } from "./api";
import { readSse } from "./sse";
import { makeTransparentCutout } from "./cutout";

const STORAGE_KEY = "branding-studio:project-id";
const GENERATE_TIMEOUT = 240_000;
const TEXT_TIMEOUT = 90_000;

export type CheckStatus = "idle" | "running" | "done" | "error";
export type CheckState = {
  status: CheckStatus;
  stages: ProgressStage[];
  report: NameCheckReport | null;
  error: string | null;
};

function newId(): string {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `proj_${suffix}`;
}

function validProjectId(id: unknown): id is string {
  return typeof id === "string" && /^proj_[A-Za-z0-9_-]{1,64}$/.test(id);
}

function getStoredId(): string | null {
  try {
    const id = window.localStorage.getItem(STORAGE_KEY);
    return validProjectId(id) ? id : null;
  } catch {
    return null;
  }
}

function storeId(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage is a convenience */
  }
}

export function emptyProfile(name = ""): BrandProfile {
  return { name, industry: "", audience: "", vibe: "Minimalist", colors: "", description: "" };
}

export function createEmptyProject(id = newId()): Project {
  const now = new Date().toISOString();
  return {
    id,
    schema: 3,
    createdAt: now,
    updatedAt: now,
    step: "intake",
    lockedName: null,
    mode: "",
    description: "",
    profile: emptyProfile(),
    logos: [],
    packaging: [],
    posts: [],
  };
}

function normalizeProject(raw: Partial<Project> | null | undefined, fallbackId: string): Project {
  if (!raw || typeof raw !== "object") return createEmptyProject(fallbackId);
  const now = new Date().toISOString();
  const step = raw.step && STUDIO_STEPS.includes(raw.step) ? raw.step : "intake";
  return {
    id: validProjectId(raw.id) ? raw.id : fallbackId,
    schema: 3,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
    step,
    lockedName: typeof raw.lockedName === "string" ? raw.lockedName : null,
    mode: raw.mode === "own" || raw.mode === "discover" ? raw.mode : "",
    description: typeof raw.description === "string" ? raw.description : "",
    profile: raw.profile ?? emptyProfile(),
    reportId: raw.reportId,
    report: raw.report,
    suggestions: Array.isArray(raw.suggestions) ? raw.suggestions : undefined,
    candidates: Array.isArray(raw.candidates) ? raw.candidates : undefined,
    kit: raw.kit ?? undefined,
    logos: Array.isArray(raw.logos) ? raw.logos : [],
    activeLogoId: raw.activeLogoId,
    packaging: Array.isArray(raw.packaging) ? raw.packaging : [],
    posts: Array.isArray(raw.posts) ? raw.posts : [],
  };
}

function initialStages(): ProgressStage[] {
  const count = BRAND_TLDS.length;
  return [
    { stage: "domains", status: "pending", completed: 0, total: count, message: `Waiting to check ${count} domains.` },
    { stage: "web", status: "pending", completed: 0, total: 1, message: "Waiting to search the web." },
    { stage: "registries", status: "pending", completed: 0, total: 3, message: "Waiting to check GitHub, npm and PyPI." },
    { stage: "verdict", status: "pending", completed: 0, total: 1, message: "Waiting to analyze conflicts." },
  ];
}

function versionFromConcept(concept: LogoConcept): LogoVersion {
  return {
    id: newId(),
    version: 1,
    concept: concept.id,
    label: concept.label,
    prompt: concept.prompt,
    asset: concept.asset,
    status: concept.status,
    note: concept.note,
    createdAt: new Date().toISOString(),
  };
}

function normalizeVersion(
  raw: LogoVersion,
  fallbackConcept: LogoConceptId,
  fallbackVersion: number,
): LogoVersion {
  return {
    id: raw.id || newId(),
    parentId: raw.parentId,
    version: Number.isFinite(raw.version) ? raw.version : fallbackVersion,
    concept: raw.concept ?? fallbackConcept,
    label: raw.label || "Revised concept",
    prompt: raw.prompt ?? "",
    asset: raw.asset ?? null,
    status: raw.status === "error" ? "error" : "ok",
    note: raw.note,
    createdAt: raw.createdAt || new Date().toISOString(),
  };
}

export function latestForConcept(logos: LogoVersion[], id: LogoConceptId): LogoVersion | null {
  let best: LogoVersion | null = null;
  for (const entry of logos) {
    if (entry.concept !== id) continue;
    if (!best || entry.version > best.version) best = entry;
  }
  return best;
}

export function historyForConcept(logos: LogoVersion[], id: LogoConceptId): LogoVersion[] {
  return logos
    .filter((entry) => entry.concept === id)
    .slice()
    .sort((a, b) => a.version - b.version);
}

export function useBrandingStudio() {
  const [status, setStatus] = useState<BrandingStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [project, setProject] = useState<Project>(() => {
    const id = typeof window !== "undefined" ? getStoredId() ?? newId() : newId();
    if (typeof window !== "undefined") storeId(id);
    return createEmptyProject(id);
  });

  const [check, setCheck] = useState<CheckState>(() => ({
    status: "idle",
    stages: initialStages(),
    report: null,
    error: null,
  }));
  const [suggestions, setSuggestions] = useState<NameSuggestion[]>([]);
  const [assets, setAssets] = useState<GeneratedAsset[]>([]);
  const [kits, setKits] = useState<BrandKit[]>([]);

  const busyRef = useRef(false);
  const controllers = useRef<Set<AbortController>>(new Set());
  const checkController = useRef<AbortController | null>(null);
  const checkRequest = useRef(0);
  const progressTimer = useRef<number | null>(null);
  const toastId = useRef(0);
  const toastTimers = useRef<number[]>([]);
  const saveTimer = useRef<number | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;

  const dismissToast = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (text: string, tone: ToastTone = "ok") => {
      const id = (toastId.current += 1);
      setToasts((previous) => [...previous.slice(-3), { id, text, tone }]);
      const timer = window.setTimeout(() => dismissToast(id), 3800);
      toastTimers.current.push(timer);
    },
    [dismissToast],
  );

  useEffect(
    () => () => {
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear();
      checkController.current?.abort();
      if (progressTimer.current !== null) window.clearInterval(progressTimer.current);
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
      for (const timer of toastTimers.current) window.clearTimeout(timer);
    },
    [],
  );

  const loadStatus = useCallback(async () => {
    const result = await request<BrandingStatus>("/api/branding/status");
    if (result.ok) {
      setStatus(result.data);
      setStatusError(null);
    } else {
      setStatusError(result.error);
    }
  }, []);

  const loadGallery = useCallback(async () => {
    const result = await request<{ assets: GeneratedAsset[]; kits: BrandKit[] }>("/api/branding/assets");
    if (result.ok) {
      setAssets(Array.isArray(result.data.assets) ? result.data.assets : []);
      setKits(Array.isArray(result.data.kits) ? result.data.kits : []);
    }
  }, []);

  const loadProject = useCallback(async () => {
    const id = getStoredId();
    if (id) {
      const result = await request<Partial<Project>>(
        `/api/branding/project?id=${encodeURIComponent(id)}`,
      );
      if (result.ok) {
        setLoadError(null);
        const next = normalizeProject(result.data, id);
        setProject(next);
        projectRef.current = next;
        if (Array.isArray(next.suggestions)) setSuggestions(next.suggestions);
        const report = next.report as NameCheckReport | undefined;
        if (report && typeof report === "object" && "verdict" in report) {
          setCheck({
            status: "done",
            stages: Array.isArray(report.stages) ? report.stages : initialStages(),
            report,
            error: null,
          });
        }
      } else if (result.status !== 404) {
        // Never overwrite saved work with an empty project after a failed load.
        setLoadError(result.error);
      }
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadGallery();
    void loadProject();
  }, [loadStatus, loadGallery, loadProject]);

  const saveNow = useCallback(async (next?: Project): Promise<boolean> => {
    if (loadError) return false;
    const payload = next ?? projectRef.current;
    const result = await request("/api/branding/project", { method: "PUT", body: payload });
    if (!result.ok) {
      setError(`Your changes could not be saved: ${result.error}`);
      return false;
    }
    setLoadError(null);
    return result.ok;
  }, [loadError]);

  // Debounced persistence for ordinary field edits.
  useEffect(() => {
    if (!hydrated) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void saveNow(projectRef.current);
    }, 650);
    return () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    };
  }, [project, hydrated, saveNow]);

  const patch = useCallback((updater: (previous: Project) => Project) => {
    setProject((previous) => updater(previous));
  }, []);

  const commitProject = useCallback(
    (next: Project) => {
      setProject(next);
      projectRef.current = next;
      void saveNow(next);
    },
    [saveNow],
  );

  /** Runs an action with a single busy lock, progress ticks and abort support. */
  const run = useCallback(
    async <T,>(
      label: string,
      total: number,
      fn: (signal: AbortSignal) => Promise<T | null>,
    ): Promise<T | null> => {
      if (busyRef.current) {
        notify("Another task is already running.", "info");
        return null;
      }
      busyRef.current = true;
      setBusy(label);
      setError(null);
      const controller = new AbortController();
      controllers.current.add(controller);
      if (total > 1) {
        setProgress({ current: 1, total });
        progressTimer.current = window.setInterval(() => {
          setProgress((previous) =>
            previous && previous.current < previous.total
              ? { ...previous, current: previous.current + 1 }
              : previous,
          );
        }, 2200);
      }
      try {
        return await fn(controller.signal);
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "That request failed.";
        setError(message);
        notify(message, "error");
        return null;
      } finally {
        controllers.current.delete(controller);
        if (progressTimer.current !== null) {
          window.clearInterval(progressTimer.current);
          progressTimer.current = null;
        }
        setProgress(null);
        setBusy(null);
        busyRef.current = false;
      }
    },
    [notify],
  );

  const fail = useCallback(
    (result: { ok: false; error: string; status: number }): null => {
      if (result.error === "cancelled") return null;
      setError(result.error);
      notify(result.error, "error");
      return null;
    },
    [notify],
  );

  /** Calls the 4-agent harness SSE master route with the cached research/design result. */
  const harnessRun = useCallback(
    async <T,>(label: string, total: number, body: Record<string, unknown>): Promise<T | null> => {
      const base = projectRef.current;
      if (!base.agencyKit || !base.dossier) {
        setError("Research the brand first so the harness can use its design system.");
        return null;
      }
      return run<T>(label, total, async (signal) => {
        const response = await requestSse<T>(
          "/api/branding/harness/master",
          {
            agencyKit: base.agencyKit,
            dossier: base.dossier,
            style: base.designStyle ?? "Swiss Minimalist",
            steps: base.imageSteps ?? 6,
            ...body,
          },
          (event, data) => {
            if (event === "progress") {
              const row = data as { done?: number; total?: number };
              if (typeof row?.done === "number" && typeof row?.total === "number") {
                setProgress({ current: row.done, total: row.total });
              }
            }
          },
          signal,
          GENERATE_TIMEOUT,
        );
        if (!response.ok) return fail(response);
        return response.data;
      });
    },
    [run, fail],
  );

  const storeReport = useCallback(
    (report: NameCheckReport) => {
      const names: NameSuggestion[] = (report.suggestions ?? []).map((name) => ({
        name,
        rationale: "",
      }));
      patch((previous) => ({
        ...previous,
        report,
        reportId: report.id,
        suggestions: names.length > 0 ? names : previous.suggestions,
      }));
    },
    [patch],
  );

  /** Availability check with the same SSE contract as the standalone checker. */
  const checkName = useCallback(
    async (name: string, options: { force?: boolean; description?: string } = {}): Promise<void> => {
      const clean = name.replace(/\s+/g, " ").trim();
      if (clean.length < 2) {
        setCheck((previous) => ({
          ...previous,
          status: "error",
          error: "Enter a brand name with at least 2 characters.",
        }));
        return;
      }

      checkController.current?.abort();
      const controller = new AbortController();
      checkController.current = controller;
      const requestId = checkRequest.current + 1;
      checkRequest.current = requestId;
      const isCurrent = () => checkRequest.current === requestId;
      setCheck({ status: "running", stages: initialStages(), report: null, error: null });

      try {
        const response = await fetch("/api/branding/names/check?stream=1", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            name: clean,
            tlds: [...BRAND_TLDS],
            force: options.force === true,
            description: options.description ?? projectRef.current.description,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          const payload: unknown = await response.json().catch(() => null);
          const message = friendlyError(response.status, errorMessage(payload));
          if (isCurrent()) setCheck((previous) => ({ ...previous, status: "error", error: message }));
          return;
        }

        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("text/event-stream")) {
          const report = (await response.json()) as NameCheckReport;
          if (!isCurrent()) return;
          setCheck({
            status: "done",
            stages: Array.isArray(report.stages) ? report.stages : initialStages(),
            report,
            error: null,
          });
          storeReport(report);
          return;
        }

        let receivedReport = false;
        await readSse(response, (frame) => {
          if (!isCurrent()) return;
          if (frame.event === "stage") {
            try {
              const stage = JSON.parse(frame.data) as ProgressStage;
              setCheck((previous) => ({
                ...previous,
                stages: previous.stages.map((entry) => (entry.stage === stage.stage ? stage : entry)),
              }));
            } catch {
              /* ignore malformed progress */
            }
            return;
          }
          if (frame.event === "report") {
            try {
              const report = JSON.parse(frame.data) as NameCheckReport;
              receivedReport = true;
              setCheck({
                status: "done",
                stages: Array.isArray(report.stages) ? report.stages : initialStages(),
                report,
                error: null,
              });
              storeReport(report);
            } catch {
              /* ignore malformed report */
            }
            return;
          }
          if (frame.event === "error") {
            try {
              const payload = JSON.parse(frame.data) as { message?: unknown };
              setCheck((previous) => ({
                ...previous,
                status: "error",
                error:
                  typeof payload.message === "string"
                    ? payload.message
                    : "The check could not be completed.",
              }));
            } catch {
              setCheck((previous) => ({
                ...previous,
                status: "error",
                error: "The check could not be completed.",
              }));
            }
          }
        });

        if (isCurrent() && !receivedReport) {
          setCheck((previous) => ({
            ...previous,
            status: "error",
            error: "The check ended before a report was produced. Try again.",
          }));
        }
      } catch (caught) {
        if (!isCurrent()) return;
        if (caught instanceof DOMException && caught.name === "AbortError") {
          setCheck((previous) => ({ ...previous, status: "idle" }));
          return;
        }
        setCheck((previous) => ({
          ...previous,
          status: "error",
          error: friendlyError(0, caught instanceof Error ? caught.message : ""),
        }));
      }
    },
    [storeReport],
  );

  const cancelCheck = useCallback(() => {
    checkController.current?.abort();
    checkController.current = null;
    checkRequest.current += 1;
    setCheck((previous) => ({ ...previous, status: "idle" }));
  }, []);

  const suggestNames = useCallback(
    async (input: { description: string; industry?: string; audience?: string }): Promise<NameSuggestion[]> => {
      const result = await run<{ names: NameSuggestion[] }>("Generating ten name ideas…", 1, async (signal) => {
        const response = await request<{ names: NameSuggestion[] }>("/api/branding/names/suggest", {
          body: input,
          signal,
          timeoutMs: TEXT_TIMEOUT,
        });
        if (!response.ok) return fail(response);
        return response.data;
      });
      const names = Array.isArray(result?.names) ? result.names.slice(0, 10) : [];
      if (names.length > 0) {
        setSuggestions(names);
        patch((previous) => ({ ...previous, suggestions: names, candidates: names }));
      }
      return names;
    },
    [run, fail, patch],
  );

  const generateKit = useCallback(
    async (
      profileInput: BrandProfile,
      baseOverride?: Project,
      report?: NameCheckReport | null,
    ): Promise<BrandKit | null> => {
      const result = await run<{ dossier: ResearchDossier; agencyKit: AgencyBrandKit }>(
        "Researching your market and designing the brand kit…",
        2,
        async (signal) => {
          const response = await request<{ dossier: ResearchDossier; agencyKit: AgencyBrandKit }>(
            "/api/branding/harness/research",
            {
              body: {
                profile: profileInput,
                report: report ?? null,
                style: (baseOverride ?? projectRef.current).designStyle ?? "Swiss Minimalist",
                steps: (baseOverride ?? projectRef.current).imageSteps ?? 6,
              },
              signal,
              timeoutMs: GENERATE_TIMEOUT,
            },
          );
          if (!response.ok) return fail(response);
          return response.data;
        },
      );
      if (!result) return null;
      const base = baseOverride ?? projectRef.current;
      const next: Project = {
        ...base,
        profile: profileInput,
        description: profileInput.description || base.description,
        kit: result.agencyKit.kit,
        dossier: result.dossier,
        agencyKit: result.agencyKit,
        logos: [],
        activeLogoId: undefined,
        packaging: [],
        posts: [],
        step: "kit",
      };
      commitProject(next);
      void loadGallery();
      notify("Agency brand kit ready — research, design and QA complete");
      return result.agencyKit.kit;
    },
    [run, fail, commitProject, loadGallery, notify],
  );

  const lockAndBuild = useCallback(
    async (name: string, report?: NameCheckReport | null): Promise<void> => {
      const clean = name.trim();
      if (!clean) return;
      const base = projectRef.current;
      const profile: BrandProfile = {
        ...base.profile,
        name: clean,
        description: base.description || base.profile.description,
      };
      const next: Project = {
        ...base,
        lockedName: clean,
        mode: base.mode || "own",
        profile,
        report: report ?? base.report,
        reportId: report?.id ?? base.reportId,
        ...(report && report.verdict !== "clear"
          ? { nameCheckOverride: { name: clean, verdict: report.verdict, at: new Date().toISOString() } }
          : {}),
        step: "kit",
      };
      commitProject(next);
      notify(`${clean} locked in — researching and building your kit`);
      await generateKit(profile, next, report);
    },
    [commitProject, notify, generateKit],
  );

  const generateLogos = useCallback(async (): Promise<LogoGenerationResult | null> => {
    const base = projectRef.current;
    const kit = base.kit;
    if (!kit) return null;
    const result = await harnessRun<{ logos: { concepts: LogoConcept[] } }>(
      "Architecting six symbolism-rich logo concepts…",
      6,
      { selection: { logos: true } },
    );
    if (!result?.logos || !Array.isArray(result.logos.concepts)) return null;
    const concepts: LogoConcept[] = result.logos.concepts;
    const versions = concepts.map(versionFromConcept);
    const firstOk = versions.find((entry) => entry.asset);
    const next: Project = {
      ...base,
      logos: versions,
      activeLogoId: firstOk?.id,
      step: "logos",
    };
    commitProject(next);
    void loadGallery();
    if (versions.length === 0 || versions.every((entry) => entry.status !== "ok" || !entry.asset)) {
      const message = versions.find((entry) => entry.note)?.note ?? "Logo generation failed.";
      setError(message);
      notify(message, "error");
    } else {
      notify(`${versions.length} logo concepts ready`);
    }
    return { kitId: kit.id, concepts, model: "gemini-harness" };
  }, [run, fail, commitProject, loadGallery, notify]);

  const reviseLogo = useCallback(
    async (source: LogoVersion, note: string): Promise<LogoVersion | null> => {
      const asset = source.asset;
      const base = projectRef.current;
      const kit = base.kit;
      if (!asset || !kit || note.trim().length < 3) return null;
      const result = await harnessRun<{ version: LogoVersion; engineeredPrompts: EngineeredPrompt[] }>(
        "Revising with the harness…",
        1,
        {
          revision: {
            referenceAssetId: asset.id,
            note: note.trim(),
            concept: source.concept,
            parentId: source.id,
            version: source.version + 1,
            knownVersions: base.logos.filter((v) => v.concept === source.concept).map((v) => v.version),
          },
        },
      );
      if (!result?.version) return null;
      const version = normalizeVersion(result.version, source.concept, source.version + 1);
      const engineered = result.engineeredPrompts?.[0];
      if (engineered) version.engineeredPrompt = engineered;
      commitProject({ ...base, logos: [...base.logos, version], activeLogoId: version.id });
      void loadGallery();
      notify(`Version v${version.version} ready`);
      return version;
    },
    [run, fail, commitProject, loadGallery, notify],
  );

  const setActiveLogo = useCallback(
    (id: string) => {
      patch((previous) => ({ ...previous, activeLogoId: id }));
    },
    [patch],
  );

  const generatePackaging = useCallback(
    async (kind: PackagingKind, notes?: string): Promise<PackagingItem | null> => {
      const base = projectRef.current;
      const kit = base.kit;
      if (!kit) return null;
      const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
      const result = await harnessRun<{ packaging: { items: PackagingItem[] } }>(
        "Designing packaging with the harness…",
        1,
        { selection: { packaging: [kind] }, logoAssetId },
      );
      const item = result?.packaging?.items?.[0] ?? null;
      if (!item) return null;
      const current = projectRef.current;
      commitProject({ ...current, packaging: [...current.packaging, item] });
      void loadGallery();
      notify(`${kind} mockup ready`);
      return item;
    },
    [run, fail, harnessRun, commitProject, loadGallery, notify],
  );

  const generatePackagingVarieties = useCallback(
    async (kind: PackagingKind, count: 3 | 4): Promise<PackagingItem[]> => {
      const base = projectRef.current;
      const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
      const result = await harnessRun<{ packaging: { items: PackagingItem[] } }>(
        `Generating ${count} ${kind} varieties…`,
        count,
        { selection: { packaging: Array.from({ length: count }, () => kind) }, logoAssetId },
      );
      const items = result?.packaging?.items ?? [];
      if (items.length > 0) {
        commitProject({ ...projectRef.current, packaging: [...projectRef.current.packaging, ...items] });
        void loadGallery();
        notify(`${items.length} ${kind} varieties ready`);
      }
      return items;
    },
    [harnessRun, commitProject, loadGallery, notify],
  );

  const generatePackagingPack = useCallback(async (): Promise<PackagingItem[]> => {
    const base = projectRef.current;
    const kit = base.kit;
    if (!kit) return [];
    const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
    const result = await harnessRun<{ packaging: { items: PackagingItem[] } }>(
      "Generating four packaging mockups with the harness…",
      4,
      { selection: { packaging: [...PACKAGING_KINDS] }, logoAssetId },
    );
    const items = Array.isArray(result?.packaging?.items) ? result.packaging.items : [];
    if (items.length > 0) {
      const current = projectRef.current;
      commitProject({ ...current, packaging: [...current.packaging, ...items] });
      void loadGallery();
      if (items.some((item) => item.status === "ok" && item.asset)) notify("Full packaging pack ready");
      else setError("Every packaging item failed. No placeholder artwork was created.");
    }
    return items;
  }, [run, fail, commitProject, loadGallery, notify]);

  const generatePost = useCallback(
    async (postType: PostType, aspectRatio: AspectRatio): Promise<SocialPost | null> => {
      const base = projectRef.current;
      const kit = base.kit;
      const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
      if (!kit || !logoAssetId) return null;
      const result = await harnessRun<{ posts: { posts: SocialPost[] } }>(
        "Designing your social post with the harness…",
        1,
        { selection: { posts: [{ postType, aspectRatio }] }, logoAssetId },
      );
      const post = result?.posts?.posts?.[0] ?? null;
      if (!post) return null;
      const current = projectRef.current;
      commitProject({ ...current, posts: [...current.posts, post] });
      void loadGallery();
      notify("Social post ready");
      return post;
    },
    [run, fail, harnessRun, commitProject, loadGallery, notify],
  );

  const generatePostVarieties = useCallback(
    async (postType: PostType, aspectRatio: AspectRatio, count: 3 | 4): Promise<SocialPost[]> => {
      const base = projectRef.current;
      const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
      if (!logoAssetId) return [];
      const result = await harnessRun<{ posts: { posts: SocialPost[] } }>(
        `Generating ${count} ${postType} varieties…`,
        count,
        {
          selection: { posts: Array.from({ length: count }, () => ({ postType, aspectRatio })) },
          logoAssetId,
        },
      );
      const posts = result?.posts?.posts ?? [];
      if (posts.length > 0) {
        commitProject({ ...projectRef.current, posts: [...projectRef.current.posts, ...posts] });
        void loadGallery();
        notify(`${posts.length} post varieties ready`);
      }
      return posts;
    },
    [harnessRun, commitProject, loadGallery, notify],
  );

  const generatePostsPack = useCallback(async (): Promise<SocialPost[]> => {
    const base = projectRef.current;
    const kit = base.kit;
    const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
    if (!kit || !logoAssetId) return [];
    const postSelection = POST_TYPES.map((postType) => ({
      postType,
      aspectRatio: (postType === "Instagram Story / Reel Cover" ? "9:16"
        : postType === "Brand Cover / Web Banner" ? "16:9" : "1:1") as AspectRatio,
    }));
    const result = await harnessRun<{ posts: { posts: SocialPost[] } }>(
      "Generating a full social pack with the harness…",
      6,
      { selection: { posts: postSelection }, logoAssetId },
    );
    const posts = Array.isArray(result?.posts?.posts) ? result.posts.posts : [];
    if (posts.length > 0) {
      const current = projectRef.current;
      commitProject({ ...current, posts: [...current.posts, ...posts] });
      void loadGallery();
      if (posts.some((post) => post.status === "ok" && post.asset)) notify("Full social pack ready");
      else setError("Every social post failed. No placeholder artwork was created.");
    }
    return posts;
  }, [run, fail, commitProject, loadGallery, notify]);

  const generateMasterPack = useCallback(async (): Promise<boolean> => {
    const base = projectRef.current;
    if (!base.kit) return false;
    const logoAssetId = base.logos.find((entry) => entry.id === base.activeLogoId)?.asset?.id;
    const postSelection = POST_TYPES.map((postType) => ({
      postType,
      aspectRatio: (postType === "Instagram Story / Reel Cover" ? "9:16"
        : postType === "Brand Cover / Web Banner" ? "16:9" : "1:1") as AspectRatio,
    }));
    const result = await harnessRun<{
      logos?: { concepts: LogoConcept[] };
      packaging?: { items: PackagingItem[] };
      posts?: { posts: SocialPost[] };
    }>(
      "Generating the full Brand Master Pack…",
      10,
      {
        selection: {
          logos: true,
          packaging: [...PACKAGING_KINDS],
          posts: postSelection,
          varietyCount: base.varietyCount ?? 3,
        },
        logoAssetId,
      },
    );
    if (!result) return false;
    const current = projectRef.current;
    const versions = (result.logos?.concepts ?? []).map(versionFromConcept);
    const packaging = result.packaging?.items ?? [];
    const posts = result.posts?.posts ?? [];
    commitProject({
      ...current,
      logos: [...current.logos, ...versions],
      activeLogoId: current.activeLogoId ?? versions.find((entry) => entry.asset)?.id,
      packaging: [...current.packaging, ...packaging],
      posts: [...current.posts, ...posts],
      step: "assets",
    });
    void loadGallery();
    notify("Brand Master Pack ready — every asset is downloadable");
    return true;
  }, [harnessRun, commitProject, loadGallery, notify]);

  const setVarietyCount = useCallback((count: 3 | 4) => {
    patch((previous) => ({ ...previous, varietyCount: count }));
  }, [patch]);

  const setDesignStyle = useCallback((style: DesignMasterStyle) => {
    patch((previous) => ({ ...previous, designStyle: style }));
  }, [patch]);

  const setImageSteps = useCallback((steps: QualitySteps) => {
    patch((previous) => ({ ...previous, imageSteps: steps }));
  }, [patch]);

  const setProfileField = useCallback(
    <K extends keyof BrandProfile>(key: K, value: BrandProfile[K]) => {
      patch((previous) => ({
        ...previous,
        profile: { ...previous.profile, [key]: value },
        description: key === "description" ? String(value) : previous.description,
      }));
    },
    [patch],
  );

  const setMode = useCallback(
    (mode: "own" | "discover") => {
      patch((previous) => ({ ...previous, mode }));
    },
    [patch],
  );

  const setStep = useCallback(
    (step: StudioStep) => {
      patch((previous) => ({ ...previous, step }));
    },
    [patch],
  );

  const resetProject = useCallback(() => {
    const id = newId();
    storeId(id);
    const fresh = createEmptyProject(id);
    commitProject(fresh);
    setSuggestions([]);
    setCheck({ status: "idle", stages: initialStages(), report: null, error: null });
    setError(null);
    notify("Started a fresh brand project", "info");
  }, [commitProject, notify]);

  const downloadBrandBook = useCallback(
    (format: "html" | "json") => {
      const kit = projectRef.current.kit;
      if (!kit) return;
      const base = `brand-book-${slugify(kit.profile.name)}`;
      if (format === "html") {
        downloadText(`${base}.html`, buildBrandBookHtml(kit), "text/html");
      } else {
        downloadText(`${base}.json`, buildBrandBookJson(kit), "application/json");
      }
      notify(`Brand Book ${format.toUpperCase()} downloaded`);
    },
    [notify],
  );

  const activeLogo = useMemo(
    () => project.logos.find((entry) => entry.id === project.activeLogoId) ?? null,
    [project.logos, project.activeLogoId],
  );
  const activeAsset = activeLogo?.asset ?? null;

  /** Bundles the Brand Book, active logo, packaging and posts into one ZIP. */
  const downloadAllAssets = useCallback(async (): Promise<void> => {
    const projectNow = projectRef.current;
    const kit = projectNow.kit;
    if (!kit) return;
    const encoder = new TextEncoder();
    const files: ZipFile[] = [
      { name: "brand-book.html", data: encoder.encode(buildBrandBookHtml(kit)) },
      { name: "brand-tokens.json", data: encoder.encode(buildBrandBookJson(kit)) },
    ];
    const entries: { label: string; url: string; mime: string }[] = [];
    if (activeAsset) entries.push({ label: "active-logo", url: activeAsset.url, mime: activeAsset.mime });
    for (const item of projectNow.packaging) {
      if (item.asset) entries.push({ label: `packaging-${item.kind}-${item.id}`, url: item.asset.url, mime: item.asset.mime });
    }
    for (const post of projectNow.posts) {
      if (post.asset) entries.push({ label: `post-${post.postType}-${post.id}`, url: post.asset.url, mime: post.asset.mime });
    }
    for (const entry of entries) {
      try {
        const response = await fetch(entry.url);
        if (!response.ok) continue;
        const extension = entry.mime === "image/png" ? "png" : entry.mime === "image/webp" ? "webp" : "jpg";
        files.push({
          name: `${entry.label.replace(/[^A-Za-z0-9_-]+/g, "-")}.${extension}`,
          data: new Uint8Array(await response.arrayBuffer()),
        });
      } catch {
        // A missing asset is skipped; the rest of the bundle still downloads.
      }
    }
    const url = URL.createObjectURL(buildZip(files));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${slugify(kit.profile.name)}-brand-assets.zip`;
    anchor.click();
    URL.revokeObjectURL(url);
    notify(`Bundled ${files.length} files`);
  }, [activeAsset, notify]);

  /** Generates (once) and stores a transparent PNG cutout for a logo asset. */
  const ensureCutout = useCallback(
    async (asset: GeneratedAsset): Promise<string | null> => {
      if (asset.cutoutUrl) return asset.cutoutUrl;
      try {
        const blob = await makeTransparentCutout(asset.url);
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
          reader.onerror = () => reject(new Error("Could not read the cutout."));
          reader.readAsDataURL(blob);
        });
        const response = await request<{ asset: GeneratedAsset }>(
          `/api/branding/assets/${asset.id}/cutout`,
          { body: { png: base64 }, timeoutMs: 60_000 },
        );
        if (!response.ok) return null;
        const url = response.data.asset.url;
        patch((previous) => ({
          ...previous,
          logos: previous.logos.map((version) =>
            version.asset?.id === asset.id
              ? { ...version, asset: { ...version.asset, cutoutUrl: url } }
              : version,
          ),
          packaging: previous.packaging.map((item) =>
            item.asset?.id === asset.id
              ? { ...item, asset: { ...item.asset, cutoutUrl: url } }
              : item,
          ),
          posts: previous.posts.map((post) =>
            post.asset?.id === asset.id
              ? { ...post, asset: { ...post.asset, cutoutUrl: url } }
              : post,
          ),
        }));
        void loadGallery();
        return url;
      } catch {
        return null;
      }
    },
    [patch, loadGallery],
  );

  const conceptCards = useMemo(
    () =>
      LOGO_CONCEPT_IDS.map((id) => latestForConcept(project.logos, id)).filter(
        (entry): entry is LogoVersion => entry !== null,
      ),
    [project.logos],
  );

  return {
    // status / loading
    status,
    statusError,
    busy,
    progress,
    error,
    setError,
    hydrated,
    loadError,
    reloadProject: loadProject,
    // persistence
    project,
    saveNow,
    resetProject,
    // intake
    check,
    checkName,
    cancelCheck,
    suggestions,
    suggestNames,
    setProfileField,
    setMode,
    setStep,
    lockAndBuild,
    // kit
    generateKit,
    downloadBrandBook,
    downloadAllAssets,
    ensureCutout,
    // logos
    conceptCards,
    activeLogo,
    activeAsset,
    generateLogos,
    reviseLogo,
    setActiveLogo,
    // assets
    generatePackaging,
    generatePackagingVarieties,
    generatePackagingPack,
    generatePost,
    generatePostVarieties,
    generatePostsPack,
    generateMasterPack,
    setVarietyCount,
    setDesignStyle,
    setImageSteps,
    // gallery / toasts
    assets,
    kits,
    toasts,
    notify,
    dismissToast,
  };
}

export type StudioApi = ReturnType<typeof useBrandingStudio>;
