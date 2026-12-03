/**
 * Naming Director — the sole owner of brand naming.
 *
 * Pipeline: dynamic intake → industry research → strategic territories →
 * independent candidate generation → deterministic diversity/originality audit →
 * independent commercial review → weighted ranking. No static name list exists,
 * no fixed count is forced, and saved project names are excluded by a persistent
 * cross-project memory before candidates are shown.
 */

import type { BrandProfile } from "@/lib/brandingStudio/types";
import type { NameCandidate } from "@/lib/brandingStudio/studioTypes";
import { GeminiClient } from "../../geminiClient";
import { modelForRole, type ModelAssignment } from "../../modelRouter";
import { classifyFromProfile } from "@/server/industry/guidance";
import { resolveRole } from "@/server/intelligence/catalog";
import { callStructured } from "@/server/intelligence/llm";
import { buildTopicContext } from "@/server/research/queryPlanner";
import { webSearch, type WebSearchResult } from "@/server/research/agentReach";
import { arrSchema, asRecord, list, numSchema, objSchema, str, strSchema } from "./agentUtils";
import {
  filterNovelNames,
  findNameConflicts,
  knownNames,
  recordNames,
  type NamingRecord,
} from "@/server/naming/nameMemory";

export type NamingIntakeQuestion = { id: string; question: string; why: string };

export type NamingResearchSource = {
  title: string; url: string; snippet: string; retrievedAt: string;
};

export type NamingResearch = {
  available: boolean;
  queries: string[];
  sources: NamingResearchSource[];
  verifiedFindings: string[];
  assumptions: string[];
  note: string;
};

export type NamingTerritory = {
  name: string;
  rationale: string;
  evidenceBasis: "verified-research" | "client-fact" | "proposed-direction";
  claimsRequiringSubstantiation: string[];
};

export type NamingCandidate = NameCandidate & {
  subScores?: Record<string, number>;
  rejectedBy?: string;
};

export type NamingDirectorResult = {
  needsIntake: boolean;
  questions: NamingIntakeQuestion[];
  businessUnderstanding: {
    industry: string; niche: string; market: string; positioning: string;
    verifiedFacts: string[]; assumptions: string[];
  };
  research: NamingResearch;
  territories: NamingTerritory[];
  candidates: NamingCandidate[];
  rejectedCandidates: { name: string; reason: string }[];
  modelAssignments: ModelAssignment[];
  /** Actual provider/model that served each naming round (privacy-safe). */
  executions: { label: string; provider: string; model: string; degraded: boolean; durationMs: number }[];
  warnings: string[];
};

export type WebSearchFn = (query: string, opts: { limit?: number; timeoutMs?: number; region?: string }) => Promise<WebSearchResult>;

export type NamingDeps = {
  client?: GeminiClient;
  search?: WebSearchFn;
  signal?: AbortSignal;
  /** User-supplied answers to the dynamic intake questions. */
  answers?: Record<string, string>;
  /** Explicit permission to proceed on documented assumptions. */
  acceptAssumptions?: boolean;
  projectId?: string;
  chatId?: string;
  /** Live research produced by the Principal Brain — reused, never re-guessed. */
  research?: NamingResearch;
  /** Evidence-backed direction selected by the Principal Brain. */
  recommendation?: string;
  correlationId?: string;
};

/* ── Dynamic intake ─────────────────────────────────────────────────────── */

