/**
 * Shared contracts for the Principal AI Brain.
 *
 * These types are deliberately evidence-first: every claim carries a
 * classification, provenance and confidence, and every model call carries an
 * honest provider/model assignment. Nothing here assumes a frontier model or a
 * live research engine; availability is discovered at runtime.
 */

export type ClaimKind =
  | "VERIFIED_FACT"
  | "USER_PROVIDED_FACT"
  | "RESEARCHED_OBSERVATION"
  | "REASONABLE_INFERENCE"
  | "PROPOSED_STRATEGY"
  | "UNVERIFIED_CLAIM";

export type Evidence = {
  id: string;
  claim: string;
  kind: ClaimKind;
  sourceTitle: string;
  url: string;
  publisher: string;
  publishedAt?: string;
  retrievedAt: string;
  supportingEvidence: string;
  confidence: number;
  primary: boolean;
  contradictoryEvidence: string[];
  query: string;
  queryId?: string;
  searchProvider?: string;
};

export type ResearchGap = {
  dimension: string;
  whyItMatters: string;
  attemptedQueries: string[];
  resolved: boolean;
};

export type SourcePriority = {
  domain: string;
  priority: number;
  label: string;
};

export type ResearchBudget = {
  maxIterations: number;
  maxQueries: number;
  maxReads: number;
  maxEvidence: number;
  perCallTimeoutMs: number;
  totalTimeoutMs: number;
  concurrency: number;
};

export const DEFAULT_RESEARCH_BUDGET: ResearchBudget = {
  maxIterations: 3,
  maxQueries: 14,
  maxReads: 10,
  maxEvidence: 40,
  perCallTimeoutMs: 35_000,
  totalTimeoutMs: 180_000,
  concurrency: 3,
};

export type ResearchDossierV2 = {
  jobId?: string;
  brief: string;
  industry: string;
  market: string;
  iterations: number;
  queries: string[];
  reads: string[];
  evidence: Evidence[];
  gaps: ResearchGap[];
  contradictions: string[];
  sources: { title: string; url: string; publisher: string; retrievedAt: string; primary: boolean }[];
  budgetUsed: { queries: number; reads: number; iterations: number; elapsedMs: number };
  stoppedBecause: "no-gaps" | "budget-exhausted" | "cancelled" | "no-sources" | "insufficient-coverage" | "error";
  note: string;
};

export type ToolCall = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
};

export type ToolResult = {
  id: string;
  tool: string;
  ok: boolean;
  summary: string;
  data?: unknown;
  durationMs: number;
  error?: string;
};

export type TraceEntry = {
  at: string;
  phase: string;
  agent: string;
  action: string;
  detail: string;
  provider?: string;
  model?: string;
  durationMs?: number;
  researchCalls?: number;
  validation?: string;
  failure?: string;
};

export type BusinessModelOption = {
  name: string;
  evidence: string;
  marketEvidence: number;
  competitivePressure: number;
  startupComplexity: number;
  operationalRequirements: number;
  distributionRequirements: number;
  differentiation: number;
  customerDemand: number;
  regulatoryRequirements: number;
  recommendation: string;
};

export type PrincipalDecision = {
  knownFacts: string[];
  missingFacts: string[];
  assumptions: string[];
  plan: string[];
  toolCalls: ToolCall[];
  researchSufficient: boolean;
  ready: boolean;
  reasoningSummary: string;
};

export type PrincipalSynthesis = {
  industryOverview: string;
  marketSegments: string[];
  businessModels: BusinessModelOption[];
  customerSegments: string[];
  competitiveLandscape: string;
  regionalOpportunities: string[];
  distributionAndColdChain: string;
  packagingAndSafety: string;
  risks: string[];
  positioningOptions: string[];
  recommendation: string;
  rationale: string;
  languageConsiderations: string[];
  criticalQuestion?: { question: string; why: string };
  sources: string[];
};

export type PrincipalResult = {
  decision: PrincipalDecision;
  synthesis: PrincipalSynthesis;
  research: ResearchDossierV2;
  trace: TraceEntry[];
  models: { provider: string; model: string; role: string; degraded: boolean; note: string }[];
  steps: number;
  critiques: { verdict: string; issues: string[]; independent: boolean; note: string }[];
};

export function claimKind(value: unknown): ClaimKind {
  const allowed: ClaimKind[] = [
    "VERIFIED_FACT", "USER_PROVIDED_FACT", "RESEARCHED_OBSERVATION",
    "REASONABLE_INFERENCE", "PROPOSED_STRATEGY", "UNVERIFIED_CLAIM",
  ];
  return typeof value === "string" && allowed.includes(value as ClaimKind)
    ? value as ClaimKind
    : "UNVERIFIED_CLAIM";
}
