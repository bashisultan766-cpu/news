/**
 * Shared, client-safe contract for the Name & Domain Checker.
 *
 * These types are deliberately independent of `src/server` so the UI can import
 * them without pulling in Node-only modules. Every status is explicit: a check
 * that could not be completed is never represented as "clear".
 */

export const CHECK_TLDS = [
  "com",
  "io",
  "ai",
  "co",
  "net",
  "org",
  "app",
  "dev",
  "pk",
  "com.pk",
  "ae",
] as const;

export type CheckTld = (typeof CHECK_TLDS)[number];

/** Overall name verdict — never fabricate "clear" when a live source failed. */
export type CheckVerdict = "taken" | "clear" | "unverified";

/** Honest commercial screening classification; never a claim of legal clearance. */
export type ScreeningStatus = "CLEAR" | "TAKEN" | "CONFLICT" | "UNVERIFIED" | "MANUAL REVIEW";

export type NameScreening = {
  status: ScreeningStatus;
  disclaimer: string;
  checkedAt: string;
  sources: { kind: string; label: string; status: string; source: string; checkedAt: string }[];
};

export type DomainCheckStatus = "available" | "registered" | "reserved" | "unverified";

export type DomainCheckMethod = "rdap" | "dns" | "none";

export type CheckedDomain = {
  domain: string;
  tld: CheckTld;
  status: DomainCheckStatus;
  method: DomainCheckMethod;
  /** True only when a live source returned a definitive answer. */
  confirmed: boolean;
  registrar?: string;
  expires?: string;
  registrarUrl: string;
  note?: string;
  checkedAt: string;
};

export type WebConflictKind = "exact" | "similar";

export type GroundedSourceCategory = "brand" | "social" | "app" | "other";

export type WebConflict = {
  title: string;
  url: string;
  snippet: string;
  source: string;
  domain: string;
  kind: WebConflictKind;
  category?: GroundedSourceCategory;
};

export type WebSource = {
  title: string;
  url: string;
  domain: string;
  source: string;
  category: GroundedSourceCategory;
};

export type WebCheckStatus = "ok" | "blocked" | "unconfigured" | "error" | "quota";

export type WebCheck = {
  status: WebCheckStatus;
  /** Provider id only — never a credential. */
  provider: string;
  query: string;
  conflicts: WebConflict[];
  /** All grounded/returned sources (when available), used for clickable evidence. */
  sources?: WebSource[];
  resultCount: number;
  note: string;
  errors: string[];
  checkedAt: string;
};

/** Live web-proof hit from the FastAPI research engine verifyBrandPresence. */
export type PresenceEvidence = {
  url: string;
  title: string;
  snippet: string;
  matchStrength: "exact" | "partial";
};

export type PresenceChannels = {
  web: "live-web" | "unverified";
  socialDirect: "unverified";
};

export type PresenceCheck = {
  ok: boolean;
  evidence: PresenceEvidence[];
  channels: PresenceChannels;
  note?: string;
  error?: string;
  checkedAt: string;
};

export type RegistryStatus = "taken" | "clear" | "manual" | "unknown" | "error";

export type RegistryCheck = {
  id: string;
  label: string;
  kind: "registry" | "social";
  status: RegistryStatus;
  automated: boolean;
  url: string;
  detail?: string;
  checkedAt: string;
};

export type CheckStage = "domains" | "web" | "registries" | "verdict";

export type StageStatus = "pending" | "running" | "done" | "failed" | "skipped";

export type ProgressStage = {
  stage: CheckStage;
  status: StageStatus;
  completed: number;
  total: number;
  message: string;
};

export type CheckCoverage = {
  domainsDefinitive: number;
  domainsTotal: number;
  webResponded: boolean;
  registriesDefinitive: number;
  registriesTotal: number;
  complete: boolean;
};

export type NameCheckReport = {
  id: string;
  name: string;
  slug: string;
  verdict: CheckVerdict;
  summary: string;
  reasons: string[];
  domains: CheckedDomain[];
  web: WebCheck;
  /** Agent-reach brand presence proof (URLs, titles, matchStrength + channel honesty). */
  presence: PresenceCheck;
  registries: RegistryCheck[];
  /** Suggested alternatives when the name has conflicts/taken signals. */
  suggestions?: string[];
  coverage: CheckCoverage;
  /** Honest screening classification with per-source provenance. */
  screening?: NameScreening;
  stages: ProgressStage[];
  checkedAt: string;
  durationMs: number;
  /** True when the report came from the short-lived in-memory cache. */
  cached: boolean;
  /** False when the JSON history file could not be written. */
  persisted: boolean;
};

export type NameCheckHistoryEntry = {
  id: string;
  name: string;
  slug: string;
  verdict: CheckVerdict;
  summary: string;
  checkedAt: string;
  takenDomains: string[];
  conflictCount: number;
};

export type NameCheckEvent =
  | { type: "stage"; stage: ProgressStage }
  | { type: "report"; report: NameCheckReport }
  | { type: "error"; message: string }
  | { type: "done"; id: string };

export type NameCheckRequest = {
  name: string;
  tlds?: string[];
  includeSocial?: boolean;
  force?: boolean;
};
