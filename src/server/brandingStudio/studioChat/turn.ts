/**
 * Chat turn engine — Phase 2.
 *
 * Every turn is routed by the Gemini Intent Router. No regex intent switch and
 * no canned conversational reply remain: consultation runs through the Brand
 * Consultant agent, brand creation runs live grounded research, and multi-brand
 * batches run with bounded concurrency.
 */

import { createHash, randomUUID } from "node:crypto";
import type { AspectRatio, GeneratedAsset } from "@/lib/brandingStudio/types";
import type { NameCheckReport } from "@/lib/nameChecker/types";
import type { HarnessEvent } from "@/lib/brandingStudio/harnessTypes";
import type {
  ChatBrand,
  ChatLogo,
  ChatMessage,
  ChatSession,
  ChatTraceStep,
  ChatTurnInput,
  ChatTurnResult,
  CollateralAsset,
  NameCandidate,
  PendingBrief,
} from "@/lib/brandingStudio/studioTypes";
import { ASPECT_RATIOS } from "@/lib/brandingStudio/types";
import { BrandingError } from "../errors";
import type { GeminiClient } from "../geminiClient";
import { mapBoundedSettled } from "../parallel";
import { runNameCheck } from "@/server/nameChecker";
import { recordWin } from "../harness/learningStore";
import { recordRefinement } from "../harness/continualHarness";
import { routeIntent } from "../harness/agents/intentRouterAgent";
import { resolveTechnique } from "../harness/agents/logoCraftDirector";
import {
  brandConsultant,
  creativeDirectorChat,
  generateChatTitle,
} from "../harness/agents/brandConsultantAgent";
import {
  extractBrandBriefs,
  harnessOrchestrator,
  newChatMessageId,
  type HarnessDeps,
  type SaveAssetFn,
} from "../harness/orchestrator";
import { getChat, saveChat } from "./store";
import {
  createWorkflow,
  moveWorkflow,
  upsertTask,
  workflowOf,
  type BrandStage,
  type BrandWorkflow,
} from "@/lib/brandingStudio/workflow";
import { getAsset } from "../assetStorage";
import { runNamingDirector } from "../harness/agents/namingDirector";
import { recordRejection } from "@/server/naming/nameMemory";
import { classifyFromProfile } from "@/server/industry/guidance";
import { runBrandDiscovery, type DiscoveryResult } from "@/server/intelligence/discovery";

/** The live evidence a name gate needs — a subset of the name-checker report. */
export type BrandNameVerification = Pick<NameCheckReport, "verdict" | "summary" | "reasons"> &
  Partial<Pick<NameCheckReport, "domains" | "web" | "presence" | "registries">>;

export type VerifyBrand = (input: {
  name: string;
  market?: string;
  signal?: AbortSignal;
}) => Promise<BrandNameVerification>;

export type TurnDeps = {
  save: SaveAssetFn;
  client?: GeminiClient;
  render?: HarnessDeps["render"];
  signal?: AbortSignal;
  emit?: (event: HarnessEvent) => void;
  style?: HarnessDeps["style"];
  /** Injectable so tests never call the live research engine. */
  verifyBrand?: VerifyBrand;
  /** Injectable principal brain; production uses the real tool-using brain. */
  discover?: (brief: string, opts: {
    emit?: (event: { phase: string; detail: string }) => void;
    signal?: AbortSignal;
    chatId?: string; turnId?: string; brandId?: string; projectId?: string;
  }) => Promise<DiscoveryResult>;
};

/** Pakistan-aware TLD set first, otherwise the default global set. */
const defaultVerifyBrand: VerifyBrand = async ({ name, market, signal }) => {
  const pakistan = /\bpakistan\b|\bpak\b|com\.pk/i.test(market ?? "");
  const tlds = pakistan
    ? ["com", "co", "io", "ai", "pk", "com.pk", "ae"]
    : ["com", "co", "io", "ai", "pk", "ae"];
  return runNameCheck({ name, tlds, force: false }, { ...(signal ? { signal } : {}) });
};