const QUESTION_RULES: { match: RegExp; industry: string; questions: NamingIntakeQuestion[] }[] = [
  {
    match: /water|bottled|spring|hydration|mineral/i,
    industry: "mineral water / bottled water",
    questions: [
      { id: "market", question: "Which country or market will this water brand serve?", why: "Naming, language checks and competitor set change by market." },
      { id: "category", question: "Is it natural mineral water, spring water, purified drinking water, alkaline water or another legally defined category?", why: "Category rules govern which source and health claims are permissible." },
      { id: "positioning", question: "Is the positioning affordable mass-market, premium, luxury, wellness-oriented or sports-focused?", why: "Positioning decides whether the name should be sensory, source-led, heritage-led or global-abstract." },
      { id: "differentiator", question: "Is there a verified source, mineral profile, geographic identity or other genuine differentiator?", why: "A real differentiator supports source-led naming; without one we must not imply geology." },
    ],
  },
  {
    match: /bridal|couture|wedding|haute|fashion house/i,
    industry: "luxury bridal couture",
    questions: [
      { id: "market", question: "Which country and clientele will the couture house serve?", why: "Bilingual and cultural fit materially changes the name." },
      { id: "founder", question: "Is the house named for a founder, a place, a craft or an invented identity?", why: "Couture houses commonly use founder/heritage naming; this decides the territory." },
      { id: "positioning", question: "Is the positioning bespoke bridal, ready-to-wear couture or eveningwear-led?", why: "It changes the semantic field and extensibility of the name." },
    ],
  },
  {
    match: /sport|athletic|fitness|gym|activewear/i,
    industry: "professional sportswear",
    questions: [
      { id: "market", question: "Which market and sport or training community is the priority?", why: "Performance language is subculture-specific." },
      { id: "category", question: "Which products come first: apparel, footwear, equipment or supplements?", why: "Extensibility depends on the launch category." },
      { id: "positioning", question: "Is the brand performance-led, lifestyle-led or sustainability-led?", why: "Performance and sustainability names use different cues." },
    ],
  },
  {
    match: /dental|clinic|healthcare|medical|doctor/i,
    industry: "dental clinic / healthcare",
    questions: [
      { id: "market", question: "Which city and regulatory region will the clinic serve?", why: "Healthcare names must respect regional advertising and claims rules." },
      { id: "services", question: "Which services lead: general dentistry, cosmetic, orthodontics or implants?", why: "Specialism changes patient expectations and name clarity." },
      { id: "positioning", question: "Is the intended feeling clinical-trust, family-friendly or premium-private?", why: "Trust-led names differ from luxury-health names." },
    ],
  },
  {
    match: /saas|software|ai platform|app\b|platform/i,
    industry: "SaaS software platform",
    questions: [
      { id: "market", question: "Which country and customer segment will the platform serve first?", why: "Enterprise and consumer software names behave differently." },
      { id: "category", question: "What is the exact product category and core job to be done?", why: "Software names should signal the job without boxing the product in." },
      { id: "positioning", question: "Is the product positioned as technical, approachable, enterprise-serious or developer-first?", why: "It determines linguistic register." },
    ],
  },
  {
    match: /coffee|roaster|cafe/i,
    industry: "specialty coffee",
    questions: [
      { id: "market", question: "Which city/market and customer type will the coffee brand serve?", why: "Coffee naming is highly local and scene-driven." },
      { id: "origin", question: "Is there a verified sourcing origin, roast style or founder story?", why: "Unverified origin claims must not be implied by the name." },
      { id: "positioning", question: "Is it specialty third-wave, everyday premium or convenience-led?", why: "It changes tone from connoisseur to accessible." },
    ],
  },
];

const DEFAULT_QUESTIONS: NamingIntakeQuestion[] = [
  { id: "market", question: "Which country or market is this business for?", why: "Market drives language, cultural fit and screening." },
  { id: "category", question: "What exact product or service will launch first?", why: "Naming should reflect the real commercial offer." },
  { id: "positioning", question: "What positioning and price level are intended?", why: "Premium and mass-market names use different cues." },
];

export function intakeQuestionsFor(text: string): NamingIntakeQuestion[] {
  const rule = QUESTION_RULES.find((item) => item.match.test(text));
  return (rule?.questions ?? DEFAULT_QUESTIONS).slice(0, 4);
}

/** Turn would-be intake questions into explicit, reviewable assumptions. */
export function assumptionsFromQuestions(questions: readonly NamingIntakeQuestion[]): string[] {
  return questions.map((question) =>
    `Assumption instead of question: ${question.question} I will research this and proceed without blocking on an answer.`,
  );
}

export function buildBusinessUnderstanding(input: {
  message: string; profile?: Partial<BrandProfile>; answers?: Record<string, string>;
}) {
  const combined = [input.message, input.profile?.industry ?? "", input.profile?.description ?? "", input.profile?.products ?? ""].join(" ");
  const detected = QUESTION_RULES.find((rule) => rule.match.test(combined));
  const topic = buildTopicContext(combined, input.profile?.industry ?? "", input.profile?.market ?? "");
  const classification = classifyFromProfile({
    name: input.profile?.name ?? "prospective brand",
    industry: detected?.industry ?? input.profile?.industry ?? combined,
    description: input.profile?.description ?? input.message,
    audience: input.profile?.audience ?? "",
    vibe: input.profile?.vibe ?? "Minimalist",
    colors: input.profile?.colors ?? "",
    ...(input.profile?.products ? { products: input.profile.products } : {}),
    ...(input.profile?.market ? { market: input.profile.market } : {}),
  });
  // A topic profile detected from the user's own words outranks a generic
  // taxonomy fallback. Never present "General business 0.20 confidence" for a
  // brief that clearly names birds, fish, water, SaaS or bridal couture.
  const topicDetected = topic.label !== "general";
  const facts = [
    ...(topicDetected ? [`Topic stated by user: ${topic.subjects.join(", ")}`] : []),
    ...(topic.market ? [`Market stated by user: ${topic.market}`] : []),
    ...(input.profile?.industry ? [`Client-stated industry: ${input.profile.industry}`] : []),
    ...(input.profile?.products ? [`Client-stated products: ${input.profile.products}`] : []),
    ...(input.profile?.market ? [`Client-stated market: ${input.profile.market}`] : []),
    ...Object.entries(input.answers ?? {}).map(([key, value]) => `Client answer (${key}): ${value}`),
  ];
  const assumptions = topicDetected
    ? [
        `Recognised topic: ${topic.label}; candidate categories ${topic.categories.join(", ") || "derived from the brief"}.`,
        ...(topic.market ? [] : ["Market not stated; research will identify relevant regions before naming."]),
      ]
    : [
        `Inferred industry: ${classification.profile.label} (${classification.profile.niche}). Confidence ${classification.confidence.toFixed(2)}.`,
        ...(classification.needsConfirmation ? [classification.clarifyingQuestion ?? "Industry inference is uncertain."] : []),
      ];
  return {
    classification,
    industry: detected?.industry ?? (topicDetected ? topic.label : classification.profile.label),
    niche: detected?.industry ?? (topicDetected ? (topic.categories[0] ?? topic.subjects[0]!) : classification.profile.niche),
    market: input.answers?.market ?? input.profile?.market ?? topic.market ?? "not stated",
    positioning: input.answers?.positioning ?? "not stated",
    verifiedFacts: facts,
    assumptions,
    questions: intakeQuestionsFor(combined).filter((question) => !input.answers?.[question.id]?.trim()),
  };
}

