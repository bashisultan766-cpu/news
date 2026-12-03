/**
 * Client-safe, persistent brand approval workflow.
 *
 * This is the single source of truth for where a brand is in the agency
 * pipeline. Every transition is explicit, validated and recorded in an audit
 * history. The server refuses production work that is not authorised by the
 * stage recorded here — the UI is only a view of this state.
 */

import type { ChatBrand } from "./studioTypes";

export const BRAND_STAGES = [
  "BRAND_INTAKE",
  "NAME_CANDIDATES",
  "NAME_PENDING_APPROVAL",
  "NAME_APPROVED",
  "INDUSTRY_RESEARCH",
  "STRATEGY_READY",
  "LOGO_PERMISSION_PENDING",
  "LOGO_GENERATION",
  "LOGO_REVIEW",
  "LOGO_APPROVAL_PENDING",
  "LOGO_LOCKED",
  "FULL_BRANDING_PERMISSION_PENDING",
  "FULL_BRANDING_APPROVED",
  "BRAND_PRODUCTION",
  "ASSET_QUALITY_REVIEW",
  "BRAND_BOOK_PRODUCTION",
  "FINAL_QA",
  "COMPLETED",
  "FAILED",
] as const;

export type BrandStage = (typeof BRAND_STAGES)[number];

/** Six-state operational vocabulary shown in the dashboard and trace. */
export const WORKFLOW_STATUSES = ["SUCCESS", "WARNING", "REVISION", "FAILED", "RETRYING", "PENDING", "APPROVED"] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export type WorkflowTaskStatus = "pending" | "active" | "success" | "warning" | "revision" | "failed" | "retrying" | "approved";