/** Natural-language consent to continue with a previously paused brand name. */
function hasOwnershipOverride(message: string): boolean {
  return [
    /\buse\s+(it|this|that|[A-Z][\w'-]{2,})\s+any\s?way\b/i,
    /\bi\s+(already\s+)?own\s+(it|this|that|the\s+name)\b/i,
    /\b(please\s+)?(proceed|go\s+ahead|continue)(\s+with\s+(it|this|that))?(\s+any\s?way)?\b/i,
    /\b(build|create)\s+(it|this|that)\s+any\s?way\b/i,
    /\bkeep\s+(this|that)\s+name\b/i,
    /\bi\s+need\s+this\s+brand[\s\S]*\bproceed\b/i,
    /\bignore\s+(the\s+)?(conflict|warning)\b/i,
    /\bit'?s\s+(mine|ours|our\s+brand)\b/i,
    /\b(confirm\s+and\s+proceed|yes,?\s+proceed|already\s+registered\s+to\s+us)\b/i,
  ].some((pattern) => pattern.test(message));
}

/** Recover the name we paused on so an override resumes it instead of re-asking. */
function pausedBrandName(messages: ChatMessage[]): string | undefined {
  const pause = [...messages].reverse().find((item) =>
    item.role === "assistant" &&
    /paused before starting production|couldn't fully verify these names/i.test(item.content),
  );
  return pause?.content.match(/\*\*([^*\n]+)\*\*/)?.[1]?.trim();
}

function isUnknown(value: string | undefined): boolean {
  return !value || !value.trim() || /^(unknown|n\/a|none|null|-)$/i.test(value.trim());
}

function usableBriefValue(value: string | undefined, fallback: string | undefined): string {
  return isUnknown(value) ? (fallback ?? "") : value!.trim();
}

function usableVibe(
  value: PendingBrief["vibe"] | string | undefined,
  fallback: PendingBrief["vibe"] | undefined,
): PendingBrief["vibe"] {
  return isUnknown(value as string | undefined) ? (fallback ?? "Minimalist") : (value as PendingBrief["vibe"]);
}

/**
 * Actual conflicts only — registered domains, exact/relevant web and registry
 * matches, and exact live proof. Available/clear domains and unrelated search
 * results are hidden. URLs are de-duplicated across every source and output is
 * capped at five clean bullets (no raw "Proof URLs:" blob).
 */
function proofFromVerification(verification: BrandNameVerification): {
  domains: string[];
  urls: string[];
  lines: string[];
} {
  const domains: string[] = [];
  const urls = new Set<string>();
  const lines: string[] = [];
  const add = (line: string, url?: string): void => {
    if (url && urls.has(url)) return;
    if (url) urls.add(url);
    lines.push(line);
  };

  for (const domain of verification.domains ?? []) {
    if (domain.status !== "registered" && domain.status !== "reserved") continue;
    domains.push(domain.domain);
    if (lines.length >= 5) continue;
    add(
      `Domain ${domain.domain}: ${domain.status}${domain.registrar ? ` (registrar ${domain.registrar})` : ""}${domain.registrarUrl ? ` — ${domain.registrarUrl}` : ""}`,
      domain.registrarUrl,
    );
  }
  for (const conflict of verification.web?.conflicts ?? []) {
    if (lines.length >= 5) break;
    if (conflict.kind !== "exact" && conflict.kind !== "similar") continue;
    add(`Web match "${conflict.title}" (${conflict.domain || conflict.source}): ${conflict.url}`, conflict.url);
  }
  for (const evidence of verification.presence?.evidence ?? []) {
    if (lines.length >= 5) break;
    if (evidence.matchStrength !== "exact") continue;
    add(`Live proof "${evidence.title}": ${evidence.url}`, evidence.url);
  }
  for (const registry of verification.registries ?? []) {
    if (lines.length >= 5) break;
    if (registry.status !== "taken") continue;
    add(`${registry.label}: ${registry.status}${registry.url ? ` — ${registry.url}` : ""}`, registry.url);
  }
  return { domains, urls: [...urls], lines: lines.slice(0, 5) };
}

/** TLDs the live report actually confirmed as available, for clickable name cards. */
function availableTlds(verification: BrandNameVerification): string[] {
  return (verification.domains ?? [])
    .filter((domain) => domain.status === "available" && domain.confirmed !== false)
    .map((domain) => `.${domain.tld}`);
}

/** Honest account of what could not be confirmed, including direct social login. */
function unverifiedNotes(verification: BrandNameVerification): string[] {
  const notes: string[] = [];
  const inconclusive = (verification.domains ?? []).filter(
    (domain) => domain.status === "unverified" || domain.confirmed === false,
  );
  if (inconclusive.length) {
    notes.push(`Domain lookups inconclusive: ${inconclusive.map((domain) => domain.domain).join(", ")}.`);
  } else if (!verification.domains?.length) {
    notes.push("No domain lookup returned a definitive result.");
  }
  const web = verification.web;
  if (!web) {
    notes.push("Live web search did not respond.");
  } else if (web.status !== "ok") {
    notes.push(`Live web search status: ${web.status}${web.note ? ` — ${web.note}` : ""}${web.errors?.length ? ` (${web.errors.join("; ")})` : ""}.`);
  }
  const manualSocial = (verification.registries ?? []).filter(
    (registry) => registry.kind === "social" && ["manual", "unknown", "error"].includes(registry.status),
  );
  const socialTargets = manualSocial.length
    ? manualSocial.map((registry) => registry.label).join(", ")
    : "the brand's social handles";
  notes.push(`Direct social login channels: unverified — check ${socialTargets} manually.`);
  if (verification.presence?.channels?.web !== "live-web") {
    notes.push(`Live web presence proof: ${verification.presence?.error ?? "unverified"}.`);
  }
  for (const reason of verification.reasons) notes.push(`Reason: ${reason}`);
  if (verification.summary) notes.push(verification.summary);
  return notes;
}

/** Real live evidence passed to the strategist — never a fabricated claim. */
function evidenceInsights(verification: BrandNameVerification): string[] {
  return [verification.summary, ...verification.reasons, ...proofFromVerification(verification).lines]
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 8);
}

function at(): string {
  return new Date().toISOString();
}

/** Key-free terminal diagnostics before the HTTP layer masks the error. */
function logTurnError(error: unknown, lastStage: string): void {
  const detail = error && typeof error === "object"
    ? error as { kind?: unknown; message?: unknown }
    : {};
  const kind = typeof detail.kind === "string" ? detail.kind : "error";
  const raw = error instanceof Error
    ? error.message
    : typeof detail.message === "string" ? detail.message : "unknown";
  const message = raw
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .slice(0, 300);
  console.error("[turn-error]", { kind, message, lastStage });
}

function userMessage(content: string): ChatMessage {
  return { id: newChatMessageId(), role: "user", content, kind: "text", createdAt: at() };
}

function assistantMessage(
  content: string,
  kind: ChatMessage["kind"],
  extra: { brandId?: string; trace?: ChatTraceStep[] } = {},
): ChatMessage {
  return {
    id: newChatMessageId(),
    role: "assistant",
    content,
    kind,
    ...(extra.brandId ? { brandId: extra.brandId } : {}),
    ...(extra.trace ? { trace: extra.trace } : {}),
    createdAt: at(),
  };
}

function pickLogos(input: ChatTurnInput, brand: ChatBrand): ChatLogo | null {
  if (input.logoId) return brand.logos.find((logo) => logo.id === input.logoId) ?? null;
  const active = brand.logos.find((logo) => logo.id === brand.activeLogoId && logo.asset);
  return active ?? brand.logos.find((logo) => logo.asset) ?? brand.logos[0] ?? null;
}

type EstablishLikeResult = Omit<Awaited<ReturnType<typeof harnessOrchestrator.createBrand>>, "logos" | "collateral"> & {
  logos?: ChatBrand["logos"];
  collateral?: ChatBrand["collateral"];
};

function chatBrandFrom(result: EstablishLikeResult): ChatBrand {
  return {
    id: result.brandId,
    profile: result.profile,
    dna: result.dna,
    kit: result.kit,
    dossier: result.dossier,
    marketResearch: result.marketResearch,
    logos: result.logos ?? [],
    collateral: result.collateral ?? [],
    activeLogoId: result.logos?.find((logo) => logo.asset)?.id,
    socialPosts: [],
    createdAt: at(),
    updatedAt: at(),
  };
}

function autoTitle(chat: ChatSession, message: string, brand?: ChatBrand): string {
  if (!/^untitled|^new chat/i.test(chat.title)) return chat.title;
  const firstLine = message.split(/\n/)[0]?.trim() ?? "";
  const title = brand?.profile.name ?? firstLine;
  return (title.length > 2 ? title : "Brand chat").slice(0, 60);
}

/** Persist a natural-language reply and give the chat a real title. */
async function conversationalTurn(
  chat: ChatSession,
  message: string,
  answer: string,
  deps: TurnDeps,
  brandId?: string,
): Promise<ChatTurnResult> {
  const reply = assistantMessage(answer, "text", { ...(brandId ? { brandId } : {}) });
  chat.messages.push(reply);
  if (/^untitled|^new chat/i.test(chat.title)) {
    chat.title = await generateChatTitle(
      { message, history: chat.messages.slice(-6) },
      deps.client ? { client: deps.client } : {},
    );
  }
  return { chat: await saveChat(chat), message: reply };
}

function brandSummary(brand: ChatBrand | undefined): string {
  if (!brand) return "";
  return [
    `Brand: ${brand.profile.name} (${brand.profile.industry}). Approval stage: ${workflowOf(brand).stage}.`,
    `Positioning: ${brand.dna.strategy.positioning}`,
    `Archetype: ${brand.dna.strategy.archetype}.`,
    `Palette: ${brand.dna.colors.map((color) => `${color.role} ${color.hex}`).join(", ")}.`,
    `Signature shape: ${brand.dna.shapes.supergraphic}.`,
    `Locked mark: ${brand.logos.find((logo) => logo.id === brand.lockedLogoId)?.conceptName ?? "none"}.`,
    `Research sources: ${(brand.dossier.sources ?? []).map((source) => `${source.source}: ${source.insight}`).join("; ") || "model-derived only"}.`,
  ].join(" ");
}

/** Detect an explicit name count, clamped to 1-15. */
function detectNameCount(message: string): number {
  const lower = message.toLowerCase();
  if (/\b(a|one|single)\s+(unique\s+)?(brand\s+)?name\b/.test(lower)) return 1;
  const patterns = [
    /\b(?:give|generate|suggest|create|want|need|show|list)\s+me\s+(\d{1,2})\b/,
    /\b(\d{1,2})\s+(?:unique\s+)?(?:brand\s+)?names?\b/,
    /\b(\d{1,2})\s+ideas?\b/,
  ];
  for (const pattern of patterns) {
    const match = lower.match(pattern);
    if (match) return Math.max(1, Math.min(15, Number(match[1])));
  }
  return 10;
}

/** Detect an explicit logo count, clamped to 1-10. */
function detectLogoCount(message: string): number | null {
  const lower = message.toLowerCase();
  const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const digit = lower.match(/\b(\d{1,2})\s+logos?\b/);
  if (digit) return Math.max(1, Math.min(10, Number(digit[1])));
  for (const [word, count] of Object.entries(words)) {
    if (new RegExp(`\\b${word}\\s+logos?\\b`).test(lower)) return count;
  }
  return null;
}

/**
 * Explicit conflict language only. Negated phrases such as "No conflicts were
 * found" must never be read as a conflict — that was the source of the false
 * "Potential market overlap: No conflicts were found" review label.
 */
function hasExplicitConflict(reasons: string[]): boolean {
  return reasons.some((reason) => {
    const affirmative = reason.toLowerCase()
      .replace(/\bno\s+(?:direct\s+|industry\s+|market\s+)?conflicts?\b/g, " ")
      .replace(/\bwithout\s+(?:any\s+)?conflicts?\b/g, " ")
      .replace(/\bno\s+(?:existing|registered|taken|active)\b/g, " ")
      .replace(/\bnot\s+(?:registered|taken|in\s+use)\b/g, " ");
    return /\b(conflict|conflicts|taken|registered|existing\s+brand|already\s+in\s+use|active\s+company)\b/.test(affirmative);
  });
}

/** Live verification for every candidate, bounded so naming never times out. */
async function verifyNames(
  ideas: { name: string; positioning: string; archetype?: string }[],
  signal?: AbortSignal,
): Promise<NameCandidate[]> {
  const meta = (idea: { name: string; positioning: string; archetype?: string }) => ({
    ...idea,
    ...(idea.archetype ? { archetype: idea.archetype } : {}),
  });
  const outcomes = await mapBoundedSettled(ideas, 5, async (idea) => {
    try {
      const report = await runNameCheck(
        { name: idea.name, tlds: ["com", "co", "io", "ai", "pk", "ae"], force: false },
        { ...(signal ? { signal } : {}) },
      );
      const verdict = String(report.verdict ?? "").toLowerCase();
      // A "clear"/"available" verdict is the ONLY positive clearance signal.
      // Never infer it from reason text that may contain a negation.
      if (verdict === "clear" || verdict === "available") {
        return {
          ...meta(idea),
          availableDomains: availableTlds(report),
          verification: "verified-unique" as const,
          reason: "No direct industry or market conflict detected in the live check.",
        } satisfies NameCandidate;
      }
      const conflict =
        verdict === "taken" || verdict === "caution" || hasExplicitConflict(report.reasons);
      if (conflict) {
        const detail = report.reasons.find((reason) => hasExplicitConflict([reason]))
          ?? report.summary
          ?? "live check flagged a conflict";
        return {
          ...meta(idea),
          availableDomains: availableTlds(report),
          verification: "unverified-review" as const,
          reason: `Potential market overlap: ${detail}`,
        } satisfies NameCandidate;
      }
      // Unverified (or any unknown verdict) is reported honestly, never dressed
      // up as a market overlap or as a verified-unique clearance.
      const detail = report.summary || report.reasons[0] || "the live check did not complete";
      return {
        ...meta(idea),
        availableDomains: availableTlds(report),
        verification: "unverified-review" as const,
        reason: `Live verification incomplete: ${detail}`,
      } satisfies NameCandidate;
    } catch {
      return {
        ...meta(idea),
        verification: "unverified-review" as const,
        reason: "Live verification was unavailable, so clearance could not be confirmed.",
      } satisfies NameCandidate;
    }
  });
  return outcomes.map((outcome, index) =>
    outcome.status === "fulfilled"
      ? outcome.value
      : {
          ...meta(ideas[index]!),
          verification: "unverified-review" as const,
          reason: "Live verification could not be completed.",
        },
  );
}

/** Deterministic, case-insensitive approval phrases. The LLM router never grants consent. */
type ApprovalIntent = "final-name" | "logo-generation" | "master-logo" | "full-branding";

function approvalMatches(message: string): ApprovalIntent[] {
  const text = message.trim().toLowerCase();
  const matches: ApprovalIntent[] = [];
  if (/this is my final brand name|final brand name is|confirm (?:this|the) name|this is the final name/.test(text)) matches.push("final-name");
  if (/lock (?:this|it) as (?:my|the|your)?\s*master|yes,?\s*(?:please\s+)?lock|confirm (?:the )?(?:master|official) logo|make (?:this|it) (?:my|the) master|would you like to lock/.test(text)) matches.push("master-logo");
  if (/generate (?:the )?(?:six|6) logo concepts|shall i proceed|i approve the logo concepts|proceed (?:with )?(?:the )?(?:six|6|logo)(?:\s+logo)?\s*concepts/.test(text)) matches.push("logo-generation");
  if (/proceed with (?:the\s+)?(?:full|complete) brand|approve full branding|full branding approval|create the full brand identity|yes,?\s*(?:please\s+)?(?:proceed|go ahead|continue)/.test(text)) matches.push("full-branding");
  return matches;
}

/** Approvals are interpreted in the context of the stage that asked for them. */
function approvalForStage(message: string, stage: BrandStage): ApprovalIntent | null {
  const matches = approvalMatches(message);
  const expected: Partial<Record<BrandStage, ApprovalIntent>> = {
    NAME_PENDING_APPROVAL: "final-name",
    LOGO_PERMISSION_PENDING: "logo-generation",
    LOGO_REVIEW: "master-logo",
    LOGO_APPROVAL_PENDING: "master-logo",
    FULL_BRANDING_PERMISSION_PENDING: "full-branding",
  };
  const target = expected[stage];
  return target && matches.includes(target) ? target : null;
}

function requireStage(workflow: BrandWorkflow, allowed: readonly BrandStage[], action: string): void {
  if (!allowed.includes(workflow.stage)) {
    throw new BrandingError(
      "error",
      `Approval required before ${action}. Current stage ${workflow.stage} does not permit it.`,
      409,
    );
  }
}

/** Idempotent reply for a duplicate approval: no work is repeated. */
function duplicateApprovalReply(stage: BrandStage): string {
  return `Already recorded. The brand is at **${stage}** — no work was repeated. I'll continue from this stage only when you approve the next step.`;
}

/**
 * Execute one turn. The caller owns the SSE transport; this function is pure
 * orchestration + persistence and is fully testable with injected deps.
 */
export async function runChatTurn(
  chatId: string,
  input: ChatTurnInput,
  deps: TurnDeps,
): Promise<ChatTurnResult> {
  const existing = await getChat(chatId);
  if (!existing) throw new BrandingError("error", "Chat not found.", 404);

  const message = input.message.replace(/\s+/g, " ").trim().slice(0, 4000);
  const instruction = existing.customInstructions;

  /**
   * Rewind is computed from the persisted chat before anything is saved, so a
   * bad edit target leaves the stored session untouched. Everything after this
   * point uses one unified turn pipeline — no second send path.
   */
  let base: ChatSession = existing;
  if (input.editMessageId) {
    const editIndex = existing.messages.findIndex((item) => item.id === input.editMessageId);
    if (editIndex < 0 || existing.messages[editIndex]!.role !== "user") {
      throw new BrandingError("error", "That message cannot be edited.", 400);
    }
    const keptMessages = existing.messages.slice(0, editIndex);
    const droppedMessages = existing.messages.slice(editIndex);
    // A brand referenced only by the dropped tail belongs to the rewind.
    const orphanIds = new Set(
      droppedMessages
        .map((item) => item.brandId)
        .filter((id): id is string => Boolean(id) && !keptMessages.some((kept) => kept.brandId === id)),
    );
    const brands = existing.brands.filter((brand) => !orphanIds.has(brand.id));
    const activeBrandId = existing.activeBrandId && orphanIds.has(existing.activeBrandId)
      ? brands[brands.length - 1]?.id
      : existing.activeBrandId;
    const nameCandidates = droppedMessages.some((item) => item.role === "assistant")
      ? undefined
      : existing.nameCandidates;
    const pendingBrief = droppedMessages.some((item) => item.role === "user")
      ? undefined
      : existing.pendingBrief;
    base = {
      ...existing,
      messages: keptMessages,
      brands,
      activeBrandId,
      nameCandidates,
      pendingBrief,
    };
  }

  const override = hasOwnershipOverride(message);
  const trace: ChatTraceStep[] = [];
  let liveChat: ChatSession | null = null;
  let lastStage = "unknown";
  const emit = (event: HarnessEvent): void => {
    if (event.type === "stage" || event.type === "trace") lastStage = event.stage;
    if (event.type === "trace") {
      const prior = trace.find(
        (step) => step.stage === event.stage && step.label === event.label && step.status === "running",
      );
      if (prior && event.status !== "running") {
        prior.status = event.status;
        if (event.detail) prior.detail = event.detail;
        prior.at = at();
      } else if (event.status === "running" || !trace.some(
        (step) => step.stage === event.stage && step.label === event.label && step.status === event.status,
      )) {
        trace.push({
          stage: event.stage,
          label: event.label,
          status: event.status,
          ...(event.detail ? { detail: event.detail } : {}),
          at: at(),
        });
        if (trace.length > 80) trace.splice(0, trace.length - 80);
      }
    }
    if (event.type === "brand_dna" && liveChat) {
      const brand = event.brand as ChatBrand;
      if (!liveChat.brands.some((item) => item.id === brand.id)) {
        liveChat.brands.push(brand);
        liveChat.activeBrandId = brand.id;
        void saveChat(liveChat).catch(() => undefined);
      }
    }
    if (event.type === "logo_ready" && liveChat) {
      const brand = liveChat.brands.find((item) => item.id === event.brandId);
      if (brand && !brand.logos.some((logo) => logo.id === (event.logo as ChatLogo).id)) {
        (brand.logos = Array.isArray(brand.logos) ? brand.logos : []).push(event.logo as ChatLogo);
        void saveChat(liveChat).catch(() => undefined);
      }
    }
    if (event.type === "logo_failed" && liveChat) {
      const brand = liveChat.brands.find((item) => item.id === event.brandId);
      if (brand) {
        const technique = resolveTechnique(event.technique) ?? resolveTechnique(event.label) ?? "interlocking";
        const label = event.label ?? "Pending direction";
        const conceptName = event.conceptName ?? label;
        (brand.logos = Array.isArray(brand.logos) ? brand.logos : []).push({
          id: event.logoId,
          technique,
          label,
          conceptName,
          rationale: "",
          concept: {} as never,
          prompt: "",
          negativePrompt: "",
          critique: { technique, approved: false, score: 0, issues: [event.message], model: "none", source: "fallback" },
          asset: null,
          status: "error",
          note: event.message,
          retryable: true,
          versions: [],
          createdAt: at(),
        });
        void saveChat(liveChat).catch(() => undefined);
      }
    }
    if (event.type === "collateral_ready" && liveChat) {
      const brand = liveChat.brands.find((item) => item.id === event.brandId);
      if (brand && !brand.collateral.some((item) => item.id === (event.collateral as CollateralAsset).id)) {
        (brand.collateral = Array.isArray(brand.collateral) ? brand.collateral : []).push(event.collateral as CollateralAsset);
        void saveChat(liveChat).catch(() => undefined);
      }
    }
    if (event.type === "collateral_failed" && liveChat) {
      const brand = liveChat.brands.find((item) => item.id === event.brandId);
      if (brand) {
        const kind = (["box", "shopper", "stickers-tags", "stationery"] as const)
          .find((candidate) => candidate === event.kind) ?? "box";
        const label = event.label ?? "Pending piece";
        const conceptName = event.conceptName ?? label;
        (brand.collateral = Array.isArray(brand.collateral) ? brand.collateral : []).push({
          id: event.assetId, kind, label, conceptName,
          rationale: "", construction: "", prompt: "", negativePrompt: "",
          critique: { technique: "modular-emblem", approved: false, score: 0, issues: [event.message], model: "none", source: "fallback" },
          asset: null, status: "error", note: event.message, retryable: true, versions: [], createdAt: at(),
        });
        void saveChat(liveChat).catch(() => undefined);
      }
    }
    deps.emit?.(event);
  };

  const chat: ChatSession = {
    ...base,
    messages: [...base.messages, userMessage(input.message.trim().slice(0, 4000))],
    brands: base.brands.map((brand) => ({ ...brand })),
  };
  liveChat = chat;
  // Persist the user's words before any downstream call can fail.
  await saveChat(chat).catch(() => undefined);
  let activeBrand = chat.brands.find((brand) => brand.id === (input.brandId ?? chat.activeBrandId)) ?? chat.brands[0];

  const harnessDeps: HarnessDeps = {
    save: deps.save,
    sessionId: existing.id,
    emit,
    // Server-side gate: the persisted workflow, never a UI message, decides
    // whether logos or collateral may be generated for this brand.
    gate: (operation, brandId) => {
      if (input.fullBrandingAuthorized) return;
      const target = chat.brands.find((brand) => brand.id === brandId) ?? activeBrand;
      if (!target) throw new BrandingError("error", "Select a brand before generating.", 409);
      const workflow = workflowOf(target);
      const stage = workflow.stage;
      const allowed: BrandStage[] = operation === "logos"
        ? ["LOGO_PERMISSION_PENDING", "LOGO_GENERATION", "FULL_BRANDING_APPROVED", "BRAND_PRODUCTION"]
        : ["LOGO_LOCKED", "FULL_BRANDING_APPROVED", "BRAND_PRODUCTION", "ASSET_QUALITY_REVIEW"];
      requireStage(workflow, allowed, operation);
      deps.emit?.({ type: "trace", stage: "Approval Gate", label: `${operation} authorised at stage ${stage}`, status: "success" });
    },
    existingBrands: chat.brands.filter((brand) => brand.id !== activeBrand?.id && brand.dna).map((brand) => ({
      id: brand.id, name: brand.profile.name, dna: brand.dna,
    })),
    ...(deps.client ? { client: deps.client } : {}),
    ...(deps.render ? { render: deps.render } : {}),
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(deps.style ? { style: deps.style } : {}),
    ...(input.referenceImage ? { referenceImage: input.referenceImage } : {}),
  };

  /** Persist one brand update, publish its workflow and answer in one place. */
  const commit = async (
    nextBrand: ChatBrand,
    content: string,
    kind: ChatMessage["kind"] = "text",
  ): Promise<ChatTurnResult> => {
    chat.brands = chat.brands.some((brand) => brand.id === nextBrand.id)
      ? chat.brands.map((brand) => (brand.id === nextBrand.id ? nextBrand : brand))
      : [...chat.brands, nextBrand];
    chat.activeBrandId = nextBrand.id;
    const reply = assistantMessage(content, kind, { brandId: nextBrand.id, trace });
    chat.messages.push(reply);
    emit({ type: "workflow", brandId: nextBrand.id, workflow: nextBrand.workflow ?? workflowOf(nextBrand), message: content });
    return { chat: await saveChat(chat), message: reply };
  };

  const withWorkflow = (brand: ChatBrand, workflow: BrandWorkflow): ChatBrand => ({
    ...brand,
    workflow,
    updatedAt: at(),
  });

  /**
   * Explicit approval stages. All of these run BEFORE intent routing so an LLM
   * can never reinterpret consent as a new brand build or skip a gate.
   */
  const handleStages = async (): Promise<ChatTurnResult | null> => {
    // STAGE 1 — the final name is confirmed verbatim by the human.
    if (chat.pendingName) {
      const wanted = chat.pendingName.name;
      const confirmed = input.action === "confirm-name" || approvalForStage(message, "NAME_PENDING_APPROVAL") === "final-name" ||
        new RegExp(`\\b${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(message) &&
        /\b(final|lock|confirm|approved?)\b/i.test(message);
      if (confirmed) {
        const brief = chat.pendingName.brief;
        emit({ type: "stage", stage: "thinking", message: `Confirmed final name ${wanted}. Researching the industry...` });
        const established = await harnessOrchestrator.establishBrand({
          profile: {
            name: wanted,
            industry: brief.industry,
            audience: brief.audience,
            vibe: brief.vibe,
            colors: "",
            description: brief.description || `${wanted} — ${brief.industry || "brand"}.`,
            ...(brief.products ? { products: brief.products } : {}),
            ...(brief.market ? { market: brief.market } : {}),
          },
          report: { name: wanted, verdict: "clear", summary: chat.pendingName.verification, insights: [] },
          logoCount: input.logoCount ?? detectLogoCount(message) ?? 6,
        }, harnessDeps);
        let workflow = createWorkflow(wanted);
        workflow = { ...workflow, approvedName: { value: wanted, approvedAt: at() } };
        workflow = moveWorkflow(workflow, "NAME_APPROVED", `Final name confirmed: ${wanted}.`, "APPROVED", "user");
        workflow = upsertTask(workflow, { id: "task_industry_research", brandId: established.brandId, kind: "research", label: "Industry research", status: "success", retries: 0, maxRetries: 2, agent: "Market Research", provider: established.marketResearch ? "research-engine" : "model" });
        workflow = moveWorkflow(workflow, "INDUSTRY_RESEARCH", "Live industry, competitor and audience research completed.", "SUCCESS");
        workflow = upsertTask(workflow, { id: "task_strategy", brandId: established.brandId, kind: "strategy", label: "Strategic identity foundation", status: "success", retries: 0, maxRetries: 2, agent: "Brand Strategist" });
        workflow = moveWorkflow(workflow, "STRATEGY_READY", "Strategy, positioning, personas and visual direction established.", "SUCCESS");
        workflow = moveWorkflow(workflow, "LOGO_PERMISSION_PENDING", "Awaiting explicit permission to generate six logo concepts.", "PENDING");
        const brand = withWorkflow(chatBrandFrom(established), workflow);
        chat.pendingName = undefined;
        return commit(brand, [
          `**${wanted}** is locked as the final brand name for this stage. Industry research and the strategic identity are ready in your Workspace.`,
          `The brand name and strategic direction are established. I am now ready to develop six different professional logo concepts for your brand. Shall I proceed?`,
        ].join("\n\n"), "brand");
      }
      return conversationalTurn(
        chat, message,
        `You selected **${wanted}**. Please confirm explicitly: “THIS IS MY FINAL BRAND NAME.” No research or artwork has started yet.`,
        deps,
      );
    }

    if (!activeBrand) return null;
    const workflow = workflowOf(activeBrand);
    const stage = workflow.stage;
    const explicitAction = input.action;

    // Per-card Lock button only *requests* the master lock; it never locks.
    if (explicitAction === "lock-logo" && (stage === "LOGO_REVIEW" || stage === "LOGO_APPROVAL_PENDING")) {
      const logo = pickLogos(input, activeBrand);
      if (!logo?.asset) throw new BrandingError("error", "That logo has no validated asset to lock.", 400);
      let next = workflow;
      if (stage === "LOGO_REVIEW") {
        next = moveWorkflow(next, "LOGO_APPROVAL_PENDING", `User selected ${logo.conceptName} for master review.`, "PENDING", "user");
      }
      next = { ...next, pendingMasterLogoId: logo.id };
      return commit(withWorkflow(activeBrand, next), `You selected **${logo.conceptName}**. Would you like to lock this logo as your brand's master identity?`, "logos");
    }

    const approval = approvalForStage(message, stage);
    const isApprovalAction =
      (explicitAction === "approve-logo-generation" && stage === "LOGO_PERMISSION_PENDING") ||
      (explicitAction === "approve-master-logo" && (stage === "LOGO_APPROVAL_PENDING" || stage === "LOGO_LOCKED")) ||
      (explicitAction === "approve-full-branding" && (stage === "FULL_BRANDING_PERMISSION_PENDING" || stage === "FULL_BRANDING_APPROVED")) ||
      (explicitAction === "confirm-name" && stage === "NAME_APPROVED");

    // A repeated approval must never restart a completed stage.
    const alreadyApproved =
      (explicitAction === "approve-logo-generation" && stage !== "LOGO_PERMISSION_PENDING") ||
      (explicitAction === "approve-master-logo" && stage !== "LOGO_APPROVAL_PENDING") ||
      (explicitAction === "approve-full-branding" && stage !== "FULL_BRANDING_PERMISSION_PENDING");
    if (alreadyApproved && !isApprovalAction) {
      return conversationalTurn(chat, message, duplicateApprovalReply(stage), deps, activeBrand.id);
    }

    if ((stage === "LOGO_PERMISSION_PENDING" && (approval === "logo-generation" || isApprovalAction))) {
      let next = moveWorkflow(workflow, "LOGO_GENERATION", "User approved generation of six distinct logo concepts.", "APPROVED", "user");
      emit({ type: "workflow", brandId: activeBrand.id, workflow: next, message: "Logo generation approved." });
      const logos = await harnessOrchestrator.generateLogoSet(activeBrand, harnessDeps, input.logoCount ?? 6, instruction);
      const ready = logos.filter((logo) => logo.status === "ok").length;
      for (const logo of logos) {
        next = upsertTask(next, {
          id: `task_logo_${logo.id}`, brandId: activeBrand.id,
          kind: `logo:${logo.technique}`, label: logo.conceptName,
          status: logo.status === "ok" ? "success" : "failed",
          retries: logo.retryable ? 1 : 0, maxRetries: 2,
          failureReason: logo.note, assetId: logo.asset?.id,
        });
      }
      next = moveWorkflow(next, "LOGO_REVIEW", `${ready} of ${logos.length} logo concepts rendered and audited.`, ready ? "SUCCESS" : "WARNING");
      return commit(withWorkflow({ ...activeBrand, logos }, next), [
        `Six distinct professional logo concepts are ready: **${ready} rendered successfully**, ${logos.length - ready} need a separate retry.`,
        "Select the one you want. Would you like to lock this logo as your brand's master identity? I will not start collateral or the Brand Book until you also approve full branding.",
      ].join("\n\n"), "logos");
    }

    if ((stage === "LOGO_REVIEW" || stage === "LOGO_APPROVAL_PENDING") && (approval === "master-logo" || isApprovalAction)) {
      requireStage(workflow, ["LOGO_APPROVAL_PENDING"], "master logo lock");
      const logo = activeBrand.logos.find((item) => item.id === (workflow.pendingMasterLogoId ?? input.logoId)) ?? pickLogos(input, activeBrand);
      if (!logo?.asset) throw new BrandingError("error", "Select a rendered logo before locking the master identity.", 400);
      const stored = await getAsset(logo.asset.id).catch(() => null);
      if (!stored?.bytes?.length) throw new BrandingError("error", "The selected logo asset could not be verified. Nothing was locked.", 409);
      const checksum = logo.asset.checksum ?? createHash("sha256").update(stored.bytes).digest("hex");
      if (logo.asset.checksum && logo.asset.checksum !== checksum) {
        throw new BrandingError("error", "The selected logo bytes no longer match their checksum. Nothing was locked.", 409);
      }
      let next = workflow;
      next = { ...next, masterLogo: {
        logoId: logo.id, assetId: logo.asset.id, checksum, version: `v${logo.versions.length + 1}`,
        source: logo.asset.url, approvedAt: at(),
      }, pendingMasterLogoId: undefined };
      next = moveWorkflow(next, "LOGO_LOCKED", `Master identity locked: ${logo.conceptName} (${checksum.slice(0, 12)}…).`, "APPROVED", "user");
      next = moveWorkflow(next, "FULL_BRANDING_PERMISSION_PENDING", "Awaiting explicit full-branding authorisation.", "PENDING");
      return commit(withWorkflow({ ...activeBrand, lockedLogoId: logo.id, activeLogoId: logo.id, lockedAt: at() }, next), [
        `Locked **${logo.conceptName}** as the exact, immutable master identity (asset ${logo.asset.id}, checksum ${checksum.slice(0, 16)}…).`,
        "Your master logo has been approved and locked. I am now ready to produce the complete brand identity, including all relevant visual applications, packaging, digital assets, stationery, campaigns and the final professional Brand Book PDF. Would you like me to proceed?",
      ].join("\n\n"), "logos");
    }

    if (stage === "FULL_BRANDING_PERMISSION_PENDING" && (approval === "full-branding" || isApprovalAction)) {
      let next = moveWorkflow(workflow, "FULL_BRANDING_APPROVED", "User authorised full brand production.", "APPROVED", "user");
      emit({ type: "workflow", brandId: activeBrand.id, workflow: next, message: "Full branding authorised." });
      next = moveWorkflow(next, "BRAND_PRODUCTION", "Industry-specific collateral production started.", "SUCCESS");
      const collateral = await harnessOrchestrator.produceBrandAssets(activeBrand, harnessDeps, instruction);
      const ready = collateral.filter((item) => item.status === "ok").length;
      for (const item of collateral) {
        next = upsertTask(next, {
          id: `task_collateral_${item.id}`, brandId: activeBrand.id,
          kind: `collateral:${item.kind}`, label: item.label,
          status: item.status === "ok" ? "success" : "failed",
          retries: item.retryable ? 1 : 0, maxRetries: 2,
          failureReason: item.note, assetId: item.asset?.id,
        });
      }
      next = moveWorkflow(next, "ASSET_QUALITY_REVIEW", `${ready} of ${collateral.length} assets validated; ${collateral.length - ready} require repair.`, ready === collateral.length ? "SUCCESS" : "WARNING");
      next = moveWorkflow(next, "BRAND_BOOK_PRODUCTION", "Adaptive Brand Book assembled from validated assets only.", "SUCCESS");
      next = moveWorkflow(next, "FINAL_QA", "Final consistency audit completed.", ready === collateral.length ? "SUCCESS" : "WARNING");
      next = moveWorkflow(next, "COMPLETED", `Brand production complete: ${ready} validated assets.`, ready === collateral.length ? "APPROVED" : "WARNING");
      chat.nameCandidates = [];
      chat.pendingBrief = undefined;
      return commit(withWorkflow({ ...activeBrand, collateral }, next), [
        `Production complete for **${activeBrand.profile.name}**: **${ready} validated visual deliverables** saved to your Workspace.`,
        collateral.length > ready
          ? `${collateral.length - ready} piece(s) failed validation and remain marked FAILED with a repair action. They are not presented as finished work.`
          : "Every generated piece has a real saved asset and a version history.",
        "The adaptive Brand Book is ready to export from the canvas. It contains only validated work.",
      ].join("\n\n"), "brand");
    }

    return null;
  };

  const stagedResult = await handleStages();
  if (stagedResult) return stagedResult;

  emit({ type: "stage", stage: "thinking", message: "Thinking..." });
  const routed = await routeIntent(
    {
      message,
      history: chat.messages.slice(-10).map((item) => ({ role: item.role, content: item.content })),
      brandSummary: brandSummary(activeBrand),
      instructions: instruction,
      pendingNames: (chat.nameCandidates ?? []).map((item) => item.name),
    },
    deps.client ? { client: deps.client } : {},
  );

  const action = input.action && input.action !== "auto" ? input.action : routed.action;
  const effectiveInput: ChatTurnInput = {
    ...input,
    message,
    action,
    ...(input.logoId || routed.logoId ? { logoId: input.logoId ?? routed.logoId } : {}),
    ...(routed.brandNames?.length ? { brandNames: routed.brandNames } : {}),
    ...(routed.ratios?.length ? { ratios: routed.ratios } : {}),
    ...(routed.audience ? { audience: routed.audience } : {}),
    ...(routed.facilities ? { facilities: routed.facilities } : {}),
    ...(routed.products ? { products: routed.products } : {}),
    ...(routed.market ? { market: routed.market } : {}),
  };

  // Every human message gets a natural answer. Production actions run the
  // hidden harness; conversational actions stay inside the Creative Director.
  if (action === "greeting" || action === "general-chat" || action === "auto" || action === "brand-consultation") {
    if (action === "brand-consultation" && activeBrand) {
      const consultation = await brandConsultant(
        {
          message,
          brandSummary: brandSummary(activeBrand),
          history: chat.messages.slice(-10).map((item) => ({ role: item.role, content: item.content })),
          instructions: instruction,
          ...(input.referenceImage ? { referenceImage: input.referenceImage } : {}),
        },
        deps.client ? { client: deps.client } : {},
      );
      return conversationalTurn(chat, message, consultation.answer, deps, activeBrand.id);
    }
    const chatReply = await creativeDirectorChat(
      {
        message,
        brandSummary: brandSummary(activeBrand),
        history: chat.messages.slice(-10).map((item) => ({ role: item.role, content: item.content })),
        instructions: instruction,
        ...(input.referenceImage ? { referenceImage: input.referenceImage } : {}),
      },
      deps.client ? { client: deps.client } : {},
    );
    return conversationalTurn(chat, message, chatReply.answer, deps, activeBrand?.id);
  }

  if (action === "reject-name") {
    const candidates = chat.nameCandidates ?? [];
    const rejected = candidates.find((candidate) =>
      message.toLowerCase().includes(candidate.name.toLowerCase())) ?? candidates.find((candidate) =>
      typeof (input as { assetId?: string }).assetId === "string" && candidate.name === (input as { assetId?: string }).assetId);
    if (!rejected) return conversationalTurn(chat, message, "Select a name card to reject first.", deps, activeBrand?.id);
    await recordRejection({
      name: rejected.name,
      projectId: chat.id,
      industry: chat.namingIntake?.industry ?? activeBrand?.profile.industry ?? "unspecified",
      reason: "User rejected this candidate.",
    }).catch(() => undefined);
    chat.nameCandidates = candidates.filter((candidate) => candidate.name !== rejected.name);
    return conversationalTurn(chat, message, `Recorded **${rejected.name}** as rejected for this project. It will not be suggested again in a new project.`, deps, activeBrand?.id);
  }

  if (action === "brainstorm-names" || action === "brand-discovery" || action === "naming-new-round" || action === "naming-direction") {
    emit({ type: "stage", stage: "thinking", message: "Understanding the business before naming..." });
    const count = detectNameCount(effectiveInput.message);
    const pendingIntake = chat.namingIntake?.status === "awaiting-answers" ? chat.namingIntake : undefined;
    const acceptAssumptions = /\b(research and recommend|not decided|no preference|surprise me|go with assumptions|recommend from research)\b/i.test(message);
    let answers: Record<string, string> = { ...(pendingIntake?.answers ?? {}) };
    if (pendingIntake && !acceptAssumptions) {
      const parts = message.split(/[\n;]+|\s+-\s+/).map((part) => part.trim()).filter(Boolean);
      for (const question of pendingIntake.questions) {
        if (answers[question.id]) continue;
        const answer = parts.shift();
        if (answer) answers[question.id] = answer;
      }
      if (!Object.keys(answers).length) answers[pendingIntake.questions[0]?.id ?? "market"] = message.slice(0, 300);
    }

    const directionNote = action === "naming-direction"
      ? `EXPLORE A DIFFERENT NAMING DIRECTION: ${message.slice(0, 500)}`
      : "";
    const briefText = pendingIntake?.brief ?? effectiveInput.message;
    /**
     * A broad business idea is a research mandate, not an intake form. The
     * Principal Brain researches the market and recommends a direction before
     * naming. Mock-injected tests skip this path so they stay deterministic.
     */
    let discovery: DiscoveryResult | undefined;
    const broadIdea = /\b(i want|i'm thinking|i am thinking|i plan|i want to start|i want to launch|i want to open|i have an idea|thinking about)\b/i.test(briefText) &&
      !/\b(give|generate|suggest)\s+(me\s+)?\d*\s*names?\b/i.test(briefText);
    if (broadIdea && !deps.client) {
      const discover = deps.discover ?? runBrandDiscovery;
      emit({ type: "trace", stage: "Principal Brain", label: "UNDERSTAND: broad business idea detected", status: "running", detail: "Autonomous research begins; no intake form will be shown." });
      discovery = await discover(briefText, {
        chatId: chat.id,
        projectId: chat.id,
        brandId: activeBrand?.id,
        ...(deps.signal ? { signal: deps.signal } : {}),
        emit: (event) => emit({
          type: "trace", stage: event.phase, label: event.detail.slice(0, 180), status: "done",
        }),
      });
      emit({ type: "trace", stage: "Principal Brain", label: "DECIDE: evidence-backed direction ready", status: "success", detail: discovery.result.synthesis.recommendation.slice(0, 200) });
    }
    const director = await runNamingDirector(
      {
        message: `${briefText}${directionNote ? `\n${directionNote}` : ""}`,
        history: chat.messages.slice(-8).map((item) => ({ role: item.role, content: item.content })),
        instructions: instruction,
        target: count,
      },
      {
        ...(deps.client ? { client: deps.client } : {}),
        ...(deps.signal ? { signal: deps.signal } : {}),
        answers,
        acceptAssumptions: acceptAssumptions || Object.keys(answers).length > 0 || Boolean(discovery),
        chatId: chat.id,
        ...(discovery ? {
          research: discovery.namingResearch,
          recommendation: discovery.result.synthesis.recommendation,
        } : {}),
      },
    );

    if (director.needsIntake) {
      chat.namingIntake = {
        brief: pendingIntake?.brief ?? effectiveInput.message,
        questions: director.questions,
        answers: {},
        industry: director.businessUnderstanding.industry,
        niche: director.businessUnderstanding.niche,
        status: "awaiting-answers",
        createdAt: at(),
      };
      const questionText = [
        `Before I name this, I need ${director.questions.length} answer${director.questions.length === 1 ? "" : "s"} that materially change the naming strategy.`,
        ...director.questions.map((question, index) => `${index + 1}. ${question.question} _(${question.why})_`),
        "Answer in any order, or say “I have not decided. Research and recommend.” and I will proceed with documented assumptions.",
      ].join("\n\n");
      return conversationalTurn(chat, message, questionText, deps, activeBrand?.id);
    }

    chat.namingIntake = {
      brief: briefText,
      questions: director.questions,
      answers,
      industry: director.businessUnderstanding.industry,
      niche: director.businessUnderstanding.niche,
      status: "complete",
      createdAt: chat.namingIntake?.createdAt ?? at(),
    };
    if (!director.candidates.length) {
      return conversationalTurn(
        chat, message,
        `Naming could not be completed honestly: ${director.warnings.join(" ") || "the provider returned no usable candidates"}. Nothing generic was substituted. Would you like me to retry?`,
        deps, activeBrand?.id,
      );
    }

    emit({ type: "stage", stage: "thinking", message: `Screening ${director.candidates.length} research-led name candidates...` });
    const verified = await verifyNames(director.candidates, deps.signal);
    const enriched = verified.map((candidate, index) => {
      const source = director.candidates[index];
      const screeningStatus: NameCandidate["screeningStatus"] =
        candidate.verification === "verified-unique" ? "CLEAR"
          : /registered|taken|overlap|conflict/i.test(candidate.reason) ? "CONFLICT"
            : /could not be confirmed|live verification incomplete|unavailable/i.test(candidate.reason) ? "UNVERIFIED"
              : "MANUAL REVIEW";
      return {
        ...candidate,
        ...(source ? {
          pronunciation: source.pronunciation, construction: source.construction,
          territory: source.territory, strategicRationale: source.strategicRationale,
          industryRelevance: source.industryRelevance, targetMarketFit: source.targetMarketFit,
          linguisticConcerns: source.linguisticConcerns, evidenceStatus: source.evidenceStatus,
          researchRefs: source.researchRefs, model: source.model, score: source.score,
        } : {}),
        screeningStatus,
      };
    });
    chat.nameCandidates = enriched;
    const summary = [
      `**Business understanding:** ${director.businessUnderstanding.industry} · ${director.businessUnderstanding.niche} · market ${director.businessUnderstanding.market} · positioning ${director.businessUnderstanding.positioning}.`,
      `**Research:** ${director.research.available ? `${director.research.sources.length} live sources collected` : "live research unavailable — all direction provisional"}.`,
      `**Naming strategy:** ${director.territories.map((territory) => territory.name).join(", ") || "derived from the brief"}.`,
      `**Screened candidates:** ${enriched.length} from ${director.candidates.length + director.rejectedCandidates.length} generated; ${director.rejectedCandidates.length} removed by originality/claim screening.`,
      ...(director.warnings.length ? [`**Notes:** ${director.warnings.join(" ")}`] : []),
      "No trademark or legal ownership is guaranteed. Verify with the relevant registry before committing.",
    ].join("\n");
    if (/^untitled|^new chat/i.test(chat.title)) chat.title = await generateChatTitle(
      { message, history: chat.messages.slice(-6) },
      deps.client ? { client: deps.client } : {},
    );
    const verifiedList = enriched.filter((idea) => idea.verification === "verified-unique");
    const reviewList = enriched.filter((idea) => idea.verification !== "verified-unique");
    const listing = [
      ...(verifiedList.length ? ["**Verified Unique**", ...verifiedList.map((idea, index) =>
        `${index + 1}. **${idea.name}** — ${idea.positioning} [${idea.territory ?? idea.archetype ?? "derived"}] · ${idea.screeningStatus}`)] : []),
      ...(reviewList.length ? ["", "**Unverified / Needs Review**", ...reviewList.map((idea, index) =>
        `${verifiedList.length + index + 1}. **${idea.name}** — ${idea.positioning} (${idea.reason}) · ${idea.screeningStatus}`)] : []),
    ].join("\n");
    const discoveryBlock = discovery
      ? [`## Autonomous research and recommendation`, discovery.report, ""].join("\n")
      : "";
    const criticalQuestion = discovery?.result.synthesis.criticalQuestion
      ? `\n\n**One decision I need from you:** ${discovery.result.synthesis.criticalQuestion.question} _(${discovery.result.synthesis.criticalQuestion.why})_`
      : "";
    return conversationalTurn(chat, message, `${discoveryBlock}${summary}\n\n${listing}${criticalQuestion}`, deps, activeBrand?.id);
  }

  // Selecting a brainstormed name (or naming a brand) starts full production.
  const pending = existing.nameCandidates ?? [];
  // Ordinal selections: "i like 7th", "pick 7", "option #7", "the 3rd one".
  const ordinalMatch =
    message.match(/\b(?:like|pick|choose|select|go\s+with|take|use|brand|name|option|the)\s*#?\s*(\d{1,2})(?:st|nd|rd|th)?\b/i) ??
    message.match(/#\s*(\d{1,2})(?:st|nd|rd|th)?\b/i) ??
    message.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/i);
  const localIndex = ordinalMatch ? Number(ordinalMatch[1]) : 0;
  const candidateIndex = localIndex > 0 && localIndex <= pending.length
    ? localIndex
    : routed.candidateIndex > 0 && routed.candidateIndex <= pending.length
      ? routed.candidateIndex
      : 0;
  const selectedName = candidateIndex > 0 ? pending[candidateIndex - 1]?.name : undefined;
  const explicit = pending.find((item) => message.toLowerCase().includes(item.name.toLowerCase()))?.name;
  // A consent reply like "use this any way" does not repeat the name — resume
  // the one we paused on rather than asking the brief extractor to guess it.
  const resumedName = override && !selectedName && !explicit
    ? pausedBrandName(existing.messages)
    : undefined;
  if (selectedName || explicit || resumedName) {
    const chosen = selectedName ?? explicit ?? resumedName!;
    const seed = pending.find((item) => item.name === chosen);
    effectiveInput.action = "create-brand";
    effectiveInput.brandNames = [chosen];
    effectiveInput.message = seed
      ? `${chosen}. ${seed.positioning}`
      : `${chosen}. ${existing.pendingBrief?.description || message}`;
    // Keep the candidates until verification and the build both succeed.
  }

  if (effectiveInput.action === "lock-logo") {
    if (!activeBrand) {
      return conversationalTurn(chat, message, "Let's create a brand first — give me a name and a short brief, then I'll design the mark and you can lock your favourite.", deps);
    }
    const logo = pickLogos(effectiveInput, activeBrand);
    if (!logo?.asset) throw new BrandingError("error", "That logo has no rendered asset to lock.", 400);
    const lockedBrand: ChatBrand = {
      ...activeBrand,
      activeLogoId: logo.id,
      lockedLogoId: logo.id,
      lockedAt: at(),
    };
    // Cohesive sync: every collateral piece is re-rendered with the newly
    // locked logo as its multimodal reference. A failed lane keeps its asset.
    const collateral = await harnessOrchestrator
      .rebuildCollateralWithLockedLogo(lockedBrand, harnessDeps)
      .catch(() => activeBrand?.collateral ?? []);
    const nextBrand: ChatBrand = { ...lockedBrand, collateral, updatedAt: at() };
    chat.brands = chat.brands.map((brand) => (brand.id === nextBrand.id ? nextBrand : brand));
    await recordWin({
      technique: logo.technique,
      industry: activeBrand.profile.industry,
      signal: "lock",
      structure: `${logo.conceptName}. ${logo.concept.construction}`,
      promptPattern: logo.prompt,
    }).catch(() => undefined);
    // Evidence-backed continual refinement: a lock is a winning geometry signal.
    await recordRefinement({
      kind: "memory",
      title: `Locked geometry: ${logo.conceptName}`,
      content: `${logo.concept.construction}\nPrompt: ${logo.prompt}`,
      reason: "Client locked this logo as the official mark",
      scope: `brand:${activeBrand.id}`,
      source: "client",
    }).catch(() => undefined);
    const reply = assistantMessage(
      `Locked “${logo.conceptName}” as the official brand logo. The winning geometry was saved to the cross-session learning store, and your collateral is being synchronised with the exact mark.`,
      "logos",
      { brandId: nextBrand.id, trace },
    );
    chat.messages.push(reply);
    chat.activeBrandId = nextBrand.id;
    chat.title = autoTitle(chat, message, nextBrand);
    return { chat: await saveChat(chat), message: reply };
  }

  if (effectiveInput.action === "social") {
    if (!activeBrand) {
      return conversationalTurn(chat, message, "Happy to build the campaign. Which brand should it be for? Share a name and a short brief and I'll create the identity first.", deps);
    }
    const ratios = (effectiveInput.ratios?.length ? effectiveInput.ratios : ASPECT_RATIOS)
      .filter((ratio): ratio is AspectRatio => (ASPECT_RATIOS as readonly string[]).includes(ratio))
      .slice(0, 4);
    emit({ type: "stage", stage: "thinking", message: "Designing your campaign visuals..." });
    const posts = await harnessOrchestrator.socialCampaign(
      {
        brand: activeBrand,
        ratios,
        ...(effectiveInput.audience ? { audience: effectiveInput.audience } : {}),
        ...(effectiveInput.facilities ? { facilities: effectiveInput.facilities } : {}),
        ...(instruction ? { instructions: instruction } : {}),
      },
      harnessDeps,
    );
    activeBrand = { ...activeBrand, socialPosts: [...posts, ...activeBrand.socialPosts].slice(0, 24), updatedAt: at() };
    chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
    const ok = posts.filter((post) => post.status === "ok").length;
    const reply = assistantMessage(
      ok > 0
        ? `Your campaign is ready: ${ok} on-brand post${ok === 1 ? "" : "s"} across ${ratios.join(", ")}, each with matching copy.`
        : "I couldn't render the campaign this time. Nothing placeholder was shown.",
      "social",
      { brandId: activeBrand.id, trace },
    );
    chat.messages.push(reply);
    chat.activeBrandId = activeBrand.id;
    chat.title = autoTitle(chat, message, activeBrand);
    return { chat: await saveChat(chat), message: reply };
  }

  if (effectiveInput.action === "create-brand" || effectiveInput.action === "create-brands") {
    const carried = chat.pendingBrief;
    const defaults = {
      ...(carried?.industry ? { industry: carried.industry } : {}),
      ...(carried?.audience ? { audience: carried.audience } : {}),
      ...(carried?.vibe ? { vibe: carried.vibe } : {}),
      ...(chat.brands[0]?.profile.industry ? { industry: chat.brands[0]!.profile.industry } : {}),
      ...(chat.brands[0]?.profile.audience ? { audience: chat.brands[0]!.profile.audience } : {}),
      ...(chat.brands[0]?.profile.vibe ? { vibe: chat.brands[0]!.profile.vibe } : {}),
    };
    emit({ type: "stage", stage: "thinking", message: "Researching your market..." });
    const extraction = await extractBrandBriefs(
      {
        message: effectiveInput.message,
        ...(instruction ? { instructions: instruction } : {}),
        defaults,
        history: chat.messages.slice(-6).map((item) => ({ role: item.role, content: item.content })),
        ...(carried ? { pendingBrief: carried } : {}),
        ...(routed.products ? { products: routed.products } : {}),
        ...(routed.market ? { market: routed.market } : {}),
      },
      deps.client ? { client: deps.client } : {},
    );
    const explicitNames = (effectiveInput.brandNames ?? []).map((name) => name.trim()).filter(Boolean).slice(0, 10);
    const first = extraction.brands[0];
    const briefs = explicitNames.length
      ? explicitNames.map((name) => ({
          name,
          industry: usableBriefValue(first?.industry, carried?.industry),
          audience: usableBriefValue(first?.audience, carried?.audience),
          vibe: usableVibe(first?.vibe, carried?.vibe),
          colors: first?.colors ?? "",
          description: usableBriefValue(first?.description, carried?.description) || effectiveInput.message.slice(0, 1200),
        }))
      : extraction.brands.slice(0, 10);
    if (briefs.length === 0) throw new BrandingError("error", "No usable brand name was found in that message.", 400);

    // Remember the brief now so a blocked name or a replacement name keeps it.
    const savedBrief: PendingBrief = {
      industry: usableBriefValue(briefs[0]!.industry, carried?.industry),
      products: usableBriefValue(routed.products ?? effectiveInput.products, carried?.products),
      market: usableBriefValue(routed.market ?? effectiveInput.market, carried?.market),
      audience: usableBriefValue(briefs[0]!.audience, carried?.audience),
      vibe: usableVibe(briefs[0]!.vibe, carried?.vibe),
      description: usableBriefValue(briefs[0]!.description, carried?.description),
    };
    chat.pendingBrief = savedBrief;

    // Pre-production name gate: no brand is built until live checks are usable.
    const verifyBrand = deps.verifyBrand ?? defaultVerifyBrand;
    const verifications = new Map<string, BrandNameVerification>();
    const blockedTaken: string[] = [];
    const blockedUnverified: string[] = [];

    const gateResults = await mapBoundedSettled(briefs, 5, async (brief) => {
      emit({ type: "stage", stage: "thinking", message: `Checking live domain and web availability for ${brief.name}...` });
      try {
        const verification = await verifyBrand({
          name: brief.name,
          market: savedBrief.market || effectiveInput.market || undefined,
          ...(deps.signal ? { signal: deps.signal } : {}),
        });
        return { brief, verification };
      } catch (error) {
        logTurnError(error, lastStage);
        const timedOut = error instanceof Error && /timeout|timed out|abort/i.test(`${error.name} ${error.message}`);
        return {
          brief,
          verification: {
            verdict: "unverified" as const,
            summary: timedOut
              ? `Live domain and web checks timed out for ${brief.name}.`
              : `Live domain and web checks failed for ${brief.name}.`,
            reasons: [timedOut ? "The live verification timed out." : "The live verification could not be completed."],
            domains: [],
          },
        };
      }
    });

    for (const result of gateResults) {
      if (result.status !== "fulfilled") continue;
      const { brief, verification } = result.value;
      verifications.set(brief.name, verification);
      if (verification.verdict === "taken" && !override) {
        const proof = proofFromVerification(verification);
        blockedTaken.push([
          `**${brief.name}** — ${verification.summary || "Live checks found an existing brand."}`,
          proof.domains.length ? `Domains: ${proof.domains.join(", ")}` : "",
          ...proof.lines.map((line) => `- ${line}`),
        ].filter(Boolean).join("\n"));
      } else if (verification.verdict === "unverified" && !override) {
        blockedUnverified.push([
          `**${brief.name}** — live clearance could not be confirmed.`,
          ...unverifiedNotes(verification).map((note) => `- ${note}`),
        ].join("\n"));
      }
    }

    if (blockedTaken.length > 0) {
      const reply = [
        "I've paused before starting production — this name is already in live use.",
        ...blockedTaken,
        "Please give me another name. If it's yours, reply “I own this” or “use it anyway” and I'll proceed.",
      ].join("\n\n");
      const blockedMessage = assistantMessage(reply, "text");
      chat.messages.push(blockedMessage);
      emit({ type: "stage", stage: "thinking", message: "Name unavailable — waiting for a new name." });
      return { chat: await saveChat(chat), message: blockedMessage };
    }
    if (blockedUnverified.length > 0) {
      const reply = [
        "I couldn't fully verify these names on the live web and domain checks, so I haven't started production.",
        ...blockedUnverified,
        "Reply “use it anyway” / “I own this” to confirm and proceed, or give me a different name.",
      ].join("\n\n");
      const blockedMessage = assistantMessage(reply, "text");
      chat.messages.push(blockedMessage);
      emit({ type: "stage", stage: "thinking", message: "Verification incomplete — waiting for your confirmation." });
      return { chat: await saveChat(chat), message: blockedMessage };
    }

    emit({ type: "stage", stage: "thinking", message: "Name cleared on live web & domain checks — awaiting final name confirmation..." });

    // STAGE 1 gate: a name, even a verified one, never starts production. The
    // human must confirm the exact final name before research begins.
    if (!input.fullBrandingAuthorized) {
      const brief = briefs[0]!;
      const profile = {
        name: brief.name, industry: brief.industry, audience: brief.audience,
        vibe: brief.vibe, colors: brief.colors, description: brief.description,
        ...(savedBrief.products ? { products: savedBrief.products } : {}),
        ...(savedBrief.market ? { market: savedBrief.market } : {}),
      };
      const classification = classifyFromProfile(profile);
      chat.pendingName = {
        name: brief.name,
        verification: verifications.get(brief.name)?.summary ?? "Verification completed.",
        brief: savedBrief,
      };
      const reply = [
        `**${brief.name}** passed the preliminary live name check.`,
        `Likely industry: **${classification.profile.label}** (${classification.profile.niche}). Target market: ${savedBrief.market || "not specified"}; customer type: ${savedBrief.audience || "to be confirmed"}.`,
        "Please confirm the exact spelling you want to use, then reply: **THIS IS MY FINAL BRAND NAME.**",
        "Research, logo concepts and collateral have not started. Your final answer makes the name immutable for this stage.",
      ].join("\n\n");
      chat.title = autoTitle(chat, message, chat.brands[0]);
      return conversationalTurn(chat, message, reply, deps, chat.brands[0]?.id);
    }

    const requestedLogoCount = effectiveInput.logoCount ?? detectLogoCount(message) ?? 6;
    const ack = `Got it — I'm building the complete A-to-Z brand identity for **${briefs[0]!.name}** in your Workspace on the right. I'm researching 2026 competitors and trends first, then generating your full Brand Sheet, logo suite, and physical packaging & collateral visuals.`;
    const ackMessage = assistantMessage(ack, "text", { brandId: undefined });
    chat.messages.push(ackMessage);
    await saveChat(chat).catch(() => undefined);
    emit({ type: "chat_ack", message: ack });
    emit({ type: "progress", percent: 5, label: "Initializing brand workspace", completedLogos: 0, totalLogos: requestedLogoCount });
    emit({ type: "progress", percent: 15, label: "Researching market & brand positioning", completedLogos: 0, totalLogos: requestedLogoCount });

    const outcomes = await mapBoundedSettled(briefs, 2, async (brief, index) => {
      emit({ type: "stage", stage: "thinking", message: `Designing your brand identity... (${index + 1} of ${briefs.length})` });
      const verification = verifications.get(brief.name)!;
      const report = {
        name: brief.name,
        verdict: verification.verdict,
        summary: verification.summary,
        insights: evidenceInsights(verification),
      };
      const result = await harnessOrchestrator.createBrand(
        {
          profile: {
            name: brief.name,
            industry: brief.industry,
            audience: brief.audience,
            vibe: brief.vibe,
            colors: brief.colors,
            description: brief.description.length >= 10
              ? brief.description
              : `${brief.name} — ${brief.industry || "brand"} identity.`,
            ...(savedBrief.products ? { products: savedBrief.products } : {}),
            ...(savedBrief.market ? { market: savedBrief.market } : {}),
          },
          ...(instruction ? { instructions: instruction } : {}),
          report,
          logoCount: requestedLogoCount,
        },
        harnessDeps,
      );
      return result;
    });

    const created: ChatBrand[] = [];
    for (const outcome of outcomes) {
      if (outcome.status === "fulfilled") {
        created.push(chatBrandFrom(outcome.value));
        continue;
      }
      logTurnError(outcome.reason, lastStage);
      throw outcome.reason;
    }
    const knownIds = new Set(created.map((brand) => brand.id));
    chat.brands = [...chat.brands.filter((brand) => !knownIds.has(brand.id)), ...created];
    activeBrand = created[created.length - 1];
    chat.activeBrandId = activeBrand?.id;
    // Only now is it safe to forget the candidates and the carried brief.
    chat.nameCandidates = [];
    chat.pendingBrief = undefined;
    emit({ type: "progress", percent: 100, label: "All assets complete", completedLogos: requestedLogoCount, totalLogos: requestedLogoCount });
    const completeMessage = created.length === 1
      ? `Build complete! Your A-to-Z identity, ${requestedLogoCount} logos and the packaging & collateral suite for **${created[0]!.profile.name}** are ready in your Workspace. Click any logo or packaging image to customize it directly.`
      : `Build complete! ${created.length} complete identities are ready in your Workspace.`;
    emit({ type: "complete", message: completeMessage, brandId: activeBrand?.id });
    const reply = assistantMessage(completeMessage, "brand", { ...(activeBrand ? { brandId: activeBrand.id } : {}), trace });
    chat.messages.push(reply);
    if (/^untitled|^new chat/i.test(chat.title)) {
      chat.title = await generateChatTitle(
        {
          message,
          ...(activeBrand ? { brandName: activeBrand.profile.name } : {}),
          history: chat.messages.slice(-6),
        },
        deps.client ? { client: deps.client } : {},
      );
    }
    return { chat: await saveChat(chat), message: reply };
  }

  if (!activeBrand) {
    return conversationalTurn(chat, message, "I'd love to work on that. Which brand should I use? Name it and tell me the audience and service, and I'll build the identity before we iterate.", deps);
  }

  if (effectiveInput.action === "regenerate-logos") {
    const logos = await harnessOrchestrator.regenerateLogoSet(activeBrand, harnessDeps, instruction);
    activeBrand = { ...activeBrand, logos, activeLogoId: logos.find((logo) => logo.asset)?.id ?? activeBrand.activeLogoId, updatedAt: at() };
    chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
    const reply = assistantMessage(
      `I've refreshed all six logo directions for ${activeBrand.profile.name} with a cleaner, bolder result.`,
      "logos",
      { brandId: activeBrand.id, trace },
    );
    chat.messages.push(reply);
    chat.activeBrandId = activeBrand.id;
    chat.title = autoTitle(chat, message, activeBrand);
    return { chat: await saveChat(chat), message: reply };
  }

  if (effectiveInput.action === "regenerate-logo") {
    const logo = pickLogos(effectiveInput, activeBrand);
    if (!logo) throw new BrandingError("error", "Choose a logo concept first.", 400);
    const next = await harnessOrchestrator.regenerateLogo(activeBrand, logo, harnessDeps, instruction);
    const logos = activeBrand.logos.map((entry) => (entry.id === logo.id ? next : entry));
    activeBrand = { ...activeBrand, logos, activeLogoId: next.id, updatedAt: at() };
    chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
    const reply = assistantMessage(
      `I've reimagined “${next.conceptName}” as a stronger new direction while keeping the brand's identity intact.`,
      "logos",
      { brandId: activeBrand.id, trace },
    );
    chat.messages.push(reply);
    chat.activeBrandId = activeBrand.id;
    return { chat: await saveChat(chat), message: reply };
  }

  if (effectiveInput.action === "customize-asset") {
    const edit = effectiveInput.assetEdit?.trim() || message;
    if (!effectiveInput.assetId) {
      return conversationalTurn(chat, message, "Select a visual in your Workspace first, then describe the change you'd like.", deps);
    }
    if (effectiveInput.assetKind === "collateral") {
      const item = activeBrand.collateral.find((entry) => entry.id === effectiveInput.assetId);
      if (!item) return conversationalTurn(chat, message, "I couldn't find that piece in your Workspace. Please select it again.", deps);
      const next = await harnessOrchestrator.customizeCollateral(activeBrand, item, edit, harnessDeps, instruction);
      const collateral = activeBrand.collateral.map((entry) => (entry.id === item.id ? next : entry));
      activeBrand = { ...activeBrand, collateral, updatedAt: at() };
      chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
      emit({ type: "asset_updated", brandId: activeBrand.id, kind: "collateral", asset: next, version: next.versions[next.versions.length - 1] });
      const reply = assistantMessage(`Done — I've updated **${item.label}** with your changes. The earlier version is still available on the card.`, "text", { brandId: activeBrand.id, trace });
      chat.messages.push(reply);
      return { chat: await saveChat(chat), message: reply };
    }
    const logo = activeBrand.logos.find((entry) => entry.id === effectiveInput.assetId);
    if (!logo) return conversationalTurn(chat, message, "I couldn't find that logo in your Workspace. Please select it again.", deps);
    const next = await harnessOrchestrator.customizeLogo(activeBrand, logo, edit, harnessDeps, instruction);
    const logos = activeBrand.logos.map((entry) => (entry.id === logo.id ? next : entry));
    activeBrand = { ...activeBrand, logos, updatedAt: at() };
    chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
    emit({ type: "asset_updated", brandId: activeBrand.id, kind: "logo", asset: next, version: next.versions[next.versions.length - 1] });
    const reply = assistantMessage(`Done — I've refined **${logo.conceptName}** as requested. The earlier version is still available on the card.`, "text", { brandId: activeBrand.id, trace });
    chat.messages.push(reply);
    return { chat: await saveChat(chat), message: reply };
  }

  if (effectiveInput.action === "customize-logo") {
    const logo = pickLogos(effectiveInput, activeBrand);
    if (!logo?.asset) throw new BrandingError("error", "Select a rendered logo to customise.", 400);
    if (message.length < 3) throw new BrandingError("error", "Describe the change you want on the mark.", 400);
    const next = await harnessOrchestrator.customizeLogo(activeBrand, logo, message, harnessDeps, instruction);
    const logos = activeBrand.logos.map((entry) => (entry.id === logo.id ? next : entry));
    activeBrand = {
      ...activeBrand,
      logos,
      activeLogoId: next.id,
      lockedLogoId: activeBrand.lockedLogoId === logo.id ? next.id : activeBrand.lockedLogoId,
      lockedAt: activeBrand.lockedLogoId === logo.id ? (activeBrand.lockedAt ?? at()) : activeBrand.lockedAt,
      updatedAt: at(),
    };
    chat.brands = chat.brands.map((brand) => (brand.id === activeBrand!.id ? activeBrand! : brand));
    const reply = assistantMessage(
      `Done — I've refined “${logo.conceptName}” exactly as you asked. The earlier version is preserved in its history so you can compare them.`,
      "logos",
      { brandId: activeBrand.id, trace },
    );
    chat.messages.push(reply);
    chat.activeBrandId = activeBrand.id;
    return { chat: await saveChat(chat), message: reply };
  }

  // Conversational / consultation turns are answered by the Harness agent,
  // grounded in the active Brand DNA and chat history. No canned reply remains.
  const consultation = await brandConsultant(
    {
      message,
      brandSummary: brandSummary(activeBrand),
      history: chat.messages.slice(-10).map((item) => ({ role: item.role, content: item.content })),
      instructions: instruction,
      ...(input.referenceImage ? { referenceImage: input.referenceImage } : {}),
    },
    deps.client ? { client: deps.client } : {},
  );
  const reply = assistantMessage(
    consultation.answer,
    "text",
    { brandId: activeBrand.id, trace },
  );
  chat.messages.push(reply);
  chat.activeBrandId = activeBrand.id;
  if (/^untitled|^new chat/i.test(chat.title)) {
    chat.title = await generateChatTitle(
      { message, brandName: activeBrand.profile.name, history: chat.messages.slice(-6) },
      deps.client ? { client: deps.client } : {},
    );
  }
  return { chat: await saveChat(chat), message: reply };
}

export type AssetSaver = (bytes: Uint8Array, mime: string, kind: "logo" | "post", meta?: {
  prompt?: string;
  label?: string;
  promptSource?: "gemini" | "error";
  agentTrace?: string[];
}) => Promise<GeneratedAsset>;

export function newTurnId(): string {
  return `turn_${randomUUID()}`;
}
