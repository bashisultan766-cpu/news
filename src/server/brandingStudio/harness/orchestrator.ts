/**
 * Central Branding Harness Orchestrator — Phase 2 frontier engine.
 *
 * Each brand runs a fresh end-to-end harness. After strategy and identity,
 * every one of the six logo techniques runs its OWN isolated lane:
 *   Engine A: logoCraftLane (fresh geometry / metaphor / grid per technique)
 *   Engine B: promptMasterEngineer (model-calibrated master prompt)
 *   Engine C: promptRefiner + creativeDirectorCritic (one fast refinement pass,
 *             >= 8.5 weighted score)
 * A cross-lane audit then rejects conceptual collisions and re-runs BOTH
 * craft and prompt engineering for the colliding lanes. Only approved prompts
 * reach the 15-account Cloudflare pool.
 */

import { randomUUID } from "node:crypto";
import type {
  AdaptiveCollateralItem,
  BrandProfile,
  GeneratedAsset,
  AspectRatio,
} from "@/lib/brandingStudio/types";
import type { AgencyBrandKit, DesignMasterStyle, HarnessEvent, MarketResearchDossier, ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import {
  LOGO_TECHNIQUES,
  type BrandDNA,
  type BrandStrategy,
  type ChatBrand,
  type ChatLogo,
  type CollateralAsset,
  type LogoConceptSpec,
  type LogoCritique,
  type LogoPrompt,
  type LogoTechniqueId,
  type SocialCampaignPost,
} from "@/lib/brandingStudio/studioTypes";
import type { BrandImageInput } from "../imageProvider";
import { generateBrandImage, generateBrandImageBatch } from "../imageProvider";
import { getAsset } from "../assetStorage";
import type { GeminiClient } from "../geminiClient";
import { GeminiClient as GeminiClientImpl } from "../geminiClient";
import type { GeminiDeps, ImageOutput } from "../gemini";
import { mapBoundedSettled } from "../parallel";
import { BrandingError } from "../errors";
import { agentBus, type AgentBus, type CritiquePayload } from "./agentBus";
import { recordBrandL2, recordLesson, snapshot } from "./continualHarness";
import { decideProductionPlan } from "./creativeLeadAgent";
import { brandStrategist, type StrategistResult } from "./agents/brandStrategist";
import { marketResearch, type ExploreCompetitors } from "./agents/marketResearchAgent";
import { collateralArtDirector, collateralKinds, type CollateralKind } from "./agents/collateralArtDirector";
import { identityArchitect } from "./agents/identityArchitect";
import { logoCraftLane } from "./agents/logoCraftDirector";
import { promptMasterEngineer } from "./agents/promptMasterEngineer";
import { promptRefiner } from "./agents/promptRefiner";
import {
  approveLogoLane,
  socialCampaignCritic,
} from "./agents/creativeDirectorCritic";
import { crossSetAudit, type Collision } from "./agents/crossSetAuditor";
import { failedCampaignPost, socialCampaignDirector, type CampaignPlan } from "./agents/socialCampaignDirector";
import { asRecord, arrSchema, objSchema, str, strSchema } from "./agents/agentUtils";
import { buildIndustryIntel, industryLessons } from "@/server/industry/guidance";
import { evaluateDraft, guardIdentity } from "./agents/brandDnaGuard";
import { recordRejection, recordWin, relevantLessons } from "./learningStore";

export const HARNESS_STAGES = [
  "Brand Strategist",
  "Identity Architect",
  "Logo Craft (6 isolated lanes)",
  "Prompt Master (per lane)",
  "Adversarial Flaw-Finder",
  "Creative Director QA",
  "Cloudflare Pool",
] as const;

export type SaveAssetFn = (
  bytes: Uint8Array,
  mime: string,
  kind: "logo" | "post" | "packaging",
  meta?: { prompt?: string; label?: string; promptSource?: "gemini" | "error"; agentTrace?: string[] },
) => Promise<GeneratedAsset>;

export type HarnessDeps = {
  signal?: AbortSignal;
  emit?: (event: HarnessEvent) => void;
  save: SaveAssetFn;
  client?: GeminiClient;
  style?: DesignMasterStyle;
  generate?: GeminiDeps["generate"];
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  render?: (input: BrandImageInput) => Promise<ImageOutput>;
  /** User-supplied visual reference forwarded to every image render. */
  referenceImage?: { base64: string; mimeType: string };
  /** Direct agent-to-agent messaging (Prime Agent inbox pattern). */
  bus?: AgentBus;
  sessionId?: string;
  /** Injectable live competitor explorer so tests never spawn the live research engine. */
  exploreCompetitors?: ExploreCompetitors;
  /**
   * Server-side approval gate. The chat turn supplies a handler that checks the
   * persisted workflow stage; generation never proceeds without it. Tests that
   * exercise the pure harness may omit it.
   */
  gate?: (operation: "logos" | "collateral" | "social", brandId?: string) => void;
  /** Other approved Brand DNA in this workspace, used to reject clone identities. */
  existingBrands?: { id: string; name: string; dna: BrandDNA }[];
};

function now(): string {
  return new Date().toISOString();
}

type TraceStatus = Extract<HarnessEvent, { type: "trace" }>["status"];

function trace(deps: HarnessDeps, stage: string, label: string, status: TraceStatus, detail?: string): void {
  deps.emit?.({ type: "trace", stage, label, status, ...(detail ? { detail } : {}) });
}

/**
 * Result of a critic pass translated into an honest operational state. A
 * rejection is REVISION (not FAILED) while a correction is in flight, and only
 * becomes FAILED when the bounded retry budget is exhausted.
 */
function criticTraceStatus(issues: readonly string[], willRetry: boolean): TraceStatus {
  if (issues.length === 0) return "success";
  return willRetry ? "revision" : "failed";
}

/**
 * Server-side diagnostic for a lane that never produced a mark. Emitted before
 * the client-safe message is formatted; keys, account ids and prompts are
 * redacted so the log reveals the real cause without leaking a credential.
 */
function warnLaneFailure(technique: LogoTechniqueId, reason: unknown): void {
  const detail = reason && typeof reason === "object"
    ? reason as { kind?: unknown; message?: unknown }
    : {};
  const kind = typeof detail.kind === "string" ? detail.kind : "error";
  const raw = reason instanceof Error
    ? reason.message
    : typeof detail.message === "string" ? detail.message : String(reason);
  const message = raw
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .slice(0, 400);
  console.warn("logo.lane.failed", { technique, kind, message });
}

async function stage<T>(deps: HarnessDeps, agent: string, label: string, job: () => Promise<T>): Promise<T> {
  trace(deps, agent, label, "running");
  try {
    const result = await job();
    trace(deps, agent, label, "done");
    return result;
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : "The stage failed without a reason.";
    trace(deps, agent, label, "failed", reason);
    throw error;
  }
}

const FLAGSHIP_IMAGE_STANDARD =
  "Agency flagship standard: Pentagram / Swiss precision, razor-sharp flat vector geometry with exact brand typography and zero misspelled letters; for physical objects, studio softbox lighting, tactile matte and embossed retail textures, accurate logo placement, grounded realistic shadows and an 85mm commercial lens look. Never gradients, clutter, plastic surfaces or cartoon styling.";

function promptWithNegatives(prompt: LogoPrompt): string {
  return `${prompt.prompt} ${FLAGSHIP_IMAGE_STANDARD} Avoid: ${prompt.negativePrompt}.`;
}

function siblingSummaries(technique: LogoTechniqueId): string[] {
  return LOGO_TECHNIQUES.filter((item) => item.id !== technique).map(
    (item) => `${item.label}: ${item.constructionBrief}`,
  );
}

/** Hard wall-clock cap for a single image including every provider failover. */
const IMAGE_TIMEOUT_MS = 35_000;

async function renderImage(deps: HarnessDeps, input: BrandImageInput): Promise<ImageOutput> {
  const effectiveInput: BrandImageInput = {
    ...input,
    ...(input.referenceImage || deps.referenceImage
      ? { referenceImage: input.referenceImage ?? deps.referenceImage }
      : {}),
  };
  if (deps.render) return deps.render(effectiveInput);
  return generateBrandImage(effectiveInput, {
    ...(deps.signal ? { signal: deps.signal } : {}),
    ...(deps.generate ? { generate: deps.generate } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    timeoutMs: IMAGE_TIMEOUT_MS,
  });
}

/**
 * Resolve the brand's locked logo, or the top-scored rendered logo when none
 * is locked yet, and load its real bytes for multimodal reference. Never
 * fabricates a reference: a missing or unreadable asset yields undefined.
 */
/** Keep a human-approved master inside a freshly generated logo set. */
export function preserveLockedLogo<T extends { id: string; technique: LogoTechniqueId }>(
  logos: readonly T[],
  locked: T | undefined,
): T[] {
  if (!locked) return [...logos];
  const next = [...logos];
  const index = next.findIndex((logo) => logo.technique === locked.technique);
  if (index >= 0) next[index] = locked;
  else if (next.length > 0) next[next.length - 1] = locked;
  else next.push(locked);
  return next;
}

export async function lockedLogoReference(
  brand: Pick<ChatBrand, "lockedLogoId" | "logos">,
): Promise<BrandImageInput["referenceImage"] | undefined> {
  const rendered = (Array.isArray(brand.logos) ? brand.logos : [])
    .filter((logo) => logo?.status === "ok" && logo.asset);
  const locked = brand.lockedLogoId
    ? rendered.find((logo) => logo.id === brand.lockedLogoId || logo.asset?.id === brand.lockedLogoId)
    : undefined;
  const fallback = rendered.reduce<ChatLogo | undefined>(
    (best, logo) =>
      !best || (logo.critique?.score ?? 0) > (best.critique?.score ?? 0) ? logo : best,
    undefined,
  );
  const logo = locked ?? fallback;
  if (!logo?.asset) return undefined;
  const stored = await getAsset(logo.asset.id).catch(() => null);
  if (!stored?.bytes?.length) return undefined;
  return {
    base64: Buffer.from(stored.bytes).toString("base64"),
    mimeType: stored.mime,
    role: "logo",
  };
}

/** Map an adaptive plan entry back to a collateral item for rebuild flows. */
function planItemFor(brand: ChatBrand, kind: string): AdaptiveCollateralItem | undefined {
  return brand.dna.adaptiveCollateralPlan?.find((item) => item.kind === kind);
}

/* ── Lane result contract ───────────────────────────────────────────────── */

export type LaneResult = {
  technique: LogoTechniqueId;
  concept: LogoConceptSpec;
  prompt: LogoPrompt;
  critique: LogoCritique;
};

export type LaneInput = {
  dna: BrandDNA;
  dossier: ResearchDossier;
  technique: LogoTechniqueId;
  brandName: string;
  industry: string;
  products?: string;
  market?: string;
  instructions?: string;
  revisionNote?: string;
  feedback?: string[];
  lessons?: string;
  siblings?: string[];
  differentiation?: string;
  competitorCliches?: string[];
  competitors?: string[];
};

/** One complete isolated engine-A → B → C lane. No Cloudflare call occurs here. */
export async function runLogoLane(input: LaneInput, deps: HarnessDeps): Promise<LaneResult> {
  const label = LOGO_TECHNIQUES.find((item) => item.id === input.technique)?.shortLabel ?? input.technique;
  const siblings = input.siblings ?? siblingSummaries(input.technique);
  const lessons = input.lessons ?? "";
  const bus = deps.bus ?? agentBus;
  const baseSession = deps.sessionId ?? `brand:${input.brandName}`;
  // Scope every message to this lane so concurrent lanes can never steal each
  // other's critique or consensus traffic.
  const sessionId = `${baseSession}:${input.technique}`;

  try {
    const crafted = await stage(deps, "Logo Craft", `Isolated ${label} geometry investigation`, () =>
      logoCraftLane(
        {
          dna: input.dna,
          dossier: input.dossier,
          technique: input.technique,
          brandName: input.brandName,
          ...(input.products ? { products: input.products } : {}),
          ...(input.market ? { market: input.market } : {}),
          ...(input.instructions ? { instructions: input.instructions } : {}),
          ...(input.feedback ? { feedback: input.feedback } : {}),
          ...(input.revisionNote ? { revisionNote: input.revisionNote } : {}),
          ...(lessons ? { lessons } : {}),
          ...(input.differentiation ? { differentiation: input.differentiation } : {}),
          ...(input.competitorCliches ? { competitorCliches: input.competitorCliches } : {}),
          ...(input.competitors ? { competitors: input.competitors } : {}),
        },
        deps.client ? { client: deps.client } : {},
      ),
    );
    const concept = crafted.concept;

    const publishCritique = (verdicts: LogoCritique[]) => {
      for (const verdict of verdicts.filter((item) => !item.approved)) {
        trace(
          deps,
          "Creative Critic",
          `${label}: critic requested a correction`,
          "revision",
          verdict.issues.length
            ? verdict.issues.join(" | ")
            : `Score ${verdict.score}/10 is below the approval threshold.`,
        );
        bus.send({
          sessionId,
          from: "adversarial-critic",
          to: "prompt-master",
          kind: "revision",
          payload: {
            approved: verdict.approved,
            score: verdict.score,
            issues: verdict.issues,
            target: "prompt-master",
          } satisfies CritiquePayload,
        });
      }
    };

    const engineered = await stage(deps, "Prompt Master", `Engineering the ${label} master prompt`, () =>
      promptMasterEngineer(
        {
          dna: input.dna,
          dossier: input.dossier,
          concepts: [concept],
          brandName: input.brandName,
          ...(input.instructions ? { instructions: input.instructions } : {}),
          ...(input.revisionNote ? { revisionNote: input.revisionNote } : {}),
          ...(input.feedback ? { feedback: input.feedback } : {}),
          ...(lessons ? { lessons } : {}),
        },
        deps.client ? { client: deps.client } : {},
      ),
    );

    let current = engineered.prompts[0]!;
    const approved = await stage(deps, "Adversarial QA", `Auditing and rebuilding ${label}`, () =>
      approveLogoLane(
        {
          initial: current,
          dna: input.dna,
          specs: [concept],
          brandName: input.brandName,
          siblings,
          lessons,
          requireDistinctness: false,
          onIteration: (_iteration, verdicts) => publishCritique(verdicts),
          ...(input.revisionNote ? { revisionNote: input.revisionNote } : {}),
          rebuild: async (feedback, _iteration, reference) => {
            // The Prompt Master drains the critic's direct inbox before rebuilding.
            const inbox = bus.drain("prompt-master", sessionId);
            const inboxFeedback = inbox.flatMap((message) => {
              if (message.kind !== "revision") return [];
              const issues = (message.payload as CritiquePayload | undefined)?.issues;
              return Array.isArray(issues) ? issues.map(String) : [];
            });
            const refinement = await promptRefiner(
              {
                prompt: current,
                concept,
                dna: input.dna,
                brandName: input.brandName,
                siblings,
                criticFeedback: [...new Set([...feedback, ...inboxFeedback])],
                ...(reference ? { criticReference: reference } : {}),
                lessons,
                ...(input.instructions ? { instructions: input.instructions } : {}),
              },
              deps.client ? { client: deps.client } : {},
            );
            await recordRejection({
              technique: input.technique,
              industry: input.industry,
              issues: refinement.flaws,
              fix: refinement.rebuilt.prompt,
              score: 0,
            }).catch(() => undefined);
            await recordLesson({
              technique: input.technique,
              issue: refinement.flaws.join(" | "),
              fix: refinement.rebuilt.prompt,
              scope: `industry:${input.industry}`,
            }).catch(() => undefined);
            // Three structural findings trigger a REVISION, never a red FAILED
            // marker: the bounded correction is still in progress.
            trace(
              deps,
              "Adversarial Flaw-Finder",
              `${label}: ${refinement.flaws.length} structural flaw${refinement.flaws.length === 1 ? "" : "s"} found`,
              "revision",
              refinement.flaws.join(" | "),
            );
            trace(deps, "Revision Desk", `Rebuilding ${label} from critic findings`, "retrying",
              `Attempt 1 of 1 · ${refinement.flaws[0] ?? "critic feedback applied"}`);
            current = refinement.rebuilt;
            return current;
          },
        },
        deps.client ? { client: deps.client } : {},
      ),
    );

    trace(
      deps,
      "Creative Critic",
      `${label}: concept approved at ${approved.verdicts[0]?.score ?? 0}/10`,
      "approved",
      "Independent critic verdict accepted; prompt released to the image engine.",
    );
    return {
      technique: input.technique,
      concept,
      prompt: approved.prompts[0]!,
      critique: approved.verdicts[0]!,
    };
  } finally {
    // A lane never leaves messages behind for the next concurrent run.
    bus.clear(sessionId);
  }
}

/** Fill the requested isolated lanes with bounded, unstaggered concurrency. */
export type LaneFailure = { technique: LogoTechniqueId; reason: unknown };

async function runAllLanes(
  input: Omit<LaneInput, "technique" | "siblings">,
  deps: HarnessDeps,
  count: number,
  planned?: LogoTechniqueId[],
): Promise<{ lanes: LaneResult[]; failures: LaneFailure[] }> {
  const techniques = planned?.length
    ? planned
    : LOGO_TECHNIQUES.slice(0, count).map((item) => item.id as LogoTechniqueId);
  const settled = await mapBoundedSettled(techniques, 4, async (technique) =>
    runLogoLane({ ...input, technique }, deps),
  );
  const lanes: LaneResult[] = [];
  const failures: LaneFailure[] = [];
  settled.forEach((item, index) => {
    if (item.status === "fulfilled") {
      lanes.push(item.value);
      return;
    }
    const technique = techniques[index]!;
    warnLaneFailure(technique, item.reason);
    failures.push({ technique, reason: item.reason });
  });
  return { lanes, failures };
}

type RenderedLogo = { logo: ChatLogo; image: ImageOutput | null };

/** Render only critic-approved prompts, using the pool's batch path when available. */
async function renderApproved(results: LaneResult[], deps: HarnessDeps): Promise<RenderedLogo[]> {
  const inputs: BrandImageInput[] = results.map((item) => ({
    prompt: promptWithNegatives(item.prompt),
    aspectRatio: "1:1",
    ...(deps.referenceImage ? { referenceImage: deps.referenceImage } : {}),
  }));

  let outputs: (ImageOutput | null)[];
  let failures: { index: number; error: string }[] = [];
  if (deps.render) {
    const settled = await mapBoundedSettled(inputs, 4, (input, index) => {
      deps.emit?.({
        type: "stage",
        stage: "logos",
        message: `Rendering ${results[index]?.concept.conceptName ?? "concept"} (${index + 1} of ${inputs.length})…`,
      });
      return deps.render!(input);
    });
    outputs = settled.map((item) => (item.status === "fulfilled" ? item.value : null));
    failures = settled.flatMap((item, index) =>
      item.status === "rejected"
        ? [{ index, error: item.reason instanceof Error ? item.reason.message : "Render failed." }]
        : [],
    );
  } else {
    const batch = await generateBrandImageBatch(inputs, {
      ...(deps.signal ? { signal: deps.signal } : {}),
      ...(deps.generate ? { generate: deps.generate } : {}),
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      concurrency: 4,
      timeoutMs: IMAGE_TIMEOUT_MS,
    });
    outputs = batch.outputs;
    failures = batch.failures;
  }

  return results.map((result, index) => {
    const concept = result.concept;
    const image = outputs[index] ?? null;
    const failure = failures.find((item) => item.index === index)?.error;
    if (image?.bytes?.length) {
      if (image.account) {
        trace(deps, "Cloudflare", `Cloudflare Pool [${image.account.label} · #${image.account.index + 1}]`, "done");
      }
    }
    const base: ChatLogo = {
      id: `logo_${randomUUID()}`,
      technique: result.technique,
      label: concept.label,
      conceptName: concept.conceptName,
      rationale: concept.rationale,
      concept,
      prompt: result.prompt.prompt,
      negativePrompt: result.prompt.negativePrompt,
      critique: result.critique,
      asset: null,
      status: image?.bytes?.length ? "ok" : "error",
      ...(image?.bytes?.length
        ? {}
        : { note: failure ?? "No rendered image was returned. No placeholder was created." }),
      versions: [],
      createdAt: now(),
    };
    return { logo: base, image: image?.bytes?.length ? image : null };
  });
}

/** Save rendered logos after the batch returns. */
async function persistLogos(rendered: RenderedLogo[], deps: HarnessDeps): Promise<ChatLogo[]> {
  return Promise.all(rendered.map(async ({ logo, image }) => {
    if (!image) return logo;
    const asset = await deps.save(image.bytes, image.mime, "logo", {
      prompt: logo.prompt,
      label: logo.conceptName,
      promptSource: "gemini",
      agentTrace: [...HARNESS_STAGES],
    });
    return {
      ...logo,
      asset,
      status: "ok" as const,
      note: undefined,
      versions: [{
        id: `ver_${randomUUID()}`,
        prompt: logo.prompt,
        note: "Initial concept",
        asset,
        status: "ok" as const,
        createdAt: now(),
      }],
    };
  }));
}

export type CreateBrandInput = {
  profile: BrandProfile;
  instructions?: string;
  report?: unknown;
  logoCount?: number;
};

export type CreateBrandResult = {
  brandId: string;
  profile: BrandProfile;
  strategy: BrandStrategy;
  dossier: ResearchDossier;
  marketResearch: MarketResearchDossier;
  dna: BrandDNA;
  kit: AgencyBrandKit["kit"];
  agencyKit: AgencyBrandKit;
  logos: ChatLogo[];
  collateral: CollateralAsset[];
  trace: string[];
};

async function identitySystem(input: CreateBrandInput, deps: HarnessDeps) {
  deps.emit?.({ type: "progress", percent: 15, label: "Researching 2026 competitors & trends", completedLogos: 0, totalLogos: input.logoCount ?? 6 });
  const research = await stage(deps, "Market Research", "Researching live competitors, trends and clichés", () =>
    marketResearch(input.profile, {
      ...(deps.client ? { client: deps.client } : {}),
      ...(deps.signal ? { signal: deps.signal } : {}),
      ...(deps.exploreCompetitors ? { exploreCompetitors: deps.exploreCompetitors } : {}),
    }),
  );
  const strategist: StrategistResult & { model: string } = await stage(deps, "Brand Strategist", "Investigating archetype, audience and visual territory", () =>
    brandStrategist(
      {
        profile: input.profile,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(input.report !== undefined ? { report: input.report } : {}),
        marketResearch: research.dossier,
      },
      deps.client ? { client: deps.client } : {},
    ),
  );

  const agencyKit = await stage(deps, "Identity Architect", "Locking signature colour, type and supergraphic DNA", () =>
    identityArchitect(
      {
        profile: input.profile,
        dossier: strategist.dossier,
        strategy: strategist.strategy,
        strategyBible: strategist.strategyBible,
        style: deps.style ?? "Swiss Minimalist",
        ...(input.instructions ? { instructions: input.instructions } : {}),
        differentiation: guardIdentity(input.profile.name, deps.existingBrands ?? []).directive,
        industryIntel: buildIndustryIntel(research.dossier, input.profile),
      },
      deps.client ? { client: deps.client } : {},
    ),
  );
  if (!agencyKit.dna) {
    throw new BrandingError("error", "The Identity Architect did not produce Brand DNA. No brand was fabricated.", 502);
  }
  const originality = evaluateDraft(agencyKit.dna, deps.existingBrands ?? []);
  agencyKit.dna = {
    ...agencyKit.dna,
    differentiation: {
      conflicts: originality.conflicts.map((item) => ({
        brandName: item.brandName, score: item.score, reasons: item.reasons,
      })),
      note: originality.directive,
    },
  };
  if (originality.conflicts.length) {
    trace(deps, "Brand DNA Guard", "Identity overlaps an existing brand", "warning", originality.directive);
  } else {
    trace(deps, "Brand DNA Guard", "Identity originality verified against saved brands", "success");
  }
  return { strategist, agencyKit, marketResearch: research.dossier };
}

type ResearchSlice = Pick<MarketResearchDossier, "differentiation" | "clichesToAvoid" | "competitorLandscape">;

/** Narrow live-research signals shared by logo and collateral lane inputs. */
function researchSlice(research?: ResearchSlice) {
  return {
    ...(research?.differentiation ? { differentiation: research.differentiation } : {}),
    ...(research?.clichesToAvoid?.length
      ? { competitorCliches: research.clichesToAvoid.slice(0, 6).map((item) => item.cliche) }
      : {}),
    ...(research?.competitorLandscape?.length
      ? { competitors: research.competitorLandscape.slice(0, 5).map((item) => item.name) }
      : {}),
  };
}

const COLLATERAL_NEGATIVES =
  "no tiny body text, no barcodes, no QR codes, no garbled letters, no off-brand pastel or pink backdrop, no generic phone box, no gradient, no watermark, no clutter, no bevel, no glow";

function laneInputFor(
  dna: BrandDNA,
  dossier: ResearchDossier,
  brandName: string,
  industry: string,
  instructions?: string,
  lessons?: string,
  products?: string,
  market?: string,
  research?: Pick<MarketResearchDossier, "differentiation" | "clichesToAvoid" | "competitorLandscape">,
): Omit<LaneInput, "technique" | "siblings"> {
  return {
    dna,
    dossier,
    brandName,
    industry,
    ...(products ? { products } : {}),
    ...(market ? { market } : {}),
    ...(instructions ? { instructions } : {}),
    ...(lessons ? { lessons } : {}),
    ...researchSlice(research),
  };
}

const FAILED_LANE_NOTE = "We couldn't finish this direction yet. You can retry it on its own.";

/** Honest retryable row for a lane that never reached a rendered mark. */
function failedLaneLogo(
  technique: LogoTechniqueId,
  reason: unknown,
  lane?: LaneResult,
): ChatLogo {
  const meta = LOGO_TECHNIQUES.find((item) => item.id === technique)!;
  const raw = reason instanceof Error && reason.message
    ? reason.message
    : typeof reason === "string" ? reason : "";
  const laneIssues = lane?.critique?.issues?.length ? lane.critique.issues.join(" | ") : "";
  // Never hide a real provider or critic failure behind a generic retry label.
  const issue = [raw, laneIssues].filter(Boolean).join(" · ") || "This direction could not be completed.";
  return {
    id: `logo_${randomUUID()}`,
    technique,
    label: lane?.concept.label ?? meta.label,
    conceptName: lane?.concept.conceptName ?? meta.shortLabel,
    rationale: lane?.concept.rationale ?? meta.description,
    concept: lane?.concept ?? ({} as never),
    prompt: lane?.prompt.prompt ?? "",
    negativePrompt: lane?.prompt.negativePrompt ?? "",
    critique: lane?.critique ?? {
      technique,
      approved: false,
      score: 0,
      issues: [issue],
      model: "lane-failed",
      source: "fallback",
    },
    asset: null,
    status: "error",
    note: `${FAILED_LANE_NOTE} ${issue}`.slice(0, 500),
    retryable: true,
    versions: [],
    createdAt: now(),
  };
}

async function buildLogoSet(input: {
  dna: BrandDNA;
  dossier: ResearchDossier;
  brandName: string;
  brandId: string;
  industry: string;
  products?: string;
  market?: string;
  logoCount: number;
  instructions?: string;
  lessons?: string;
  research?: Pick<MarketResearchDossier, "differentiation" | "clichesToAvoid" | "competitorLandscape">;
}, deps: HarnessDeps): Promise<ChatLogo[]> {
  const total = Math.max(1, Math.min(10, Math.floor(input.logoCount)));
  // Creative Lead consensus over locked L2 state — deterministic plan, no extra call.
  const plan = decideProductionPlan({
    dna: input.dna,
    dossier: input.dossier,
    requestedCount: total,
    sessionId: deps.sessionId ?? `brand:${input.brandName}`,
    ...(deps.bus ? { bus: deps.bus } : {}),
  });
  const laneInput = laneInputFor(
    input.dna, input.dossier, input.brandName, input.industry,
    input.instructions, input.lessons, input.products, input.market, input.research,
  );
  const batch = await runAllLanes(laneInput, deps, total, plan.techniques);
  let lanes = batch.lanes;
  let failures = batch.failures;
  trace(deps, "Cross-Lane Audit", `${lanes.length} of ${total} concept lanes finished; auditing conceptual collisions`, "done");

  // Zero successful lanes keeps the strict zero-fabrication contract.
  if (lanes.length === 0) {
    throw new BrandingError("error", `Every logo lane failed (0 of ${total}). Nothing was fabricated.`, 502);
  }

  let audit: { collisions: Collision[]; model: string } = { collisions: [], model: "skipped" };
  if (lanes.length > 1) {
    audit = await crossSetAudit(
      {
        specs: lanes.map((lane) => lane.concept),
        prompts: lanes.map((lane) => lane.prompt),
        dna: input.dna,
        brandName: input.brandName,
        lessons: input.lessons,
      },
      deps.client ? { client: deps.client } : {},
    );
  }

  const colliding = new Set<string>();
  for (const collision of audit.collisions) {
    colliding.add(collision.techniqueA);
    colliding.add(collision.techniqueB);
  }
  if (colliding.size) {
    deps.emit?.({
      type: "stage",
      stage: "qa",
      message: `Two directions were too close. Reworking both before rendering.`,
    });
    const bus = deps.bus ?? agentBus;
    const sessionId = deps.sessionId ?? `brand:${input.brandName}`;
    for (const collision of audit.collisions) {
      bus.send({
        sessionId,
        from: "creative-lead",
        to: "logo-craft",
        kind: "revision",
        payload: {
          approved: false,
          score: 0,
          issues: [collision.reason],
          target: "logo-craft",
        } satisfies CritiquePayload,
      });
    }
    const inboxFeedback = bus.drain("logo-craft", sessionId).flatMap((message) => {
      if (message.kind !== "revision") return [];
      const issues = (message.payload as CritiquePayload | undefined)?.issues;
      return Array.isArray(issues) && issues.length ? [issues.map(String).join(" | ")] : [];
    });
    const fixes = await mapBoundedSettled([...colliding], 4, (technique) =>
      runLogoLane({
        ...laneInput,
        technique: technique as LogoTechniqueId,
        feedback: [
          ...audit.collisions
            .filter((item) => item.techniqueA === technique || item.techniqueB === technique)
            .map((item) => item.reason),
          ...inboxFeedback,
        ],
      }, deps),
    );
    fixes.forEach((fix, index) => {
      const target = [...colliding][index]! as LogoTechniqueId;
      if (fix.status === "fulfilled") {
        lanes = lanes.map((lane) => (lane.technique === target ? fix.value : lane));
      } else {
        // A failed rework becomes a retryable row, never a silent old prompt.
        warnLaneFailure(target, fix.reason);
        lanes = lanes.filter((lane) => lane.technique !== target);
        failures = [...failures, { technique: target, reason: fix.reason }];
      }
    });
  }

  deps.emit?.({
    type: "progress",
    percent: 40,
    label: "Brand Sheet ready; crafting logo concepts",
    completedLogos: 0,
    totalLogos: total,
  });

  // Only validated successes advance the progress bar. A failed lane is shown
  // as a failed task, counted separately, and never described as "ready".
  let done = 0;
  let failedCount = 0;
  const emitLogoProgress = (): void => {
    const settled = done + failedCount;
    deps.emit?.({
      type: "progress",
      percent: Math.min(95, 40 + Math.round((done / total) * 55)),
      label: `${done} of ${total} logo concepts ready${failedCount ? ` · ${failedCount} failed` : ""}`,
      completedLogos: done,
      totalLogos: total,
      done,
      total,
      failed: failedCount,
      brandId: input.brandId,
    });
  };
  const outcomes = await mapBoundedSettled(lanes, 4, async (lane, index) => {
    const position = plan.techniques.indexOf(lane.technique) + 1 || index + 1;
    try {
      const rendered = await renderApproved([lane], deps);
      const persisted = rendered[0] ? (await persistLogos([rendered[0]], deps))[0] : null;
      if (!persisted || persisted.status !== "ok") throw new BrandingError("error", "No image was returned.", 502);
      done += 1;
      deps.emit?.({
        type: "logo_ready",
        brandId: input.brandId,
        logo: persisted,
        index: position,
        total,
      });
      emitLogoProgress();
      return persisted;
    } catch (error) {
      warnLaneFailure(lane.technique, error);
      const failed = failedLaneLogo(lane.technique, error, lane);
      failedCount += 1;
      deps.emit?.({
        type: "logo_failed",
        brandId: input.brandId,
        logoId: failed.id,
        index: position,
        total,
        message: failed.note!,
        technique: failed.technique,
        label: failed.label,
        conceptName: failed.conceptName,
      });
      emitLogoProgress();
      return failed;
    }
  });

  const byTechnique = new Map<LogoTechniqueId, ChatLogo>();
  outcomes.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") {
      byTechnique.set(outcome.value.technique, outcome.value);
      return;
    }
    const lane = lanes[index]!;
    byTechnique.set(lane.technique, failedLaneLogo(lane.technique, outcome.reason, lane));
  });

  // Craft / prompt / critic failures are emitted with their REAL lane metadata.
  for (const failure of failures) {
    if (byTechnique.has(failure.technique)) continue;
    const failed = failedLaneLogo(failure.technique, failure.reason);
    byTechnique.set(failure.technique, failed);
    failedCount += 1;
    deps.emit?.({
      type: "logo_failed",
      brandId: input.brandId,
      logoId: failed.id,
      index: plan.techniques.indexOf(failure.technique) + 1 || done + failedCount,
      total,
      message: failed.note!,
      technique: failed.technique,
      label: failed.label,
      conceptName: failed.conceptName,
    });
    emitLogoProgress();
  }

  const logos = plan.techniques.flatMap((technique) => {
    const logo = byTechnique.get(technique);
    return logo ? [logo] : [];
  });
  if (!logos.some((logo) => logo.status === "ok")) {
    throw new BrandingError("error", `Every logo lane failed (0 of ${total}). Nothing was fabricated.`, 502);
  }
  return logos;
}