/* ── Research ───────────────────────────────────────────────────────────── */

export async function researchNaming(input: {
  industry: string; niche: string; market: string; message: string;
}, deps: NamingDeps): Promise<NamingResearch> {
  if (deps.research) return deps.research;
  // Tests inject a deterministic search double; without one, no live network
  // call is made under Vitest so mocks stay deterministic and fast.
  if (!deps.search && (process.env.VITEST || process.env.NODE_ENV === "test")) {
    return {
      available: false, queries: [], sources: [], verifiedFindings: [],
      assumptions: [], note: "Live research provider not injected in test mode; all direction is provisional.",
    };
  }
  const search = deps.search ?? ((query, opts) => webSearch(query, opts));
  const queries = [
    `${input.industry} ${input.niche} brand naming conventions competitors`,
    `premium ${input.industry} brands ${input.market} names`,
  ];
  const sources: NamingResearchSource[] = [];
  const notes: string[] = [];
  const settled = await Promise.allSettled(queries.map((query) =>
    search(query, { limit: 6, timeoutMs: 12_000, ...(deps.signal ? { signal: deps.signal } : {}) })));
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      notes.push(`Research query ${index + 1} failed: ${result.reason instanceof Error ? result.reason.message.slice(0, 120) : "unavailable"}.`);
      return;
    }
    const value = result.value;
    if (!value.ok) notes.push(`Research query ${index + 1} was unavailable: ${value.error ?? "unknown error"}.`);
    for (const item of value.results.slice(0, 6)) {
      if (!/^https?:\/\//i.test(item.url)) continue;
      sources.push({
        title: item.title, url: item.url, snippet: item.snippet,
        retrievedAt: new Date().toISOString(),
      });
    }
  });
  return {
    available: sources.length > 0,
    queries,
    sources,
    verifiedFindings: sources.map((source) => `${source.title} — ${source.url}`),
    assumptions: [],
    note: notes.join(" ") || (sources.length ? "Live sources collected; model memory was not used as evidence." : "No live research sources were reachable."),
  };
}

/* ── Claim grounding ────────────────────────────────────────────────────── */

const UNSUBSTANTIATED_CLAIMS: RegExp[] = [
  /\bglacial\b/i, /\bvolcanic\b/i, /\balpine\b/i, /\bvolcanic spring\b/i,
  /\bmineral[- ]rich\b/i, /\belectrolytes?\b/i, /\balkaline\b/i,
  /\bcertified\b/i, /\bmedically\b/i, /\bclinical(?:ly)? proven\b/i,
  /\bdark[- ]rock filtration\b/i, /\bpristine\b/i,
];

export function unsubstantiatedClaims(text: string, verifiedFacts: readonly string[]): string[] {
  const facts = verifiedFacts.join(" ").toLowerCase();
  return UNSUBSTANTIATED_CLAIMS.filter((pattern) => pattern.test(text) && !pattern.test(facts))
    .map((pattern) => pattern.source.replace(/\\b|\(\?:|\)|\/i/g, ""));
}

/* ── Schemas ────────────────────────────────────────────────────────────── */

const TERRITORY_SCHEMA = objSchema("Naming territories", {
  territories: arrSchema("3-6 distinct naming territories", objSchema("Territory", {
    name: strSchema("Territory name"),
    rationale: strSchema("Why this territory fits the verified business context"),
    evidenceBasis: strSchema("verified-research | client-fact | proposed-direction"),
    claimsRequiringSubstantiation: arrSchema("Claims that must not be stated as fact", strSchema("Claim")),
  })),
});

