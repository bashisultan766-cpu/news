/**
 * Principal AI Orchestrator — one owner of the complete user request.
 *
 * Adaptive loop: UNDERSTAND → PLAN → EXECUTE real tools → INSPECT evidence →
 * identify gaps → research further → SYNTHESIZE → decide → respond. The model
 * emits structured tool calls; the runtime executes registered tools and feeds
 * the real results back. The model never "writes that it will research" and the
 * runtime never pretends a failed tool succeeded.
 */

import { randomUUID } from "node:crypto";
import { callStructured, type StructuredCall, type StructuredResponse } from "./llm";
import { discoverModels, resolveRole } from "./catalog";
import {
  evidenceDigest, evidenceFromRead, evidenceFromSearch, refreshSources, resolveGaps, runIterativeResearch,
} from "./research";
import { webRead, webSearch } from "@/server/research/agentReach";
import { critiqueProposal } from "./critic";
import { brandMemoryDigest } from "./brandMemory";
import { buildTopicContext } from "@/server/research/queryPlanner";
import { knownNames } from "@/server/naming/nameMemory";
import {
  type BusinessModelOption,
  type PrincipalDecision,
  type PrincipalResult,
  type PrincipalSynthesis,
  type ResearchDossierV2,
  type ToolResult,
  type TraceEntry,
} from "./types";

export type LlmFn = <T>(call: StructuredCall<T>) => Promise<StructuredResponse<T>>;

export type PrincipalEvent = { phase: string; detail: string };

export type PrincipalDeps = {
  llm?: LlmFn;
  research?: typeof runIterativeResearch;
  emit?: (event: PrincipalEvent) => void;
  signal?: AbortSignal;
  maxSteps?: number;
  maxToolExecutions?: number;
  correlationId?: string;
};

const DECISION_SCHEMA_HINT = "Return one JSON object with keys: knownFacts (string[]), missingFacts (string[]), assumptions (string[]), plan (string[]), toolCalls (array of {tool,args,reason}), researchSufficient (boolean), ready (boolean), reasoningSummary (string). Allowed tools: research.run, research.search, research.read, memory.names, none.";

const SYNTHESIS_SCHEMA_HINT = "Return one JSON object with keys: industryOverview (string), marketSegments (string[]), businessModels (array of {name,evidence,marketEvidence,competitivePressure,startupComplexity,operationalRequirements,distributionRequirements,differentiation,customerDemand,regulatoryRequirements,recommendation} — scores 0-10), customerSegments (string[]), competitiveLandscape (string), regionalOpportunities (string[]), distributionAndColdChain (string), packagingAndSafety (string), risks (string[]), positioningOptions (string[]), recommendation (string), rationale (string), languageConsiderations (string[]), criticalQuestion ({question,why}|null), sources (string[]). Scores must be justified by supplied evidence; never invent market sizes or forecasts.";

function record(list: unknown, max: number, length: number): string[] {
  return Array.isArray(list)
    ? list.slice(0, max).map((item) => String(item ?? "").replace(/\s+/g, " ").trim().slice(0, length)).filter(Boolean)
    : [];
}

function number(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(10, parsed)) : 0;
}

function parseDecision(raw: unknown): PrincipalDecision | null {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!row) return null;
  const toolCalls = Array.isArray(row.toolCalls) ? row.toolCalls.slice(0, 4).flatMap((item, index) => {
    const entry = item && typeof item === "object" ? item as Record<string, unknown> : null;
    const tool = String(entry?.tool ?? "none").trim();
    if (!["research.run", "research.search", "research.read", "memory.names", "none"].includes(tool)) return [];
    const args = entry?.args && typeof entry.args === "object" && !Array.isArray(entry.args)
      ? entry.args as Record<string, unknown> : {};
    return [{ id: `tool_${index}_${randomUUID().slice(0, 8)}`, tool, args, reason: String(entry?.reason ?? "").slice(0, 200) }];
  }) : [];
  const parsed: PrincipalDecision = {
    knownFacts: record(row.knownFacts, 20, 200),
    missingFacts: record(row.missingFacts, 20, 200),
    assumptions: record(row.assumptions, 12, 300),
    plan: record(row.plan, 12, 300),
    toolCalls,
    researchSufficient: row.researchSufficient === true,
    ready: row.ready === true,
    reasoningSummary: String(row.reasoningSummary ?? "").replace(/\s+/g, " ").trim().slice(0, 600),
  };
  return parsed.plan.length ? parsed : null;
}