/**
 * Collateral lanes. Uses the Brand DNA adaptive plan (8-10 industry-specific
 * objects) when present, otherwise the legacy eight generic kinds. Every
 * render carries the locked logo bytes when a logo is available.
 */
export async function buildCollateral(input: {
  dna: BrandDNA;
  dossier: ResearchDossier;
  brandName: string;
  brandId: string;
  industry: string;
  products: string;
  market: string;
  logoConstruction?: string;
  /** Locked logo bytes (role: "logo"), when a rendered logo is available. */
  lockedLogo?: BrandImageInput["referenceImage"];
  instructions?: string;
  lessons?: string;
  logosDone?: number;
  logoCount?: number;
  research?: Pick<MarketResearchDossier, "differentiation" | "clichesToAvoid" | "competitorLandscape">;
}, deps: HarnessDeps): Promise<CollateralAsset[]> {
  const planned = input.dna.adaptiveCollateralPlan?.filter((item) => item.kind && item.label);
  const items: AdaptiveCollateralItem[] = planned?.length
    ? planned.slice(0, 10)
    : collateralKinds().map((kind) => ({
        kind,
        label: META_LABELS[kind] ?? kind,
        category: "packaging" as const,
        aspectRatio: "4:5" as const,
        artDirection: "",
      }));
  const kinds = items.map((item) => item.kind);
  const hasLogo = Boolean(input.lockedLogo);
  let done = 0;
  let failedCount = 0;
  const emitCollateralProgress = (): void => {
    deps.emit?.({
      type: "progress",
      percent: Math.min(98, 75 + Math.round((done / kinds.length) * 23)),
      label: `${done} of ${kinds.length} collateral pieces ready${failedCount ? ` · ${failedCount} failed` : ""}`,
      completedLogos: input.logosDone ?? 0,
      totalLogos: input.logoCount ?? 6,
      done,
      total: kinds.length,
      failed: failedCount,
      brandId: input.brandId,
    });
  };
  const outcomes = await mapBoundedSettled(kinds, 4, async (kind, index) => {
    const planItem = items[index]!;
    try {
      const directed = await collateralArtDirector({
        kind,
        dna: input.dna,
        dossier: input.dossier,
        brandName: input.brandName,
        industry: input.industry,
        products: input.products,
        market: input.market,
        ...(input.logoConstruction ? { logoConstruction: input.logoConstruction } : {}),
        ...(planned?.length ? { planItem } : {}),
        hasLockedLogoReference: hasLogo,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(input.lessons ? { lessons: input.lessons } : {}),
        ...researchSlice(input.research),
      }, deps.client ? { client: deps.client } : {});
      let prompt: LogoPrompt = {
        technique: "modular-emblem",
        prompt: directed.prompt,
        negativePrompt: COLLATERAL_NEGATIVES,
        composition: "Studio flat-lay",
        typography: "Brand type system",
        model: directed.model,
      };
      // Same mandatory ECC gate and two-pass rebuild as customised collateral.
      const approved = await approveLogoLane(
        {
          initial: prompt,
          dna: input.dna,
          specs: [],
          brandName: input.brandName,
          siblings: [],
          ...(input.lessons ? { lessons: input.lessons } : {}),
          requireDistinctness: false,
          rubric: "collateral",
          rebuild: async (feedback) => {
            const rebuilt = await collateralArtDirector({
              kind,
              dna: input.dna,
              dossier: input.dossier,
              brandName: input.brandName,
              industry: input.industry,
              products: input.products,
              market: input.market,
              ...(input.logoConstruction ? { logoConstruction: input.logoConstruction } : {}),
              ...(planned?.length ? { planItem } : {}),
              hasLockedLogoReference: hasLogo,
              ...(input.instructions ? { instructions: input.instructions } : {}),
              ...(input.lessons ? { lessons: input.lessons } : {}),
              ...researchSlice(input.research),
              feedback,
            }, deps.client ? { client: deps.client } : {});
            prompt = { ...prompt, prompt: rebuilt.prompt, model: rebuilt.model };
            return prompt;
          },
        },
        deps.client ? { client: deps.client } : {},
      );
      const finalPrompt = approved.prompts[0]!;
      const image = await renderImage(deps, {
        prompt: promptWithNegatives(finalPrompt),
        aspectRatio: planned?.length
          ? planItem.aspectRatio
          : kind === "storefront" || kind === "social-launch" ? "16:9" : "4:5",
        ...(input.lockedLogo ? { referenceImage: input.lockedLogo } : {}),
      });
      const asset = await deps.save(image.bytes, image.mime, "packaging", {
        prompt: finalPrompt.prompt,
        label: directed.concept.label,
        promptSource: "gemini",
        agentTrace: [...HARNESS_STAGES],
      });
      const final: CollateralAsset = {
        ...directed.concept,
        prompt: finalPrompt.prompt,
        negativePrompt: finalPrompt.negativePrompt,
        critique: approved.verdicts[0]!,
        asset,
        status: "ok",
        versions: [{
          id: `ver_${randomUUID()}`,
          prompt: finalPrompt.prompt,
          note: "Initial concept",
          asset,
          status: "ok",
          createdAt: now(),
        }],
      };
      done += 1;
      deps.emit?.({ type: "collateral_ready", brandId: input.brandId, collateral: final, index: index + 1, total: kinds.length });
      emitCollateralProgress();
      return final;
    } catch (error) {
      failedCount += 1;
      const reason = error instanceof Error && error.message
        ? error.message
        : "The image provider or critic did not return a usable asset.";
      const failed: CollateralAsset = {
        id: `col_${kind}_${randomUUID()}`,
        kind,
        label: planItem.label ?? META_LABELS[kind] ?? kind,
        conceptName: planItem.label ?? META_LABELS[kind] ?? kind,
        rationale: "",
        construction: "",
        prompt: "",
        negativePrompt: "",
        critique: { technique: "modular-emblem", approved: false, score: 0, issues: [reason], model: "none", source: "fallback" },
        asset: null,
        status: "error",
        note: `Could not finish ${planItem.label ?? kind}: ${reason}`,
        retryable: true,
        versions: [],
        createdAt: now(),
      };
      trace(deps, "Collateral QA", `${planItem.label ?? kind} failed`, "failed", reason);
      deps.emit?.({ type: "collateral_failed", brandId: input.brandId, assetId: failed.id, index: index + 1, total: kinds.length, message: failed.note!, kind: failed.kind, label: failed.label, conceptName: failed.conceptName });
      emitCollateralProgress();
      return failed;
    }
  });

  return outcomes.map((outcome, index) =>
    outcome.status === "fulfilled" ? outcome.value : (() => {
      const kind = kinds[index]!;
      const label = items[index]?.label ?? META_LABELS[kind] ?? kind;
      return {
        id: `col_${kind}_${randomUUID()}`,
        kind,
        label,
        conceptName: label,
        rationale: "",
        construction: "",
        prompt: "",
        negativePrompt: "",
        critique: { technique: "modular-emblem" as const, approved: false, score: 0, issues: [], model: "none", source: "fallback" as const },
        asset: null,
        status: "error" as const,
        note: "We couldn't finish this piece yet. You can retry it on its own.",
        retryable: true,
        versions: [],
        createdAt: now(),
      } satisfies CollateralAsset;
    })(),
  );
}