const NAME_SCHEMA = objSchema("Screened name candidates", {
  names: arrSchema("Independent candidates across the chosen territories", objSchema("Naming candidate", {
    name: strSchema("Brand name"),
    positioning: strSchema("One line of positioning grounded in verified facts"),
    archetype: strSchema("Naming construction/territory label"),
    pronunciation: strSchema("Simple pronunciation guide"),
    construction: strSchema("Linguistic construction: real word, coined, compound, place-inspired, founder-inspired, sensory or abstract"),
    territory: strSchema("Naming territory"),
    strategicRationale: strSchema("Why it fits the commercial strategy"),
    industryRelevance: strSchema("Why it is appropriate in this exact industry"),
    targetMarketFit: strSchema("Fit with the stated market and audience"),
    linguisticConcerns: arrSchema("Possible pronunciation or cultural concerns", strSchema("Concern")),
    evidenceStatus: strSchema("verified-fact | user-assumption | proposed-concept | requires-substantiation"),
  })),
  reply: strSchema("Short client-facing note that does not claim legal clearance"),
});

const CRITIC_SCHEMA = objSchema("Independent commercial naming review", {
  reviews: arrSchema("One review per candidate", objSchema("Review", {
    name: strSchema("Candidate name"),
    businessFit: numSchema("0-10 fit with the exact business"),
    distinctiveness: numSchema("0-10 distinctiveness from competitors and other candidates"),
    memorability: numSchema("0-10 memorability"),
    pronunciation: numSchema("0-10 ease of pronunciation"),
    marketFit: numSchema("0-10 target market suitability"),
    linguisticSafety: numSchema("0-10 linguistic and cultural safety"),
    originality: numSchema("0-10 construction originality"),
    extensibility: numSchema("0-10 future brand extensibility"),
    issues: arrSchema("Concrete commercial concerns", strSchema("Issue")),
  })),
});

/* ── Scoring & diversity ────────────────────────────────────────────────── */

function readWeights(): Record<string, number> {
  try {
    const parsed = JSON.parse(process.env.NAMING_WEIGHTS_JSON ?? "{}") as Record<string, unknown>;
    const output: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (Number.isFinite(Number(value))) output[key] = Number(value);
    }
    return Object.keys(output).length ? output : DEFAULT_WEIGHTS;
  } catch {
    return DEFAULT_WEIGHTS;
  }
}

export const DEFAULT_WEIGHTS: Record<string, number> = {
  businessFit: 20, distinctiveness: 20, memorability: 15, pronunciation: 10,
  marketFit: 10, linguisticSafety: 10, originality: 10, extensibility: 5,
};

export function scoreReview(review: Record<string, number>): number {
  const weights = readWeights();
  const totalWeight = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  const earned = Object.entries(weights).reduce((sum, [key, weight]) => sum + (Number(review[key] ?? 0) / 10) * weight, 0);
  return Math.round((earned / totalWeight) * 1000) / 10;
}

export function diversityAudit(candidates: NamingCandidate[], memory: readonly NamingRecord[]): {
  kept: NamingCandidate[]; rejected: { name: string; reason: string }[]; suffixClusters: string[];
} {
  const rejected: { name: string; reason: string }[] = [];
  const kept: NamingCandidate[] = [];
  const suffixCounts = new Map<string, number>();
  for (const candidate of candidates) {
    const normalized = (candidate.name ?? "").trim();
    if (normalized.length < 2) { rejected.push({ name: normalized, reason: "empty candidate" }); continue; }
    const historic = findNameConflicts(normalized, memory).find((item) => item.record.status !== "rejected" && item.record.source !== "generation");
    if (historic) { rejected.push({ name: normalized, reason: `cross-project memory: ${historic.reason}` }); continue; }
    const duplicate = findNameConflicts(normalized, kept.map((item) => ({
      id: item.name, name: item.name, normalized: item.name.toLowerCase().replace(/[^a-z0-9]/g, ""),
      phonetic: item.name.toLowerCase(), stem: item.name.toLowerCase(), suffix: "", industry: "", niche: "",
      status: "candidate", source: "generation", createdAt: "",
    })));
    if (duplicate.some((item) => item.score >= 0.75)) {
      rejected.push({ name: normalized, reason: `near-duplicate within round: ${duplicate[0]!.reason}` });
      continue;
    }
    const claims = unsubstantiatedClaims(
      [candidate.positioning, candidate.strategicRationale, candidate.industryRelevance].join(" "),
      [],
    );
    if (claims.length) {
      rejected.push({ name: normalized, reason: `unsubstantiated product claim(s): ${claims.join(", ")}` });
      continue;
    }
    const suffix = normalized.toLowerCase().replace(/[^a-z]/g, "").slice(-2);
    suffixCounts.set(suffix, (suffixCounts.get(suffix) ?? 0) + 1);
    kept.push(candidate);
  }
  const suffixClusters = [...suffixCounts.entries()].filter(([, count]) => count >= Math.max(3, Math.ceil(kept.length / 3))).map(([suffix]) => suffix);
  if (suffixClusters.length) {
    const clustered = new Set(suffixClusters);
    for (const candidate of kept) {
      const suffix = candidate.name.toLowerCase().replace(/[^a-z]/g, "").slice(-2);
      if (clustered.has(suffix)) rejected.push({ name: candidate.name, reason: `repeated invented suffix cluster: -${suffix}` });
    }
    return {
      kept: kept.filter((item) => !rejected.some((reject) => reject.name === item.name)),
      rejected, suffixClusters,
    };
  }
  return { kept, rejected, suffixClusters };
}