function parseSynthesis(raw: unknown): PrincipalSynthesis | null {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!row) return null;
  const models = Array.isArray(row.businessModels) ? row.businessModels.slice(0, 8).flatMap((item) => {
    const entry = item && typeof item === "object" ? item as Record<string, unknown> : null;
    const name = String(entry?.name ?? "").trim().slice(0, 100);
    if (!name) return [];
    const option: BusinessModelOption = {
      name,
      evidence: String(entry?.evidence ?? "").replace(/\s+/g, " ").trim().slice(0, 500),
      marketEvidence: number(entry?.marketEvidence),
      competitivePressure: number(entry?.competitivePressure),
      startupComplexity: number(entry?.startupComplexity),
      operationalRequirements: number(entry?.operationalRequirements),
      distributionRequirements: number(entry?.distributionRequirements),
      differentiation: number(entry?.differentiation),
      customerDemand: number(entry?.customerDemand),
      regulatoryRequirements: number(entry?.regulatoryRequirements),
      recommendation: String(entry?.recommendation ?? "").replace(/\s+/g, " ").trim().slice(0, 500),
    };
    return [option];
  }) : [];
  const question = row.criticalQuestion && typeof row.criticalQuestion === "object"
    ? row.criticalQuestion as Record<string, unknown> : null;
  const parsed: PrincipalSynthesis = {
    industryOverview: String(row.industryOverview ?? "").replace(/\s+/g, " ").trim().slice(0, 3000),
    marketSegments: record(row.marketSegments, 12, 200),
    businessModels: models,
    customerSegments: record(row.customerSegments, 12, 200),
    competitiveLandscape: String(row.competitiveLandscape ?? "").replace(/\s+/g, " ").trim().slice(0, 1500),
    regionalOpportunities: record(row.regionalOpportunities, 10, 250),
    distributionAndColdChain: String(row.distributionAndColdChain ?? "").replace(/\s+/g, " ").trim().slice(0, 1200),
    packagingAndSafety: String(row.packagingAndSafety ?? "").replace(/\s+/g, " ").trim().slice(0, 1200),
    risks: record(row.risks, 12, 300),
    positioningOptions: record(row.positioningOptions, 8, 300),
    recommendation: String(row.recommendation ?? "").replace(/\s+/g, " ").trim().slice(0, 2000),
    rationale: String(row.rationale ?? "").replace(/\s+/g, " ").trim().slice(0, 2000),
    languageConsiderations: record(row.languageConsiderations, 8, 300),
    ...(question && String(question.question ?? "").trim()
      ? { criticalQuestion: { question: String(question.question).trim().slice(0, 300), why: String(question.why ?? "").trim().slice(0, 300) } }
      : {}),
    sources: record(row.sources, 20, 250),
  };
  return parsed.recommendation.length > 20 ? parsed : null;
}

function deterministicDecision(brief: string, market: string): PrincipalDecision {
  const known = [brief];
  if (market) known.push(`Market explicitly stated: ${market}`);
  return {
    knownFacts: known,
    missingFacts: [],
    assumptions: ["Direction inferred from the user's brief; specific product, positioning and scale are not assumed as facts."],
    plan: [
      "Research the industry and its segments using live sources.",
      "Compare business models against evidence.",
      "Recommend a direction, then name only after research.",
    ],
    toolCalls: [],
    researchSufficient: false,
    ready: true,
    reasoningSummary: "Evidence-first plan produced without model synthesis because the configured reasoning model was unavailable.",
  };
}