const META_LABELS: Record<CollateralKind, string> = {
  box: "Product Packaging Box",
  shopper: "Retail Shopper Bag / Mailer",
  "stickers-tags": "Stickers, Hang Tags & Labels",
  stationery: "Stationery & Unboxing Kit",
  "packaging-3d": "3D Retail Packaging Mockup",
  storefront: "Flagship Storefront / Billboard",
  "executive-kit": "Executive Stationery & App Icon",
  "social-launch": "Social Media Launch Kit",
};

export class HarnessOrchestrator {
  async createBrand(input: CreateBrandInput, deps: HarnessDeps): Promise<CreateBrandResult> {
    const brandId = `brand_${randomUUID()}`;
    // Rollback safety: snapshot durable state before any refinement is applied.
    await snapshot(`before brand run ${brandId}`).catch(() => undefined);
    const { strategist, agencyKit, marketResearch: research } = await identitySystem(input, deps);
    const dna = agencyKit.dna!;
    const lessons = `${await relevantLessons({ industry: input.profile.industry, intent: "create-brand" })}\n${industryLessons(input.profile.industry, input.profile.description)}`.trim();
    if (lessons) {
      trace(deps, "Self-Training", `Learned lessons injected into ${input.logoCount ?? 6} lanes`, "done", lessons.slice(0, 160));
    }
    const liveBrand: ChatBrand = {
      id: brandId,
      profile: input.profile,
      dna,
      kit: agencyKit.kit,
      dossier: strategist.dossier,
      marketResearch: research,
      logos: [],
      collateral: [],
      socialPosts: [],
      createdAt: now(),
      updatedAt: now(),
    };
    deps.emit?.({ type: "progress", percent: 35, label: "Brand Sheet ready", completedLogos: 0, totalLogos: input.logoCount ?? 6 });
    // The full Brand DNA is emitted here, including the optional agency-grade
    // strategyBible / colorSystem / typographySystem / imageryDirection /
    // adaptiveCollateralPlan fields. Older saved brands simply omit them.
    deps.emit?.({ type: "brand_dna", brand: liveBrand });
    deps.gate?.("logos", brandId);
    const logos = await buildLogoSet({
      dna,
      dossier: strategist.dossier,
      brandName: input.profile.name,
      brandId,
      industry: input.profile.industry,
      products: input.profile.products || input.profile.description,
      market: input.profile.market,
      logoCount: input.logoCount ?? 6,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      lessons,
      ...researchSlice(research),
    }, deps);
    // No lock exists during first build: use the top-scored rendered logo so
    // collateral already repeats the primary mark and exact wordmark.
    const collateralLogo = await lockedLogoReference({ lockedLogoId: undefined, logos });
    deps.gate?.("collateral", brandId);
    const collateral = await buildCollateral({
      dna,
      dossier: strategist.dossier,
      brandName: input.profile.name,
      brandId,
      industry: input.profile.industry,
      products: input.profile.products || input.profile.description,
      market: input.profile.market || "not specified",
      ...(logos.find((logo) => logo.status === "ok")?.concept.construction
        ? { logoConstruction: logos.find((logo) => logo.status === "ok")!.concept.construction }
        : {}),
      ...(collateralLogo ? { lockedLogo: collateralLogo } : {}),
      ...(input.instructions ? { instructions: input.instructions } : {}),
      lessons,
      ...researchSlice(research),
      logosDone: logos.filter((logo) => logo.status === "ok").length,
      logoCount: logos.length,
    }, deps);
    liveBrand.collateral = collateral;
    liveBrand.logos = logos;
    // L2 durable brand state: research, DNA, prompt lineage and version history.
    await recordBrandL2(liveBrand).catch(() => undefined);
    return {
      brandId,
      profile: input.profile,
      strategy: strategist.strategy,
      dossier: strategist.dossier,
      marketResearch: research,
      dna,
      kit: agencyKit.kit,
      agencyKit,
      logos,
      collateral,
      trace: [...HARNESS_STAGES],
    };
  }

