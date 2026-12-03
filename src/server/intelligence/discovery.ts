/**
 * Brand discovery: the client-facing report produced by the Principal Brain.
 *
 * The report is assembled only from the brain's structured decisions and live
 * evidence records. Missing evidence is stated as missing; no market size,
 * revenue, margin or demand figure is invented.
 */

import { marketFromBrief, runPrincipalBrain, type PrincipalDeps, type PrincipalEvent } from "./principal";
import { recordExecutionTrace } from "./trace";
import { newCorrelation, withCorrelation, logStep } from "@/server/observability/correlation";
import type { PrincipalResult } from "./types";

export type DiscoveryResult = {
  result: PrincipalResult;
  report: string;
  namingResearch: {
    available: boolean;
    queries: string[];
    sources: { title: string; url: string; snippet: string; retrievedAt: string }[];
    verifiedFindings: string[];
    assumptions: string[];
    note: string;
  };
};

function bullets(items: readonly string[], empty: string): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : `- ${empty}`;
}

function scoreLine(model: {
  name: string; evidence: string; marketEvidence: number; competitivePressure: number;
  startupComplexity: number; operationalRequirements: number; distributionRequirements: number;
  differentiation: number; customerDemand: number; regulatoryRequirements: number; recommendation: string;
}): string {
  const criteria = [
    `market evidence ${model.marketEvidence}/10`,
    `competitive pressure ${model.competitivePressure}/10`,
    `start-up complexity ${model.startupComplexity}/10`,
    `operations ${model.operationalRequirements}/10`,
    `distribution ${model.distributionRequirements}/10`,
    `differentiation ${model.differentiation}/10`,
    `customer demand ${model.customerDemand}/10`,
    `regulation ${model.regulatoryRequirements}/10`,
  ];
  return `### ${model.name}\n${criteria.join(" · ")}\n\nEvidence: ${model.evidence || "No specific evidence supplied; treat as an untested option."}\n\nAssessment: ${model.recommendation || "No assessment supplied."}`;
}

/** Build the industry opportunity report from evidence and structured decisions. */
export function formatDiscoveryReport(result: PrincipalResult, brief: string): string {
  const { synthesis, research, decision } = result;
  const market = marketFromBrief(brief) || "not stated";
  const sources = research.sources.length
    ? research.sources.map((item, index) => `${index + 1}. ${item.title} — ${item.url} (${item.publisher}, ${item.primary ? "primary" : "secondary"}, retrieved ${item.retrievedAt})`).join("\n")
    : "No live source was retrievable in this run; every directional statement is provisional.";
  const evidenceCount = research.evidence.length;
  const openGaps = research.gaps.filter((gap) => !gap.resolved);

  return [
    `## Understood`,
    `Your brief: "${brief.slice(0, 500)}". I have treated **${market}** as the market and the business category stated in your brief as the target. I did not ask for either again.`,
    "",
    `**Evidence base:** ${evidenceCount} structured evidence record(s) from ${research.sources.length} live source(s) across ${research.iterations} research iteration(s) (${research.budgetUsed.queries} queries, ${research.budgetUsed.reads} page reads). Research stopped because: ${research.stoppedBecause}.`,
    "",
    "## 1. Industry overview",
    synthesis.industryOverview || "No evidence-backed overview was established in this run.",
    "",
    "## 2. Market segments",
    bullets(synthesis.marketSegments, "Segments were not established from live evidence; no segment list was invented."),
    "",
    "## 3. Available official trade data",
    bullets(research.evidence.filter((item) => item.primary).slice(0, 8).map((item) => `${item.claim} (${item.url})`),
      "No authoritative dataset was retrievable; no figures are claimed."),
    "",
    "## 4. Major industry trends",
    bullets(research.evidence.filter((item) => /trend|growth|outlook|2025|2026/i.test(item.claim)).slice(0, 6).map((item) => `${item.claim} (${item.url})`),
      "No live trend evidence was captured."),
    "",
    "## 5. Relevant regional opportunities",
    bullets(synthesis.regionalOpportunities, "No regional claim was verified; candidates require local evidence."),
    "",
    "## 6. Business model comparison",
    synthesis.businessModels.length
      ? synthesis.businessModels.map(scoreLine).join("\n\n")
      : "The reasoning model did not return scored business-model options. No fabricated comparison is presented.",
    "",
    "## 7. Customer segments",
    bullets(synthesis.customerSegments, "Customer segments were not established from live evidence."),
    "",
    "## 8. Competitor landscape",
    synthesis.competitiveLandscape || "No verified competitor set was assembled in this run.",
    "",
    "## 9. Distribution challenges",
    bullets(research.evidence.filter((item) => /distribution|wholesale|logistics|supply chain/i.test(item.claim)).slice(0, 5).map((item) => `${item.claim} (${item.url})`),
      "Distribution evidence was not captured."),
    "",
    "## 10. Cold-chain considerations",
    synthesis.distributionAndColdChain || "Cold-chain evidence was not captured; do not assume chilled distribution is available.",
    "",
    "## 11. Packaging considerations",
    synthesis.packagingAndSafety || "No packaging evidence was captured; treat packaging choices as provisional.",
    "",
    "## 12. Food-safety considerations",
    research.evidence.filter((item) => /food safety|haccp|hygiene|standard|regulation/i.test(item.claim)).length
      ? bullets(research.evidence.filter((item) => /food safety|haccp|hygiene|standard|regulation/i.test(item.claim)).slice(0, 5).map((item) => `${item.claim} (${item.url})`), "")
      : "No specific food-safety requirement was verified in this run.",
    "",
    "## 13. Potential market gaps",
    bullets(research.gaps.filter((gap) => /gap|underserved|segment/.test(gap.dimension)).map((gap) => `${gap.dimension}: ${gap.resolved ? "evidence captured" : "still unresolved"}`),
      "No evidence-backed gap was identified."),
    "",
    "## 14. Commercial risks",
    bullets(synthesis.risks, "No specific risk was established from evidence."),
    "",
    "## 15. Potential positioning",
    bullets(synthesis.positioningOptions, "No positioning direction was established from evidence."),
    "",
    "## 16. Recommended business direction",
    synthesis.recommendation || "No responsible recommendation could be made from the available evidence.",
    "",
    `**Why:** ${synthesis.rationale || "See the evidence list below."}`,
    "",
    "## 17. Source references",
    sources,
    "",
    "## Evidence status and assumptions",
    bullets(decision.assumptions, "No assumptions were recorded."),
    ...(openGaps.length ? ["", `**Open evidence gaps:** ${openGaps.map((gap) => gap.dimension).join(", ")}.`] : []),
    ...(research.contradictions.length ? ["", `**Conflicting evidence:** ${research.contradictions.join(" ")}`] : []),
    "",
    `**Model honesty:** ${result.models.map((item) => `${item.role} → ${item.provider}:${item.model}${item.degraded ? " (DEGRADED)" : ""}`).join(" · ")}. A role prompt is not a different reasoning engine.`,
    ...(result.critiques.length ? [`**Critic:** ${result.critiques.map((item) => `${item.verdict}${item.independent ? " (independent)" : " (same-model second pass)"}${item.issues.length ? `: ${item.issues.join(" | ")}` : ""}`).join(" · ")}.`] : []),
    ...(synthesis.criticalQuestion ? ["", `**One decision I need from you:** ${synthesis.criticalQuestion.question} _(${synthesis.criticalQuestion.why})_`] : []),
  ].filter((line) => line !== undefined).join("\n");
}