function deterministicSynthesis(dossier: ResearchDossierV2, brief: string): PrincipalSynthesis {
  const primary = dossier.evidence.filter((item) => item.primary).slice(0, 5);
  const sources = primary.length ? primary : dossier.evidence.slice(0, 5);
  return {
    industryOverview: `Evidence collected from ${dossier.sources.length} live source(s) across ${dossier.iterations} research iteration(s). ${dossier.note}`.trim(),
    marketSegments: dossier.gaps.filter((gap) => /segment|model|customer/.test(gap.dimension) && gap.resolved).map((gap) => gap.dimension),
    businessModels: [],
    customerSegments: [],
    competitiveLandscape: "See the collected source list; no model-level competitive judgement was available for this turn.",
    regionalOpportunities: [],
    distributionAndColdChain: "",
    packagingAndSafety: "",
    risks: ["Model synthesis was unavailable; this response is an evidence summary only, not a strategic recommendation."],
    positioningOptions: [],
    recommendation: `Proceed on the documented brief (${brief.slice(0, 160)}) only after the reasoning model is available; the live evidence above is ready for review.`,
    rationale: "No frontier reasoning is claimed when the configured model is unavailable.",
    languageConsiderations: [],
    sources: sources.map((item) => `${item.sourceTitle} — ${item.url}`),
  };
}

function asksKnownQuestion(question: string, knownFacts: readonly string[]): boolean {
  const normalized = question.toLowerCase();
  return [
    { terms: ["country", "market", "where", "city"], factTerms: ["pakistan", "qatar", "dubai", "london", "europe", "tokyo", "market"] },
    { terms: ["product", "what are you selling", "which product"], factTerms: ["fish", "seafood", "water", "sportswear", "bridal", "saas", "software"] },
  ].some((rule) => rule.terms.some((term) => normalized.includes(term)) &&
    knownFacts.some((fact) => rule.factTerms.some((token) => fact.toLowerCase().includes(token))));
}

/** Extract a likely market from the brief without asking the user for it. */
export function marketFromBrief(brief: string): string {
  const countries = [
    "Pakistan", "Qatar", "Dubai", "United Arab Emirates", "Saudi Arabia", "India", "Bangladesh",
    "London", "Europe", "Tokyo", "Japan", "United States", "Canada", "Australia", "Asia",
  ];
  return countries.find((country) => new RegExp(`\\b${country.replace(/ /g, "\\s+")}\\b`, "i").test(brief)) ?? "";
}

/**
 * Own one user request end to end. Tool calls are real functions; results are
 * returned to the model for inspection before any recommendation is produced.
 */