  /**
   * Stage 2 only: live industry research + strategy + Brand DNA. No logo and
   * no collateral is rendered here, so a name alone can never start production.
   */
  async establishBrand(
    input: CreateBrandInput,
    deps: HarnessDeps,
  ): Promise<Omit<CreateBrandResult, "logos" | "collateral">> {
    const brandId = `brand_${randomUUID()}`;
    await snapshot(`before brand research ${brandId}`).catch(() => undefined);
    const { strategist, agencyKit, marketResearch } = await identitySystem(input, deps);
    const brand: ChatBrand = {
      id: brandId,
      profile: input.profile,
      dna: agencyKit.dna!,
      kit: agencyKit.kit,
      dossier: strategist.dossier,
      marketResearch,
      logos: [],
      collateral: [],
      socialPosts: [],
      createdAt: now(),
      updatedAt: now(),
    };
    deps.emit?.({ type: "progress", percent: 35, label: "Strategic foundation ready", completedLogos: 0, totalLogos: input.logoCount ?? 6, brandId });
    deps.emit?.({ type: "brand_dna", brand });
    await recordBrandL2(brand).catch(() => undefined);
    return {
      brandId,
      profile: input.profile,
      strategy: strategist.strategy,
      dossier: strategist.dossier,
      marketResearch,
      dna: agencyKit.dna!,
      kit: agencyKit.kit,
      agencyKit,
      trace: [...HARNESS_STAGES],
    };
  }