export type WorkflowTask = {
  id: string;
  brandId: string;
  /** Stable task kind, e.g. "logo:modular-emblem" or "collateral:shopper". */
  kind: string;
  label: string;
  status: WorkflowTaskStatus;
  retries: number;
  maxRetries: number;
  parentId?: string;
  dependencies?: string[];
  agent?: string;
  provider?: string;
  prompt?: string;
  assetId?: string;
  failureReason?: string;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowEntry = {
  id: string;
  at: string;
  from: BrandStage | null;
  to: BrandStage;
  status: WorkflowStatus;
  message: string;
  actor: "user" | "system" | "agent";
};

export type NameApproval = { value: string; approvedAt: string };
export type LogoGenerationApproval = { approvedAt: string; count: number };
export type MasterLogoApproval = {
  logoId: string;
  assetId: string;
  checksum?: string;
  version?: string;
  source?: string;
  approvedAt: string;
};
export type FullBrandingApproval = { approvedAt: string; scope: string };

export type BrandWorkflow = {
  stage: BrandStage;
  /** Immutable once set inside an approval stage. */
  approvedName?: NameApproval;
  logoGeneration?: LogoGenerationApproval;
  masterLogo?: MasterLogoApproval;
  /** Logo the user selected, awaiting the explicit master-lock question. */
  pendingMasterLogoId?: string;
  fullBranding?: FullBrandingApproval;
  tasks: WorkflowTask[];
  history: WorkflowEntry[];
  failure?: { stage: BrandStage; reason: string; retries: number; at: string };
  updatedAt: string;
};

/** Legal forward transitions. A failure is always recoverable by a retry. */
const ALLOWED: Record<BrandStage, readonly BrandStage[]> = {
  BRAND_INTAKE: ["NAME_CANDIDATES", "NAME_PENDING_APPROVAL", "NAME_APPROVED", "FAILED"],
  NAME_CANDIDATES: ["NAME_PENDING_APPROVAL", "FAILED"],
  NAME_PENDING_APPROVAL: ["NAME_APPROVED", "FAILED"],
  NAME_APPROVED: ["INDUSTRY_RESEARCH", "FAILED"],
  INDUSTRY_RESEARCH: ["STRATEGY_READY", "FAILED"],
  STRATEGY_READY: ["LOGO_PERMISSION_PENDING", "FAILED"],
  LOGO_PERMISSION_PENDING: ["LOGO_GENERATION", "FAILED"],
  LOGO_GENERATION: ["LOGO_REVIEW", "ASSET_QUALITY_REVIEW", "FAILED"],
  LOGO_REVIEW: ["LOGO_APPROVAL_PENDING", "LOGO_GENERATION", "FAILED"],
  LOGO_APPROVAL_PENDING: ["LOGO_LOCKED", "LOGO_REVIEW", "FAILED"],
  LOGO_LOCKED: ["FULL_BRANDING_PERMISSION_PENDING", "FAILED"],
  FULL_BRANDING_PERMISSION_PENDING: ["FULL_BRANDING_APPROVED", "FAILED"],
  FULL_BRANDING_APPROVED: ["BRAND_PRODUCTION", "FAILED"],
  BRAND_PRODUCTION: ["ASSET_QUALITY_REVIEW", "FAILED"],
  ASSET_QUALITY_REVIEW: ["BRAND_BOOK_PRODUCTION", "BRAND_PRODUCTION", "FAILED"],
  BRAND_BOOK_PRODUCTION: ["FINAL_QA", "FAILED"],
  FINAL_QA: ["COMPLETED", "BRAND_PRODUCTION", "FAILED"],
  COMPLETED: [],
  FAILED: [
    "BRAND_INTAKE", "NAME_PENDING_APPROVAL", "NAME_APPROVED", "INDUSTRY_RESEARCH",
    "STRATEGY_READY", "LOGO_PERMISSION_PENDING", "LOGO_GENERATION", "LOGO_REVIEW",
    "LOGO_APPROVAL_PENDING", "LOGO_LOCKED", "FULL_BRANDING_PERMISSION_PENDING",
    "BRAND_PRODUCTION", "ASSET_QUALITY_REVIEW", "BRAND_BOOK_PRODUCTION", "FINAL_QA",
  ],
};

export function canTransition(from: BrandStage, to: BrandStage): boolean {
  return from === to || ALLOWED[from].includes(to);
}

let entrySequence = 0;

function entryId(): string {
  entrySequence += 1;
  return `wf_${Date.now().toString(36)}_${entrySequence.toString(36)}`;
}

export function createWorkflow(name: string, at = new Date().toISOString()): BrandWorkflow {
  return {
    stage: "BRAND_INTAKE",
    tasks: [],
    history: [{
      id: entryId(), at, from: null, to: "BRAND_INTAKE", status: "PENDING",
      message: `Brand intake started for ${name}.`, actor: "system",
    }],
    updatedAt: at,
  };
}

/**
 * Move to `to` only when legal. `force` is reserved for recovery from FAILED
 * and never skips an approval gate.
 */
export function moveWorkflow(
  workflow: BrandWorkflow,
  to: BrandStage,
  message: string,
  status: WorkflowStatus = "SUCCESS",
  actor: WorkflowEntry["actor"] = "system",
  at = new Date().toISOString(),
): BrandWorkflow {
  if (!canTransition(workflow.stage, to)) {
    throw new Error(`Illegal workflow transition: ${workflow.stage} → ${to}.`);
  }
  return {
    ...workflow,
    stage: to,
    failure: to === "FAILED" ? workflow.failure : undefined,
    history: [...workflow.history, {
      id: entryId(), at, from: workflow.stage, to, status, message, actor,
    }].slice(-120),
    updatedAt: at,
  };
}

export function failWorkflow(
  workflow: BrandWorkflow,
  reason: string,
  retries = 0,
  at = new Date().toISOString(),
): BrandWorkflow {
  const failed = moveWorkflow(workflow, "FAILED", reason, "FAILED", "agent", at);
  return { ...failed, failure: { stage: workflow.stage, reason, retries, at } };
}

export function recoverWorkflow(
  workflow: BrandWorkflow,
  message: string,
  at = new Date().toISOString(),
): BrandWorkflow {
  if (workflow.stage !== "FAILED") return workflow;
  const target = workflow.failure?.stage ?? "BRAND_INTAKE";
  return moveWorkflow(workflow, target, `Retrying after failure: ${message}`, "RETRYING", "system", at);
}

export function upsertTask(
  workflow: BrandWorkflow,
  task: Omit<WorkflowTask, "createdAt" | "updatedAt"> & { createdAt?: string; updatedAt?: string },
  at = new Date().toISOString(),
): BrandWorkflow {
  const existing = workflow.tasks.find((item) => item.id === task.id);
  const next: WorkflowTask = {
    ...task,
    createdAt: existing?.createdAt ?? task.createdAt ?? at,
    updatedAt: at,
  };
  return {
    ...workflow,
    tasks: [...workflow.tasks.filter((item) => item.id !== task.id), next].slice(-200),
    updatedAt: at,
  };
}

export type WorkflowCounts = {
  completed: number;
  pending: number;
  active: number;
  retrying: number;
  failed: number;
  approved: number;
  total: number;
  percent: number;
};

const TASK_WEIGHT: Record<WorkflowTaskStatus, number> = {
  pending: 0,
  active: 0.4,
  revision: 0.5,
  warning: 0.8,
  success: 1,
  retrying: 0.3,
  failed: 0,
  approved: 1,
};

/** Progress is derived from weighted task states, never guessed from time. */
export function workflowCounts(workflow: BrandWorkflow | undefined): WorkflowCounts {
  const tasks = workflow?.tasks ?? [];
  const count = (status: WorkflowTaskStatus): number => tasks.filter((task) => task.status === status).length;
  const completed = count("success") + count("warning");
  const approved = count("approved");
  const total = tasks.length;
  const earned = tasks.reduce((sum, task) => sum + TASK_WEIGHT[task.status], 0);
  return {
    completed,
    approved,
    pending: count("pending"),
    active: count("active") + count("revision"),
    retrying: count("retrying"),
    failed: count("failed"),
    total,
    percent: total === 0 ? 0 : Math.round((earned / total) * 100),
  };
}

const STAGE_INDEX: Record<BrandStage, number> = BRAND_STAGES.reduce(
  (acc, stage, index) => ({ ...acc, [stage]: index }),
  {} as Record<BrandStage, number>,
);

export function stageProgress(stage: BrandStage): number {
  // COMPLETED and FAILED are terminal bookkeeping stages, not production work.
  const production = BRAND_STAGES.filter((item) => item !== "FAILED" && item !== "COMPLETED");
  const index = (production as readonly BrandStage[]).indexOf(stage);
  return index < 0 ? 0 : Math.round(((index + 1) / production.length) * 100);
}

/** Older saved brands have no workflow; derive a safe equivalent from facts. */
export function deriveWorkflow(brand: Pick<ChatBrand, "lockedLogoId" | "lockedAt" | "collateral" | "logos" | "profile">): BrandWorkflow {
  const now = new Date().toISOString();
  const name = brand.profile?.name ?? "brand";
  const workflow = createWorkflow(name, now);
  if (!brand.lockedLogoId) {
    const hasAssets = brand.logos?.some((item) => item.status === "ok" && item.asset) ||
      brand.collateral?.some((item) => item.status === "ok" && item.asset);
    if (!hasAssets) return workflow;
    // Pre-upgrade brands were built before approval stages existed. Import them
    // as complete but with a warning — never invent a master-logo approval they did not
    // receive. New work on them requires the explicit gates from now on.
    return {
      ...workflow,
      stage: "COMPLETED",
      approvedName: { value: name, approvedAt: now },
      history: [...workflow.history, {
        id: entryId(), at: now, from: "BRAND_INTAKE", to: "COMPLETED", status: "WARNING",
        message: "Legacy brand imported with assets; no recorded human master-logo or full-branding approval.",
        actor: "system",
      }],
      updatedAt: now,
    };
  }
  const logo = brand.logos?.find((item) => item.id === brand.lockedLogoId || item.asset?.id === brand.lockedLogoId);
  let next = moveWorkflow(workflow, "NAME_APPROVED", "Legacy brand: name already in use.", "APPROVED", "system", now);
  next = moveWorkflow(next, "INDUSTRY_RESEARCH", "Legacy brand: research retained.", "SUCCESS", "system", now);
  next = moveWorkflow(next, "STRATEGY_READY", "Legacy brand: strategy retained.", "SUCCESS", "system", now);
  next = moveWorkflow(next, "LOGO_PERMISSION_PENDING", "Legacy brand: logo directions existed.", "SUCCESS", "system", now);
  next = moveWorkflow(next, "LOGO_GENERATION", "Legacy brand: logo directions existed.", "SUCCESS", "system", now);
  next = moveWorkflow(next, "LOGO_REVIEW", "Legacy brand: logo directions existed.", "SUCCESS", "system", now);
  next = moveWorkflow(next, "LOGO_APPROVAL_PENDING", "Legacy brand: master logo was locked.", "APPROVED", "user", now);
  next = moveWorkflow(next, "LOGO_LOCKED", "Legacy brand: master logo was locked.", "APPROVED", "user", now);
  next = {
    ...next,
    approvedName: { value: name, approvedAt: now },
    masterLogo: {
      logoId: brand.lockedLogoId,
      assetId: logo?.asset?.id ?? brand.lockedLogoId,
      approvedAt: brand.lockedAt ?? now,
    },
  };
  if (brand.collateral?.some((item) => item.status === "ok")) {
    next = moveWorkflow(next, "FULL_BRANDING_PERMISSION_PENDING", "Legacy brand: collateral existed.", "APPROVED", "user", now);
    next = moveWorkflow(next, "FULL_BRANDING_APPROVED", "Legacy brand: collateral existed.", "APPROVED", "user", now);
    next = moveWorkflow(next, "BRAND_PRODUCTION", "Legacy brand: collateral existed.", "SUCCESS", "system", now);
    next = moveWorkflow(next, "ASSET_QUALITY_REVIEW", "Legacy brand: collateral existed.", "SUCCESS", "system", now);
    next = moveWorkflow(next, "BRAND_BOOK_PRODUCTION", "Legacy brand: collateral existed.", "SUCCESS", "system", now);
    next = moveWorkflow(next, "FINAL_QA", "Legacy brand: collateral existed.", "WARNING", "system", now);
    next = moveWorkflow(next, "COMPLETED", "Legacy brand imported as completed.", "APPROVED", "system", now);
    next = { ...next, fullBranding: { approvedAt: now, scope: "legacy-import" } };
  }
  return next;
}

/** Safe accessor used by both server gates and the dashboard. */
export function workflowOf(brand: ChatBrand | null | undefined): BrandWorkflow {
  if (brand?.workflow) return brand.workflow;
  return deriveWorkflow(brand ?? ({} as ChatBrand));
}

export function stageAtLeast(stage: BrandStage, required: BrandStage): boolean {
  return STAGE_INDEX[stage] >= STAGE_INDEX[required];
}