/* ── Orchestration ──────────────────────────────────────────────────────── */

export async function runNamingDirector(
  input: { message: string; history: { role: string; content: string }[]; instructions?: string; target?: number },
  deps: NamingDeps = {},
): Promise<NamingDirectorResult> {
  const client = deps.client ?? new GeminiClient();
  const target = Math.max(1, Math.min(15, Math.floor(input.target ?? 10)));
  const understanding = buildBusinessUnderstanding({
    message: input.message,
    answers: deps.answers,
    profile: {
      industry: input.message, description: input.message,
      market: deps.answers?.market,
    },
  });
  const warnings: string[] = [];
  // A broad business statement is a research mandate, not a questionnaire.
  // The Principal Brain researches first; unresolved preferences become
  // documented assumptions so naming can proceed without forcing the user to
  // have already made every strategic decision.
  if (understanding.questions.length) {
    assumptionsFromQuestions(understanding.questions).forEach((question) => warnings.push(question));
  }
  if (understanding.assumptions.length) {
    warnings.push(`Proceeding on documented assumptions: ${understanding.assumptions.join(" ")}`);
  }

  const research = await researchNaming({
    industry: understanding.industry, niche: understanding.niche,
    market: understanding.market, message: input.message,
  }, deps);
  if (!research.available) warnings.push("Live naming research was unavailable; all direction is explicitly provisional.");

  const creative = modelForRole("naming-creative");
  const criticModel = modelForRole("critic");
  const memory = await knownNames();
  const banned = memory.filter((item) => item.status !== "rejected").map((item) => item.name).slice(0, 120);
  const executions: NamingDirectorResult["executions"] = [];

  // ROUND A — strategic territories. A failure is reported, never fabricated.
  let territories: NamingTerritory[] = [];
  const parseTerritories = (raw: unknown): { territories: NamingTerritory[] } | null => {
    const root = asRecord(raw);
    const rows = (root?.territories ?? root?.namingTerritories ?? root?.naming_territories ?? []) as unknown[];
    const parsed = rows.flatMap((row) => {
      const entry = asRecord(row);
      const name = str(entry?.name ?? entry?.territory, 80);
      const rationale = str(entry?.rationale ?? entry?.concept ?? entry?.basis ?? entry?.description, 500);
      return name && rationale ? [{
        name, rationale,
        evidenceBasis: (["verified-research", "client-fact", "proposed-direction"].includes(str(entry?.evidenceBasis, 40))
          ? str(entry?.evidenceBasis, 40) : "proposed-direction") as NamingTerritory["evidenceBasis"],
        claimsRequiringSubstantiation: list(entry?.claimsRequiringSubstantiation ?? entry?.substantiationNeeded ?? entry?.substantiation_needed, 5, 160),
      }] : [];
    });
    return parsed.length >= 2 ? { territories: parsed } : null;
  };
  const territorySystem = [
    "You are a senior Naming Director at a global branding agency.",
    "Choose naming territories from the VERIFIED business context and live research only.",
    "Never state geological, health, certification or source facts that are absent from client facts.",
    "Return JSON only.",
  ].join(" ");
  const territoryPrompt = [
    `CLIENT BRIEF: ${input.message.slice(0, 3000)}`,
    `VERIFIED FACTS: ${understanding.verifiedFacts.join(" | ") || "none supplied"}`,
    `DOCUMENTED ASSUMPTIONS: ${understanding.assumptions.join(" | ") || "none"}`,
    `PRINCIPAL BRAIN RECOMMENDATION: ${deps.recommendation ?? "none supplied; derive from evidence"}`,
    `INDUSTRY INFERENCE: ${understanding.industry} / ${understanding.niche}`,
    `LIVE RESEARCH SOURCES: ${research.sources.slice(0, 8).map((source) => `${source.title} ${source.url}`).join(" | ") || "none reachable"}`,
    `RECENT HISTORY: ${JSON.stringify(input.history.slice(-6))}`,
    "Return 3-6 distinct territories with an evidence basis and any claims that would require substantiation.",
  ].join("\n");
  try {
    if (!deps.client) {
      const response = await callStructured({
        role: "creative", label: "naming-territories", system: territorySystem,
        prompt: territoryPrompt, temperature: 0.5, signal: deps.signal,
        correlationId: deps.correlationId, parse: parseTerritories,
        diagnose: () => 'Expected {"territories":[{"name","rationale","evidenceBasis","claimsRequiringSubstantiation"}]}.',
      });
      territories = response.value.territories;
      executions.push({ label: "naming-territories", provider: response.provider, model: response.model, degraded: response.degraded, durationMs: response.durationMs });
    } else {
      const result = await client.json<{ territories: NamingTerritory[] }>({
        name: "naming-territories", model: creative.model, system: territorySystem,
        schema: TERRITORY_SCHEMA, temperature: 0.5, prompt: territoryPrompt, parse: parseTerritories,
      });
      territories = result.value.territories;
    }
  } catch (error) {
    warnings.push(`Territory exploration failed: ${error instanceof Error ? error.message.slice(0, 160) : "unknown"}`);
  }

  // ROUND B — independent candidate generation. Legacy agent name retained for
  // compatibility with existing clients/tests; the prompt is entirely new.
  const internalTarget = Math.max(target * 2, 12);
  let generated: NamingCandidate[] = [];
  let reply = "Here are the strongest screened names from this round.";
  const parseNames = (raw: unknown): { names: NamingCandidate[]; reply: string } | null => {
    const root = asRecord(raw);
    const rows = (root?.names ?? root?.candidates ?? root?.brandNames ?? root?.naming_candidates ?? root?.brand_names ?? []) as unknown[];
    const parsed = rows.flatMap((row) => {
      const entry = asRecord(row);
      const name = str(entry?.name ?? entry?.brand, 60);
      const positioning = str(entry?.positioning ?? entry?.tagline ?? entry?.rationale ?? entry?.concept ?? entry?.description ?? entry?.meaning, 300);
      if (name.length < 2 || positioning.length < 8) return [];
      return [{
        name, positioning,
        archetype: str(entry?.archetype ?? entry?.territory, 80) || "Derived naming territory",
        pronunciation: str(entry?.pronunciation ?? entry?.pronunciationGuide, 120),
        construction: str(entry?.construction ?? entry?.languageOrConstruction ?? entry?.category ?? entry?.type, 200),
        territory: str(entry?.territory ?? entry?.namingTerritory, 120),
        strategicRationale: str(entry?.strategicRationale ?? entry?.whyItFits ?? entry?.rationale ?? entry?.description, 400),
        industryRelevance: str(entry?.industryRelevance ?? entry?.industryFit, 300),
        targetMarketFit: str(entry?.targetMarketFit ?? entry?.marketFit, 300),
        linguisticConcerns: list(entry?.linguisticConcerns ?? entry?.risks, 4, 180),
        evidenceStatus: (["verified-fact", "user-assumption", "proposed-concept", "requires-substantiation"].includes(str(entry?.evidenceStatus, 40))
          ? str(entry?.evidenceStatus, 40) : "proposed-concept") as NameCandidate["evidenceStatus"],
        verification: "unverified-review" as const,
        reason: "Screening pending.",
        model: creative.model,
      } satisfies NamingCandidate];
    });
    return parsed.length >= 1 ? { names: parsed, reply: str(root?.reply ?? root?.note, 600) } : null;
  };
  const candidateSystem = [
    "You are a Naming Director, not a syllable generator.",
    `Generate ${internalTarget} candidates across the supplied territories for the exact business.`,
    "Mix constructions appropriate to this category: real words, compounds, sensory, place-inspired, founder/story-inspired, heritage and abstract global names.",
    "Do NOT reuse any banned name, stem or phonetic pattern from the protected-name list.",
    "Do NOT invent source, mineral, health, certification or geological facts. Positioning lines must reference verified facts or be labelled as a proposed concept.",
    "No generic pseudo-Latin -o/-ex/-ix formulas unless strategically justified for this exact market.",
    "Return JSON only.",
  ].join(" ");
  const candidatePrompt = [
    `CLIENT BRIEF: ${input.message.slice(0, 4000)}`,
    `VERIFIED FACTS: ${understanding.verifiedFacts.join(" | ") || "none supplied"}`,
    `DOCUMENTED ASSUMPTIONS: ${understanding.assumptions.join(" | ") || "none"}`,
    `PRINCIPAL BRAIN RECOMMENDATION: ${deps.recommendation ?? "none supplied; derive from evidence"}`,
    `INDUSTRY: ${understanding.industry} / NICHE: ${understanding.niche} / MARKET: ${understanding.market}`,
    `NAMING TERRITORIES: ${territories.map((territory) => `${territory.name}: ${territory.rationale}`).join(" | ") || "derive appropriate territories from the brief"}`,
    `LIVE RESEARCH EVIDENCE: ${research.sources.slice(0, 8).map((source) => `${source.title} — ${source.url} (${source.retrievedAt})`).join(" | ") || "not available"}`,
    `PROTECTED EXISTING NAMES — NEVER REUSE: ${banned.join(", ")}`,
    `RECENT HISTORY: ${JSON.stringify(input.history.slice(-6))}`,
    `CLIENT TRAINING RULES: ${input.instructions || "none"}`,
    `Return up to ${internalTarget} candidates; fewer strong names are preferred over padded weak ones.`,
  ].join("\n");
  try {
    if (!deps.client) {
      const response = await callStructured({
        role: "creative", label: "brand-name-brainstorm", system: candidateSystem,
        prompt: candidatePrompt, temperature: 0.9, signal: deps.signal,
        maxOutputTokens: 8192, correlationId: deps.correlationId, parse: parseNames,
        diagnose: () => 'Expected {"names":[{"name","positioning","pronunciation","construction","territory","strategicRationale","linguisticConcerns","evidenceStatus"}]}.',
      });
      generated = response.value.names;
      reply = response.value.reply || reply;
      executions.push({ label: "brand-name-brainstorm", provider: response.provider, model: response.model, degraded: response.degraded, durationMs: response.durationMs });
    } else {
      const result = await client.json<{ names: NamingCandidate[]; reply: string }>({
        name: "brand-name-brainstorm", model: creative.model, system: candidateSystem,
        schema: NAME_SCHEMA, temperature: 0.9, prompt: candidatePrompt, parse: parseNames,
      });
      generated = result.value.names;
      reply = result.value.reply || reply;
    }
  } catch (error) {
    // No static fallback list. An empty round is an honest failure.
    warnings.push(`Candidate generation failed; no names were fabricated. ${error instanceof Error ? error.message.slice(0, 160) : ""}`);
    return {
      needsIntake: false, questions: [],
      businessUnderstanding: {
        industry: understanding.industry, niche: understanding.niche, market: understanding.market,
        positioning: understanding.positioning, verifiedFacts: understanding.verifiedFacts,
        assumptions: understanding.assumptions,
      },
      research, territories, candidates: [], rejectedCandidates: [],
      modelAssignments: [creative, criticModel], executions, warnings,
    };
  }

  // ROUND C — deterministic originality + diversity audit.
  const audit = diversityAudit(generated, memory);
  const novel = await filterNovelNames(audit.kept.map((candidate) => candidate.name), deps.projectId);
  const rejectedCandidates = [
    ...audit.rejected,
    ...novel.rejected.map((item) => ({ name: item.name, reason: `cross-project memory: ${item.reason}` })),
  ];
  const screened = audit.kept.filter((candidate) => novel.accepted.includes(candidate.name));

  // ROUND D — independent commercial review. A non-Gemini critic role is
  // dispatched through the capability router; injected test clients keep the
  // Gemini path so mocks remain deterministic.
  let reviews = new Map<string, { scores: Record<string, number>; issues: string[] }>();
  const parseCritic = (raw: unknown): { reviews: { name: string; scores: Record<string, number>; issues: string[] }[] } | null => {
    const root = asRecord(raw);
    const arrayRows = (root?.reviews ?? root?.assessments ?? root?.evaluations ?? root?.namingReviews ?? []) as unknown[];
    const mapRows = asRecord(root?.candidates ?? root?.names ?? {}) ?? {};
    const alias: Record<string, string[]> = {
      businessFit: ["relevance", "industryFit"], distinctiveness: ["uniqueness", "originality"],
      memorability: ["memorability"], pronunciation: ["pronounceability", "pronunciationEase"],
      marketFit: ["culturalResonance", "culturalFit", "relevance"],
      linguisticSafety: ["culturalFit", "culturalResonance", "trademarkRisk"],
      extensibility: ["trademarkRisk", "futurePotential"],
      originality: ["uniqueness", "distinctiveness"],
    };
    const readScore = (source: Record<string, unknown> | undefined, key: string): number => {
      const candidates = [key, ...(alias[key] ?? [])];
      for (const candidate of candidates) {
        const value = Number(source?.[candidate]);
        if (Number.isFinite(value) && value > 0) return Math.max(0, Math.min(10, value > 10 ? value / 10 : value));
      }
      return 0;
    };
    const mapped = new Map<string, { scores: Record<string, number>; issues: string[] }>();
    const add = (name: string, entry: Record<string, unknown> | undefined): void => {
      if (!name || !entry) return;
      const source = asRecord(entry.scores) ?? asRecord(entry.subScores) ?? asRecord(entry.sub_scores) ?? entry;
      const scores: Record<string, number> = {};
      for (const key of Object.keys(DEFAULT_WEIGHTS)) scores[key] = readScore(source, key);
      mapped.set(name, { scores, issues: list(entry.issues ?? entry.concerns, 5, 200) });
    };
    for (const row of arrayRows) {
      const entry = asRecord(row);
      add(str(entry?.name ?? entry?.brand ?? entry?.candidate, 60), entry ?? undefined);
    }
    for (const [name, value] of Object.entries(mapRows)) add(name.slice(0, 60), asRecord(value) ?? undefined);
    return mapped.size ? { reviews: [...mapped.entries()].map(([name, value]) => ({ name, ...value })) } : null;
  };
  const criticAssignment = resolveRole("critic");
  const criticSystem = "You are an independent commercial naming critic. Score against the exact niche, never generic attractiveness. Penalise generic constructions and similarities to the protected list. Return JSON only.";
  const criticPrompt = [
    `BUSINESS: ${input.message.slice(0, 2000)}`,
    `INDUSTRY: ${understanding.industry} / ${understanding.niche} / ${understanding.market}`,
    `CANDIDATES: ${screened.map((candidate) => `${candidate.name}: ${candidate.positioning}`).join(" | ")}`,
    "Return one review per candidate with documented sub-scores and concrete issues.",
  ].join("\n");
  try {
    let criticRows: { name: string; scores: Record<string, number>; issues: string[] }[];
    if (criticAssignment.provider !== "gemini" && !deps.client) {
      const response = await callStructured({
        role: "critic", label: "naming-critic", system: criticSystem, prompt: criticPrompt,
        temperature: 0.25, signal: deps.signal, correlationId: deps.correlationId, parse: parseCritic,
        diagnose: () => 'Expected {"reviews":[{"name","businessFit","distinctiveness","memorability","pronunciation","marketFit","originality","issues"}]}.',
      });
      criticRows = response.value.reviews;
      executions.push({ label: "naming-critic", provider: response.provider, model: response.model, degraded: response.degraded, durationMs: response.durationMs });
    } else {
      criticRows = (await client.json<{ reviews: { name: string; scores: Record<string, number>; issues: string[] }[] }>({
        name: "naming-critic", model: criticModel.model, system: criticSystem,
        schema: CRITIC_SCHEMA, temperature: 0.25, prompt: criticPrompt, parse: parseCritic,
      })).value.reviews;
    }
    for (const row of criticRows) reviews.set(row.name, { scores: row.scores, issues: row.issues });
  } catch (error) {
    warnings.push(`Independent naming critic was unavailable: ${error instanceof Error ? error.message.slice(0, 140) : "unknown"}`);
  }

  // ROUND E — weighted ranking and final display (only screened candidates).
  const ranked = screened.map((candidate) => {
    const review = reviews.get(candidate.name);
    const issues = review?.issues ?? [];
    const linguisticConcerns = [...(candidate.linguisticConcerns ?? []), ...issues].slice(0, 6);
    return {
      ...candidate,
      ...(review ? { subScores: review.scores, score: scoreReview(review.scores) } : {}),
      linguisticConcerns,
      screeningStatus: "UNVERIFIED" as const,
      researchRefs: research.sources.slice(0, 4).map((source) => source.url),
    };
  }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, target);

  // Persist all candidates (including rejected) so future rounds cannot reuse them.
  await recordNames([
    ...ranked.map((candidate) => ({
      name: candidate.name, industry: understanding.industry, niche: understanding.niche,
      projectId: deps.projectId, chatId: deps.chatId, status: "candidate" as const,
      construction: candidate.construction, territory: candidate.territory,
      source: "generation" as const, verification: candidate.verification,
    })),
    ...rejectedCandidates.map((item) => ({
      name: item.name, industry: understanding.industry, niche: understanding.niche,
      projectId: deps.projectId, chatId: deps.chatId, status: "rejected" as const,
      source: "generation" as const, verification: item.reason,
    })),
  ]).catch(() => undefined);

  return {
    needsIntake: false,
    questions: [],
    businessUnderstanding: {
      industry: understanding.industry, niche: understanding.niche,
      market: understanding.market, positioning: understanding.positioning,
      verifiedFacts: understanding.verifiedFacts, assumptions: understanding.assumptions,
    },
    research, territories, candidates: ranked, rejectedCandidates,
    modelAssignments: [creative, criticModel],
    executions,
    warnings: [...warnings, ...(rejectedCandidates.length ? [`${rejectedCandidates.length} candidate(s) removed by originality/claim screening.`] : [])],
  };
}