  /** Stage 3 only: six distinct critic-approved logo concepts, no collateral. */
  async generateLogoSet(
    brand: ChatBrand,
    deps: HarnessDeps,
    count = 6,
    instructions?: string,
  ): Promise<ChatLogo[]> {
    deps.gate?.("logos", brand.id);
    const lessons = `${await relevantLessons({ industry: brand.profile.industry, intent: "create-brand" })}\n${industryLessons(brand.profile.industry, brand.profile.description)}`.trim();
    return buildLogoSet({
      dna: brand.dna,
      dossier: brand.dossier,
      brandName: brand.profile.name,
      brandId: brand.id,
      industry: brand.profile.industry,
      products: brand.profile.products || brand.profile.description,
      market: brand.profile.market,
      logoCount: count,
      ...(instructions ? { instructions } : {}),
      ...(lessons ? { lessons } : {}),
      ...researchSlice(brand.marketResearch),
    }, deps);
  }

  /** Stage 6: collateral only. The gate is mandatory in production. */
  async produceBrandAssets(
    brand: ChatBrand,
    deps: HarnessDeps,
    instructions?: string,
  ): Promise<CollateralAsset[]> {
    deps.gate?.("collateral", brand.id);
    const lockedLogo = brand.lockedLogoId ? await lockedLogoReference(brand) : undefined;
    const lessons = `${await relevantLessons({ industry: brand.profile.industry, intent: "produce-brand" })}\n${industryLessons(brand.profile.industry, brand.profile.description)}`.trim();
    const logosDone = brand.logos.filter((logo) => logo.status === "ok").length;
    return buildCollateral({
      dna: brand.dna,
      dossier: brand.dossier,
      brandName: brand.profile.name,
      brandId: brand.id,
      industry: brand.profile.industry,
      products: brand.profile.products || brand.profile.description,
      market: brand.profile.market || "not specified",
      ...(brand.logos.find((logo) => logo.status === "ok")?.concept.construction
        ? { logoConstruction: brand.logos.find((logo) => logo.status === "ok")!.concept.construction }
        : {}),
      ...(lockedLogo ? { lockedLogo } : {}),
      ...(instructions ? { instructions } : {}),
      ...(lessons ? { lessons } : {}),
      ...researchSlice(brand.marketResearch),
      logosDone,
      logoCount: brand.logos.length || 6,
    }, deps);
  }