/** Run discovery with the real tool/LLM wiring and persist a privacy-safe trace. */
export async function runBrandDiscovery(
  brief: string,
  opts: {
    emit?: (event: PrincipalEvent) => void;
    signal?: AbortSignal;
    deps?: Partial<PrincipalDeps>;
    traceLabel?: string;
    chatId?: string;
    turnId?: string;
    brandId?: string;
  } = {},
): Promise<DiscoveryResult> {
  const started = Date.now();
  const correlation = newCorrelation({
    chatId: opts.chatId, turnId: opts.turnId, projectId: opts.chatId, brandId: opts.brandId,
  });
  logStep("principal", "start", `${correlation.turnId}: ${brief.slice(0, 180)}`);
  const result = await withCorrelation(correlation, () => runPrincipalBrain(brief, {
    ...(opts.deps ?? {}),
    ...(opts.emit ? { emit: opts.emit } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    correlationId: correlation.turnId,
  }));
  logStep("principal", "complete", `${correlation.turnId}: ${result.research.evidence.length} evidence record(s), recommendation produced.`);
  const report = formatDiscoveryReport(result, brief);
  await recordExecutionTrace({
    label: opts.traceLabel ?? "brand-discovery",
    correlationId: correlation.turnId,
    ids: {
      chatId: correlation.chatId, turnId: correlation.turnId, projectId: correlation.projectId,
      brandId: correlation.brandId, researchJobId: result.research.jobId,
    },
    entries: result.trace,
    models: result.models,
    researchCalls: result.research.queries.length + result.research.reads.length,
    validation: result.trace.some((item) => item.failure) ? "partial" : "success",
    ...(result.trace.find((item) => item.failure) ? { failure: result.trace.find((item) => item.failure)!.failure } : {}),
    durationMs: Date.now() - started,
  }).catch(() => undefined);

  return {
    result,
    report,
    namingResearch: {
      available: result.research.sources.length > 0,
      queries: result.research.queries,
      sources: result.research.evidence.slice(0, 12).map((item) => ({
        title: item.sourceTitle, url: item.url, snippet: item.supportingEvidence.slice(0, 240), retrievedAt: item.retrievedAt,
      })),
      verifiedFindings: result.research.evidence.filter((item) => item.primary).slice(0, 10).map((item) => item.claim),
      assumptions: [...result.decision.assumptions, ...result.synthesis.languageConsiderations],
      note: result.research.note,
    },
  };
}