export async function runPrincipalBrain(
  brief: string,
  deps: PrincipalDeps = {},
): Promise<PrincipalResult> {
  const started = Date.now();
  const trace: TraceEntry[] = [];
  const models: PrincipalResult["models"] = [];
  const llm = deps.llm ?? callStructured;
  const doResearch = deps.research ?? runIterativeResearch;
  const market = marketFromBrief(brief);
  const emit = (phase: string, detail: string): void => deps.emit?.({ phase, detail });
  const traceStep = (phase: string, action: string, detail: string, extra: Partial<TraceEntry> = {}): void => {
    const entry: TraceEntry = { at: new Date().toISOString(), phase, agent: "Principal Brain", action, detail, ...extra };
    trace.push(entry);
  };
  const remember = (response: StructuredResponse<unknown>, role: string): void => {
    models.push({
      provider: response.provider, model: response.model, role,
      degraded: response.degraded, note: response.assignment.note,
    });
  };

  let dossier: ResearchDossierV2 = {
    brief, industry: brief, market, iterations: 0, queries: [], reads: [], evidence: [], gaps: [],
    contradictions: [], sources: [], budgetUsed: { queries: 0, reads: 0, iterations: 0, elapsedMs: 0 },
    stoppedBecause: "no-sources", note: "Research has not run yet.",
  };
  const toolResults: ToolResult[] = [];
  const topicContext = buildTopicContext(brief, brief, market);
  const memoryDigest = await brandMemoryDigest().catch(() => "Historical memory unavailable.");
  let decision = deterministicDecision(brief, market);
  let synthesis: PrincipalSynthesis | null = null;
  let usedModel = false;

  const toolBudget = deps.maxToolExecutions ?? 2;
  let executions = 0;
  let fallbackResearchDone = false;

  for (let step = 1; step <= (deps.maxSteps ?? 5); step += 1) {
    if (deps.signal?.aborted) break;
    emit("UNDERSTAND", `Step ${step}: interpreting the request and selecting the next action.`);
    const priorDigest = toolResults.length
      ? toolResults.map((item) => `TOOL ${item.tool} (${item.durationMs}ms): ${item.summary.slice(0, 1800)}`).join("\n")
      : "No tool results yet.";
    try {
      const response = await llm({
        role: "principal",
        label: step === 1 ? "principal-understand" : "principal-inspect",
        system: [
          "You are the Principal Orchestrator of a professional branding company.",
          "Use the supplied evidence, never model memory, to decide the next action.",
          "If essential market evidence is missing, emit a real tool call. Tools execute in the runtime.",
          "For an unfamiliar industry, prefer research.run (iterative multi-query search plus source reading) over a single search. Use research.search only to fill a narrow, already-identified gap.",
          "Never ask for a fact already present in KNOWN FACTS or the brief.",
          "Prefer documented assumptions over questions. Ask a human only for one genuinely irreversible decision.",
          DECISION_SCHEMA_HINT,
        ].join(" "),
        prompt: [
          `USER BRIEF: ${brief.slice(0, 4000)}`,
          `MARKET DETECTED FROM BRIEF: ${market || "not stated — research it, do not ask"}`,
          `KNOWN FACTS: ${decision.knownFacts.join(" | ") || "none extracted"}`,
          `MISSING FACTS: ${decision.missingFacts.join(" | ") || "none"}`,
          `ASSUMPTIONS SO FAR: ${decision.assumptions.join(" | ") || "none"}`,
          `EVIDENCE DIGEST:\n${evidenceDigest(dossier)}`,
          `HISTORICAL BRAND MEMORY (context, never copied):\n${memoryDigest}`,
          `TOOL RESULTS FROM THIS TURN:\n${priorDigest}`,
          `RESEARCH STATUS: ${dossier.stoppedBecause}, ${dossier.evidence.length} evidence record(s), ${dossier.gaps.filter((gap) => !gap.resolved).length} open gap(s).`,
        ].join("\n"),
        temperature: 0.2,
        signal: deps.signal,
        correlationId: deps.correlationId,
        parse: parseDecision,
      });
      decision = response.value;
      usedModel = true;
      remember(response, "principal");
      traceStep(step === 1 ? "UNDERSTAND" : "INSPECT EVIDENCE", "reasoning", response.value.reasoningSummary, {
        provider: response.provider, model: response.model, durationMs: response.durationMs, validation: "decision-schema-valid",
      });
      emit("PLAN", decision.plan.join(" → ").slice(0, 400));
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : "unavailable";
      traceStep("UNDERSTAND", "model-unavailable", reason, { validation: "failed", failure: reason });
      emit("WARNING", `Principal reasoning model unavailable: ${reason}. Continuing with evidence-only plan.`);
      decision = step === 1 ? deterministicDecision(brief, market) : { ...decision, ready: true, researchSufficient: true };
    }

    const executable = decision.toolCalls.filter((call) => call.tool !== "none").slice(0, Math.max(0, toolBudget - executions));
    for (const call of executable) {
      executions += 1;
      const startedTool = Date.now();
      emit("EXECUTE", `${call.tool}: ${call.reason || "planned by Principal Brain"}`.slice(0, 400));
      try {
        let summary = "";
        let data: unknown;
        if (call.tool === "research.run") {
          const planned = Array.isArray(call.args.queries)
            ? call.args.queries.slice(0, 8).map(String)
            : undefined;
          dossier = await doResearch({ brief, industry: brief, market }, { ...(planned ? { plannedQueries: planned } : {}), topicContext, correlationId: deps.correlationId, emit: (event) => emit("RESEARCH", event.detail), signal: deps.signal });
          summary = `${dossier.evidence.length} evidence record(s), ${dossier.sources.length} source(s), stopped: ${dossier.stoppedBecause}.`;
          data = dossier.sources;
        } else if (call.tool === "research.search") {
          const query = String(call.args.query ?? "").slice(0, 200);
          const result = await webSearch(query, { limit: 6, signal: deps.signal });
          summary = result.ok
            ? `${query}: ${result.results.length} result(s); ${result.results.slice(0, 3).map((item) => `${item.title} (${item.url})`).join(" | ")}`
            : `${query}: search unavailable — ${result.error ?? "unknown error"}`;
          data = result.results;
          if (result.ok && result.results.length) {
            if (!dossier.queries.includes(query)) dossier.queries.push(query);
            for (const item of result.results.slice(0, 6)) {
              if (dossier.evidence.length >= 40) break;
              const record = evidenceFromSearch(query, item);
              if (!dossier.evidence.some((existing) => existing.url === record.url && existing.claim === record.claim)) {
                dossier.evidence.push(record);
              }
            }
            dossier.sources = refreshSources(dossier.evidence);
            dossier.gaps = resolveGaps(dossier.evidence, dossier.gaps);
            dossier.stoppedBecause = "budget-exhausted";
          }
        } else if (call.tool === "research.read") {
          const url = String(call.args.url ?? "");
          const result = await webRead(url, { signal: deps.signal });
          summary = result.ok ? `${result.title || url}: ${result.text.slice(0, 600)}` : `Read failed for ${url}: ${result.error ?? "unknown"}`;
          data = result;
          if (result.ok && result.text.length > 80) {
            const record = evidenceFromRead("principal-follow-up", result);
            if (!dossier.evidence.some((item) => item.url === record.url && item.primary)) {
              dossier.evidence.push(record);
            }
            if (!dossier.reads.includes(url)) dossier.reads.push(url);
            dossier.sources = refreshSources(dossier.evidence);
            dossier.gaps = resolveGaps(dossier.evidence, dossier.gaps);
            if (dossier.stoppedBecause === "no-sources") dossier.stoppedBecause = "budget-exhausted";
          }
        } else if (call.tool === "memory.names") {
          const names = await knownNames();
          summary = `${names.length} protected name record(s) in cross-project memory.`;
          data = names.slice(0, 10).map((item) => item.name);
        }
        toolResults.push({ id: call.id, tool: call.tool, ok: true, summary, data, durationMs: Date.now() - startedTool });
        traceStep("EXECUTE", call.tool, summary.slice(0, 500), {
          durationMs: Date.now() - startedTool, researchCalls: call.tool.startsWith("research") ? 1 : 0,
          validation: "tool-result-returned",
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message.slice(0, 200) : "tool failed";
        toolResults.push({ id: call.id, tool: call.tool, ok: false, summary: reason, durationMs: Date.now() - startedTool, error: reason });
        traceStep("EXECUTE", call.tool, reason, { validation: "failed", failure: reason });
        emit("WARNING", `${call.tool} failed: ${reason}`);
      }
    }

    if (dossier.evidence.length === 0 && dossier.stoppedBecause === "no-sources" && !fallbackResearchDone) {
      fallbackResearchDone = true;
      const fallbackStarted = Date.now();
      dossier = await doResearch({ brief, industry: brief, market }, { topicContext, correlationId: deps.correlationId, emit: (event) => emit("RESEARCH", event.detail), signal: deps.signal });
      toolResults.push({ id: `auto_${randomUUID().slice(0, 8)}`, tool: "research.run", ok: true, summary: `Evidence-first fallback: ${dossier.evidence.length} evidence record(s).`, durationMs: Date.now() - fallbackStarted });
      traceStep("RESEARCH", "research.run", `Autonomous evidence-first research: ${dossier.evidence.length} record(s).`, { researchCalls: dossier.queries.length, validation: "evidence-required" });
    }

    if ((decision.ready && decision.researchSufficient && dossier.evidence.length > 0) || executions >= toolBudget || step === (deps.maxSteps ?? 5)) break;
  }

  const synthesize = async (feedback: string, label: string): Promise<PrincipalSynthesis | null> => {
    emit("SYNTHESIZE", `Producing an evidence-grounded recommendation from ${dossier.evidence.length} record(s).`);
    try {
      const response = await llm({
        role: "principal",
        label,
        system: [
          "You are the Principal Orchestrator writing a client-ready recommendation.",
          "Ground every claim in the supplied EVIDENCE DIGEST. Label a claim as inference when evidence is absent.",
          "Compare business models with explicit 0-10 criteria scores and a justified recommendation.",
          "Do not fabricate market size, revenue, profit margin or demand figures.",
          "Ask at most ONE critical question, and only if it is not already answered in KNOWN FACTS.",
          SYNTHESIS_SCHEMA_HINT,
        ].join(" "),
        prompt: [
          `USER BRIEF: ${brief.slice(0, 4000)}`,
          `KNOWN FACTS: ${decision.knownFacts.join(" | ") || brief}`,
          `DOCUMENTED ASSUMPTIONS: ${decision.assumptions.join(" | ") || "none"}`,
          `PLAN EXECUTED: ${decision.plan.join(" → ")}`,
          `EVIDENCE DIGEST:\n${evidenceDigest(dossier)}`,
          `TOOL RESULTS:\n${toolResults.map((item) => `${item.tool}: ${item.summary.slice(0, 900)}`).join("\n")}`,
          ...(feedback ? [`CRITIC FINDINGS TO ADDRESS: ${feedback}`] : []),
          "Return the recommendation only after weighing the evidence. Cite source URLs in `sources`.",
        ].join("\n"),
        temperature: 0.35,
        signal: deps.signal,
        correlationId: deps.correlationId,
        parse: parseSynthesis,
      });
      remember(response, label);
      traceStep("DECIDE", "synthesis", `Recommendation produced from ${dossier.evidence.length} evidence record(s).`, {
        provider: response.provider, model: response.model, durationMs: response.durationMs, validation: "synthesis-schema-valid",
      });
      return response.value;
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : "unavailable";
      traceStep("DECIDE", "model-unavailable", reason, { validation: "evidence-only-fallback", failure: reason });
      emit("WARNING", `Model synthesis unavailable; returning an explicitly labelled evidence summary.`);
      return null;
    }
  };

  synthesis = await synthesize("", "principal-synthesize");
  const critiques: Awaited<ReturnType<typeof critiqueProposal>>[] = [];
  if (synthesis) {
    const critique = await critiqueProposal({
      proposal: `${synthesis.recommendation}\n${synthesis.rationale}\n${synthesis.businessModels.map((item) => item.name).join(", ")}`,
      evidenceDigest: evidenceDigest(dossier),
      knownFacts: decision.knownFacts,
    }, { llm, signal: deps.signal, correlationId: deps.correlationId });
    critiques.push(critique);
    traceStep("CRITIQUE", critique.verdict, critique.note, {
      provider: critique.provider, model: critique.model,
      validation: critique.independent ? "independent-critic" : "same-model-second-pass",
      failure: critique.issues.length ? critique.issues.join(" | ") : undefined,
    });
    emit("CRITIQUE", `${critique.verdict}: ${critique.summary.slice(0, 200)}`);
    if (critique.verdict === "revise" || critique.verdict === "reject") {
      const revised = await synthesize(
        `${critique.issues.join(" | ")} | ${critique.evidenceBasis.join(" | ")}`,
        "principal-synthesize-revision",
      );
      if (revised) synthesis = revised;
      traceStep("DECIDE", "bounded-revision", "One bounded revision pass completed after critic findings.", { validation: "revision-1-of-1" });
    }
  }
  if (!synthesis) {
    synthesis = deterministicSynthesis(dossier, brief);
    traceStep("DECIDE", "evidence-only", "No model synthesis was available.", { validation: "evidence-only-fallback" });
  }

  const synthesisFinal = synthesis;
  if (synthesisFinal.criticalQuestion && asksKnownQuestion(synthesisFinal.criticalQuestion.question, [...decision.knownFacts, brief])) {
    traceStep("DECIDE", "question-suppressed", "The proposed question was already answered by the user.", { validation: "known-fact-guard" });
    delete synthesisFinal.criticalQuestion;
  }
  if (!synthesisFinal.sources.length) synthesisFinal.sources = dossier.sources.slice(0, 10).map((item) => `${item.title} — ${item.url}`);
  if (!usedModel) {
    const fallback = resolveRole("principal", discoverModels());
    models.push({ provider: fallback.provider, model: fallback.model, role: "principal", degraded: true, note: "Model calls failed; evidence-only output." });
  }
  emit("RESPOND", synthesisFinal.recommendation.slice(0, 400));

  return {
    decision,
    synthesis: synthesisFinal,
    research: dossier,
    trace,
    models,
    steps: stepCount(trace),
    critiques: critiques.map((item) => ({
      verdict: item.verdict, issues: item.issues, independent: item.independent, note: item.note,
    })),
  };
}

function stepCount(trace: readonly TraceEntry[]): number {
  return trace.filter((item) => item.action === "reasoning").length;
}