  async regenerateLogoSet(brand: ChatBrand, deps: HarnessDeps, instructions?: string): Promise<ChatLogo[]> {
    const lessons = `${await relevantLessons({ industry: brand.profile.industry, intent: "regenerate-logo-set" })}\n${industryLessons(brand.profile.industry, brand.profile.description)}`.trim();
    const locked = brand.lockedLogoId
      ? brand.logos.find((logo) => logo.id === brand.lockedLogoId || logo.asset?.id === brand.lockedLogoId)
      : undefined;
    // A locked master is immutable. Re-emit it for its technique instead of
    // streaming a replacement card that would be contradicted by the result.
    const effectiveDeps: HarnessDeps = locked ? {
      ...deps,
      emit: (event) => {
        if (event.type === "logo_ready" && (event.logo as ChatLogo | undefined)?.technique === locked.technique) {
          deps.emit?.({ ...event, logo: locked });
          return;
        }
        deps.emit?.(event);
      },
    } : deps;
    const logos = await buildLogoSet({
      dna: brand.dna,
      dossier: brand.dossier,
      brandName: brand.profile.name,
      brandId: brand.id,
      industry: brand.profile.industry,
      logoCount: Math.max(1, Math.min(10, brand.logos.length || 6)),
      ...(instructions ? { instructions } : {}),
      lessons,
      ...researchSlice(brand.marketResearch),
    }, effectiveDeps);
    return preserveLockedLogo(logos, locked);
  }

  async regenerateLogo(brand: ChatBrand, logo: ChatLogo, deps: HarnessDeps, instructions?: string): Promise<ChatLogo> {
    const lessons = await relevantLessons({ technique: logo.technique, industry: brand.profile.industry, intent: "regenerate-logo" });
    const lane = await runLogoLane(
      {
        ...laneInputFor(brand.dna, brand.dossier, brand.profile.name, brand.profile.industry, instructions, lessons, undefined, undefined, brand.marketResearch),
        technique: logo.technique,
      },
      deps,
    );
    const rendered = await renderApproved([lane], deps);
    const [persisted] = await persistLogos(rendered, deps);
    if (!persisted || persisted.status !== "ok") {
      throw new BrandingError("error", "The regenerated concept could not be saved.", 502);
    }
    // Keep the card's identity so the workspace updates in place — a failed
    // (asset: null) logo retries exactly like a successful one.
    return {
      ...persisted,
      id: logo.id,
      technique: logo.technique,
      label: logo.label,
      conceptName: logo.conceptName,
      rationale: persisted.rationale || logo.rationale,
      status: "ok",
      note: undefined,
      retryable: false,
      versions: [...(Array.isArray(logo.versions) ? logo.versions : []), ...persisted.versions],
    };
  }

  /** Fresh mini-harness: craft → prompt → adversarial critic with 2 rebuild passes. */
  async customizeLogo(
    brand: ChatBrand,
    logo: ChatLogo,
    note: string,
    deps: HarnessDeps,
    instructions?: string,
  ): Promise<ChatLogo> {
    const lessons = await relevantLessons({ technique: logo.technique, industry: brand.profile.industry, intent: "customize-logo" });
    const lane = await runLogoLane(
      {
        ...laneInputFor(brand.dna, brand.dossier, brand.profile.name, brand.profile.industry, instructions, lessons, undefined, undefined, brand.marketResearch),
        technique: logo.technique,
        revisionNote: note,
      },
      deps,
    );
    const rendered = await renderApproved([lane], deps);
    const [persisted] = await persistLogos(rendered, deps);
    if (!persisted) throw new BrandingError("error", "The customised concept could not be saved.", 502);

    await recordWin({
      technique: logo.technique,
      industry: brand.profile.industry,
      signal: "customize",
      structure: `${lane.concept.conceptName}. ${lane.concept.construction}`,
      promptPattern: lane.prompt.prompt,
    }).catch(() => undefined);

    return {
      ...logo,
      technique: lane.technique,
      label: lane.concept.label,
      conceptName: lane.concept.conceptName,
      rationale: lane.concept.rationale,
      concept: lane.concept,
      prompt: lane.prompt.prompt,
      negativePrompt: lane.prompt.negativePrompt,
      critique: lane.critique,
      asset: persisted.asset,
      status: "ok",
      note: undefined,
      versions: [
        ...logo.versions,
        {
          id: `ver_${randomUUID()}`,
          prompt: lane.prompt.prompt,
          note,
          asset: persisted.asset,
          status: "ok",
          createdAt: now(),
        },
      ],
    };
  }

  /** Single-piece collateral flow shared by customisation and independent retry. */
  private async renderCollateralPiece(
    brand: ChatBrand,
    item: CollateralAsset,
    deps: HarnessDeps,
    instructions: string | undefined,
    feedback: string[],
    revisionNote: string | undefined,
    versionNote: string,
  ): Promise<CollateralAsset> {
    const lessons = await relevantLessons({ technique: item.kind, industry: brand.profile.industry, intent: "customize-asset" });
    const lockedLogo = await lockedLogoReference(brand);
    const planItem = planItemFor(brand, item.kind);
    const directed = await collateralArtDirector({
      kind: item.kind,
      dna: brand.dna,
      dossier: brand.dossier,
      brandName: brand.profile.name,
      industry: brand.profile.industry,
      products: brand.profile.products || brand.profile.description,
      market: brand.profile.market || "not specified",
      ...(planItem ? { planItem } : {}),
      hasLockedLogoReference: Boolean(lockedLogo),
      instructions,
      feedback,
      lessons,
      ...researchSlice(brand.marketResearch),
    }, deps.client ? { client: deps.client } : {});
    let current: LogoPrompt = {
      technique: "modular-emblem",
      prompt: directed.prompt,
      negativePrompt: COLLATERAL_NEGATIVES,
      composition: "Studio flat-lay",
      typography: "Brand type system",
      model: directed.model,
    };
    const verdicts = await approveLogoLane(
      {
        initial: current,
        dna: brand.dna,
        specs: [],
        brandName: brand.profile.name,
        siblings: [],
        lessons,
        requireDistinctness: false,
        ...(revisionNote ? { revisionNote } : {}),
        rubric: "collateral",
        rebuild: async (rebuildFeedback) => {
          const rebuilt = await collateralArtDirector({
            kind: item.kind,
            dna: brand.dna,
            dossier: brand.dossier,
            brandName: brand.profile.name,
            industry: brand.profile.industry,
            products: brand.profile.products || brand.profile.description,
            market: brand.profile.market || "not specified",
            ...(planItem ? { planItem } : {}),
            hasLockedLogoReference: Boolean(lockedLogo),
            instructions,
            feedback: rebuildFeedback,
            lessons,
            ...researchSlice(brand.marketResearch),
          }, deps.client ? { client: deps.client } : {});
          current = { ...current, prompt: rebuilt.prompt, model: rebuilt.model };
          return current;
        },
      },
      deps.client ? { client: deps.client } : {},
    );
    const image = await renderImage(deps, {
      prompt: promptWithNegatives(verdicts.prompts[0]!),
      aspectRatio: planItem?.aspectRatio ?? "4:5",
      ...(lockedLogo ? { referenceImage: lockedLogo } : {}),
    });
    const asset = await deps.save(image.bytes, image.mime, "packaging", {
      prompt: verdicts.prompts[0]!.prompt,
      label: `${item.label} · v${(Array.isArray(item.versions) ? item.versions : []).length + 1}`,
      promptSource: "gemini",
      agentTrace: [...HARNESS_STAGES],
    });
    await recordWin({
      technique: item.kind,
      industry: brand.profile.industry,
      signal: "customize",
      structure: directed.concept.construction,
      promptPattern: verdicts.prompts[0]!.prompt,
    }).catch(() => undefined);
    return {
      ...item,
      prompt: verdicts.prompts[0]!.prompt,
      critique: verdicts.verdicts[0]!,
      asset,
      status: "ok",
      note: undefined,
      retryable: false,
      versions: [...(Array.isArray(item.versions) ? item.versions : []), {
        id: `ver_${randomUUID()}`,
        prompt: verdicts.prompts[0]!.prompt,
        note: versionNote,
        asset,
        status: "ok" as const,
        createdAt: now(),
      }],
    };
  }

  /** Fresh geometry → prompt → critic for any selected collateral piece. */
  async customizeCollateral(
    brand: ChatBrand,
    item: CollateralAsset,
    note: string,
    deps: HarnessDeps,
    instructions?: string,
  ): Promise<CollateralAsset> {
    return this.renderCollateralPiece(brand, item, deps, instructions, [note], note, note);
  }

  /**
   * Independent in-place retry for a failed packaging card. Preserves item.id
   * and never touches a single chat message.
   */
  async regenerateCollateral(
    brand: ChatBrand,
    item: CollateralAsset,
    deps: HarnessDeps,
    instructions?: string,
  ): Promise<CollateralAsset> {
    const next = await this.renderCollateralPiece(brand, item, deps, instructions, [], undefined, "Retry");
    return { ...next, id: item.id, status: "ok", note: undefined, retryable: false };
  }

  /**
   * Cohesive collateral synchronisation after a logo lock. Re-renders every
   * piece with the newly locked logo as a multimodal reference; a failed lane
   * keeps its previous asset instead of being replaced by a placeholder.
   */
  async rebuildCollateralWithLockedLogo(
    brand: ChatBrand,
    deps: HarnessDeps,
    instructions?: string,
  ): Promise<CollateralAsset[]> {
    const outcomes = await mapBoundedSettled(brand.collateral, 3, (item) =>
      this.renderCollateralPiece(brand, item, deps, instructions, [], "Locked logo applied", "Locked logo synchronisation"),
    );
    return outcomes.map((outcome, index) =>
      outcome.status === "fulfilled"
        ? { ...outcome.value, id: brand.collateral[index]!.id }
        : brand.collateral[index]!,
    );
  }

  /** Social campaign: director → social critic (2 passes) → ratio-correct batch render. */
  async socialCampaign(
    input: {
      brand: ChatBrand;
      ratios: AspectRatio[];
      audience?: string;
      facilities?: string;
      instructions?: string;
      variations?: number;
    },
    deps: HarnessDeps,
  ): Promise<SocialCampaignPost[]> {
    const lessons = await relevantLessons({ industry: input.brand.profile.industry, intent: "social" });
    const lockedLogo = await lockedLogoReference(input.brand);
    let plans: CampaignPlan[] = [];
    let approved = false;

    for (let iteration = 0; iteration < 2; iteration += 1) {
      plans = await stage(deps, "Social Campaign", `Writing the campaign system (pass ${iteration + 1})`, () =>
        socialCampaignDirector(
          {
            dna: input.brand.dna,
            brandName: input.brand.profile.name,
            ...(input.audience ? { audience: input.audience } : {}),
            ...(input.facilities ? { facilities: input.facilities } : {}),
            ratios: input.ratios,
            ...(input.variations ? { variations: input.variations } : {}),
            ...(input.instructions ? { instructions: input.instructions } : {}),
            ...(lessons ? { lessons } : {}),
            hasLockedLogoReference: Boolean(lockedLogo),
          },
          deps.client ? { client: deps.client } : {},
        ),
      ).then((result) => result.plans);

      const verdicts = await stage(deps, "Creative Director QA", `Auditing ${plans.length} social prompts`, () =>
        socialCampaignCritic(
          {
            posts: plans.map((plan, index) => ({ id: `post_${index}_${plan.ratio}`, prompt: plan.prompt })),
            dna: input.brand.dna,
            ratios: input.ratios,
            lessons,
          },
          deps.client ? { client: deps.client } : {},
        ),
      ).then((result) => result.verdicts);

      if (verdicts.length === plans.length && verdicts.every((verdict) => verdict.approved)) {
        approved = true;
        break;
      }
      const feedback = verdicts.flatMap((verdict) => verdict.issues);
      await recordRejection({
        technique: "social",
        industry: input.brand.profile.industry,
        issues: feedback,
        fix: "Social Campaign Director must rebuild the ratio composition from the locked Brand DNA.",
        score: 0,
      }).catch(() => undefined);
      if (iteration === 1) {
        throw new BrandingError(
          "error",
          `Social Campaign Director rejected after 2 refinement passes: ${feedback.slice(0, 3).join("; ")}`,
          502,
        );
      }
      deps.emit?.({ type: "stage", stage: "qa", message: `Social critic rejected pass ${iteration + 1}; rebuilding from scratch.` });
    }
    if (!approved) throw new BrandingError("error", "Social campaign was not approved. Nothing was rendered.", 502);

    const inputs: BrandImageInput[] = plans.map((plan) => ({
      prompt: plan.prompt,
      aspectRatio: plan.ratio,
      ...(lockedLogo ? { referenceImage: lockedLogo } : deps.referenceImage ? { referenceImage: deps.referenceImage } : {}),
    }));
    let outputs: (ImageOutput | null)[];
    let failures: { index: number; error: string }[] = [];
    if (deps.render) {
      const settled = await mapBoundedSettled(inputs, 3, (item) => deps.render!(item));
      outputs = settled.map((item) => (item.status === "fulfilled" ? item.value : null));
      failures = settled.flatMap((item, index) =>
        item.status === "rejected"
          ? [{ index, error: item.reason instanceof Error ? item.reason.message : "Render failed." }]
          : [],
      );
    } else {
      const batch = await generateBrandImageBatch(inputs, {
        ...(deps.signal ? { signal: deps.signal } : {}),
        ...(deps.generate ? { generate: deps.generate } : {}),
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        concurrency: 3,
        timeoutMs: IMAGE_TIMEOUT_MS,
      });
      outputs = batch.outputs;
      failures = batch.failures;
    }

    return Promise.all(plans.map(async (plan, index) => {
      const image = outputs[index];
      if (!image?.bytes?.length) {
        return failedCampaignPost(
          plan,
          failures.find((item) => item.index === index)?.error ??
            "No rendered image was returned. No placeholder was created.",
        );
      }
      if (image.account) {
        trace(deps, "Cloudflare", `Cloudflare Pool [${image.account.label} · #${image.account.index + 1}]`, "done");
      }
      const asset = await deps.save(image.bytes, image.mime, "post", {
        prompt: plan.prompt,
        label: `${plan.headline} · ${plan.ratio}`,
        promptSource: "gemini",
        agentTrace: [...HARNESS_STAGES],
      });
      return {
        id: `post_${randomUUID()}`,
        ratio: plan.ratio,
        layout: plan.layout,
        headline: plan.headline,
        subhead: plan.subhead,
        cta: plan.cta,
        caption: plan.caption,
        hashtags: plan.hashtags,
        prompt: plan.prompt,
        asset,
        status: "ok" as const,
        createdAt: now(),
      } satisfies SocialCampaignPost;
    }));
  }
}

export const harnessOrchestrator = new HarnessOrchestrator();

/* ── Intent + brief extraction for the chat layer ──────────────────────── */

export type ExtractedBrand = {
  name: string;
  industry: string;
  audience: string;
  vibe: BrandProfile["vibe"];
  colors: string;
  description: string;
};

const VIBES = ["Minimalist", "Luxury", "Bold Tech", "Playful", "Corporate"] as const;

function vibeOf(value: unknown): BrandProfile["vibe"] {
  const text = str(value, 40).toLowerCase();
  return (VIBES.find((vibe) => vibe.toLowerCase() === text) ?? "Minimalist") as BrandProfile["vibe"];
}

export interface BrandBriefDeps { client?: GeminiClient }

const BRIEF_SCHEMA = objSchema("Brand brief extraction", {
  brands: arrSchema("One to ten brands", objSchema("Brand", {
    name: strSchema("Exact name from the message"),
    industry: strSchema("Industry"),
    audience: strSchema("Audience"),
    vibe: strSchema("Minimalist|Luxury|Bold Tech|Playful|Corporate"),
    colors: strSchema("Hex colours or empty"),
    description: strSchema("At least 10 characters"),
  })),
  note: strSchema("One short line"),
});

export async function extractBrandBriefs(
  input: {
    message: string;
    instructions?: string;
    defaults?: Partial<BrandProfile>;
    /** Recent chat turns, so a bare "i like 6th" still knows the original brief. */
    history?: { role: string; content: string }[];
    /** Brief facts carried from earlier turns; never downgrade these to "Unknown". */
    pendingBrief?: Partial<BrandProfile> | null;
    products?: string;
    market?: string;
  },
  deps: BrandBriefDeps = {},
): Promise<{ brands: ExtractedBrand[]; note: string }> {
  const client = deps.client ?? new GeminiClientImpl();
  const carried = input.pendingBrief ?? {};
  try {
    const result = await client.json<unknown>({
      name: "brand-brief",
      system: "You extract brand briefs for a branding harness. Return only JSON. Never invent a name that is not in the message. Max 10 brands.",
      schema: BRIEF_SCHEMA,
      prompt: [
        `USER MESSAGE: ${input.message.slice(0, 2500)}`,
        input.instructions ? `CHAT TRAINING RULES: ${input.instructions}` : "",
        `DEFAULT PROFILE: ${JSON.stringify(input.defaults ?? {})}`,
        input.history?.length ? `RECENT CONVERSATION:\n${input.history.map((turn) => `${turn.role}: ${turn.content}`).join("\n").slice(0, 3000)}` : "",
        Object.keys(carried).length ? `CARRIED BRIEF (preserve these exact values; never replace them with "Unknown"): ${JSON.stringify(carried)}` : "",
        input.products ? `PRODUCTS: ${input.products}` : "",
        input.market ? `MARKET: ${input.market}` : "",
        "Return ONLY JSON with a brands array and a note.",
        "Name must be exactly what the user supplied. Description must preserve facilities, services and value props.",
        "When the message is only a name selection or a replacement name, keep the industry, audience, vibe and description from the carried brief.",
      ].filter(Boolean).join("\n"),
      temperature: 0.2,
      parse: (raw) => {
        const row = asRecord(raw);
        const list = Array.isArray(row?.brands) ? row.brands : [];
        return list.length > 0 ? { brands: list, note: str(row?.note, 200) } : null;
      },
    });
    const row = asRecord(result.value)!;
    const brands: ExtractedBrand[] = [];
    for (const item of (row.brands as unknown[]).slice(0, 10)) {
      const entry = asRecord(item);
      if (!entry) continue;
      const name = str(entry.name, 80);
      if (name.length < 2) continue;
      const known = (value: string): boolean => value.length > 0 && !/^(unknown|n\/a|none|null)$/i.test(value.toLowerCase());
      brands.push({
        name,
        industry: known(str(entry.industry, 120)) ? str(entry.industry, 120) : (carried.industry || input.defaults?.industry || ""),
        audience: known(str(entry.audience, 200)) ? str(entry.audience, 200) : (carried.audience || input.defaults?.audience || ""),
        vibe: vibeOf(entry.vibe ?? carried.vibe ?? input.defaults?.vibe),
        colors: str(entry.colors, 200) || input.defaults?.colors || "",
        description: known(str(entry.description, 2000)) ? str(entry.description, 2000) : (carried.description || input.message.slice(0, 1200)),
      });
    }
    if (brands.length === 0) throw new BrandingError("error", "No usable brand name was found in that message.", 400);
    return { brands, note: str(row.note, 200) };
  } catch (error) {
    if (error instanceof BrandingError) throw error;
    throw new BrandingError("error", "The harness could not extract a brand brief. No brand was fabricated.", 502);
  }
}

export function newChatBrandId(): string { return `brand_${randomUUID()}`; }
export function newChatMessageId(): string { return `msg_${randomUUID()}`; }
