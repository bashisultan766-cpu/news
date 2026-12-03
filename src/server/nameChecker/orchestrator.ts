/**
 * Verification mini-agent orchestration.
 *
 * The three live stages run concurrently:
 *   - domains: TLDs through a shared RDAP throttle, with DNS fallback
 *   - web: Gemini + Google Search grounding, with keyless DuckDuckGo fallback
 *   - registries: GitHub, npm, PyPI plus honest social links
 *
 * Every stage catches its own failures and returns partial data. The verdict is
 * computed only after all stages settle, and incomplete coverage downgrades the
 * result to NEEDS VERIFICATION.
 */

import { randomUUID } from "node:crypto";
import { cacheGet, cacheKey, cacheSet } from "@/server/cache";
import { env, envFlag } from "@/server/env";
import { cacheRead, cacheWrite } from "@/server/research/cache";
import { mapBoundedSettled } from "@/server/research/concurrency";
import { textModel } from "@/server/brandingStudio/gemini";
import type { WebResult } from "@/server/nameChecker/webTypes";
import {
  domainTargets,
  normalizeTlds,
  searchQueries,
  validateName,
  type NameValidation,
} from "@/lib/nameChecker/normalize";
import { isSafeExternalUrl } from "@/lib/nameChecker/urls";
import { buildScreening, computeVerdict } from "@/lib/nameChecker/verdict";
import type {
  CheckStage,
  CheckTld,
  CheckedDomain,
  NameCheckEvent,
  NameCheckReport,
  NameCheckRequest,
  PresenceCheck,
  ProgressStage,
  RegistryCheck,
  WebCheck,
  WebCheckStatus,
  WebConflict,
} from "@/lib/nameChecker/types";
import { searchDuckDuckGo, type DdgSearchResult } from "./ddg";
import { lookupDns } from "./dns";
import {
  searchGeminiGrounding,
  suggestAlternativeNames,
  type GeminiSearchResult,
} from "./geminiSearch";
import { checkDomainViaRdap } from "./rdap";
import { checkRegistries, socialChecks } from "./registries";
import { saveCheck, type SaveResult } from "./store";
import { rdapThrottle } from "./throttle";
import {
  isNonBrandMediaUrl,
  verifyBrandPresence,
  type VerifyBrandPresenceResult,
} from "@/server/research/agentReach";

const CACHE_TTL_CLEAR = envTtl("NAME_CHECKER_CACHE_TTL_MS", 10 * 60 * 1000);
const CACHE_TTL_PARTIAL = Math.min(CACHE_TTL_CLEAR, 2 * 60 * 1000);
function envTtl(name: string, fallback: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

export class NameCheckInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NameCheckInputError";
  }
}

export type NameCheckDeps = {
  checkDomain?: (domain: string, tld: CheckTld) => Promise<CheckedDomain>;
  geminiSearch?: (name: string, slug: string) => Promise<GeminiSearchResult>;
  suggestNames?: (name: string) => Promise<string[]>;
  ddgSearch?: (query: string) => Promise<DdgSearchResult>;
  checkRegistries?: (
    slug: string,
    options: { includeSocial?: boolean },
  ) => Promise<RegistryCheck[]>;
  saveCheck?: (report: NameCheckReport) => Promise<SaveResult>;
  now?: () => number;
  id?: () => string;
};

export type RunOptions = {
  emit?: (event: NameCheckEvent) => void;
  deps?: NameCheckDeps;
  signal?: AbortSignal;
  /**
   * Optional brand-presence verifier (defaults to the FastAPI research engine `verifyBrandPresence`).
   * Tests must inject a mock so vitest never calls the live research engine.
   */
  verifyPresence?: (
    input: Parameters<typeof verifyBrandPresence>[0],
  ) => Promise<VerifyBrandPresenceResult>;
};

function defaultId(): string {
  return `check_${randomUUID()}`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function tokens(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  return ` ${haystack} `.includes(` ${phrase} `);
}

function dedupeResults(results: WebResult[]): WebResult[] {
  const seen = new Set<string>();
  const output: WebResult[] = [];
  for (const result of results) {
    let key = result.url.trim().toLowerCase();
    try {
      const url = new URL(result.url);
      url.hash = "";
      key = `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}`;
    } catch {
      /* keep the raw key */
    }
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(result);
  }
  return output;
}

function classifyConflicts(name: string, slug: string, results: WebResult[]): WebConflict[] {
  const nameTokens = tokens(name);
  const significant = nameTokens.split(" ").filter((token) => token.length > 2);
  const conflicts: WebConflict[] = [];

  for (const result of results) {
    if (!isSafeExternalUrl(result.url)) continue;
    // A song/video page is content, not a competing commercial brand.
    if (isNonBrandMediaUrl(result.url)) continue;
    const host = hostOf(result.url);
    const title = tokens(result.title);
    const snippet = tokens(result.snippet);
    const hostTokens = tokens(host);
    const exact =
      containsPhrase(title, nameTokens) ||
      containsPhrase(snippet, nameTokens) ||
      hostTokens.split(" ").includes(slug);
    const similar =
      !exact &&
      (significant.some((token) => containsPhrase(title, token) || containsPhrase(snippet, token)) ||
        hostTokens.split(" ").includes(slug));

    if (!exact && !similar) continue;
    conflicts.push({
      title: result.title,
      url: result.url,
      snippet: result.snippet,
      source: result.source,
      domain: host,
      kind: exact ? "exact" : "similar",
    });
  }

  return conflicts
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "exact" ? -1 : 1))
    .slice(0, 12);
}

function fallbackDomain(domain: string, tld: CheckTld, note: string): CheckedDomain {
  return {
    domain,
    tld,
    status: "unverified",
    method: "none",
    confirmed: false,
    registrarUrl: `https://www.namecheap.com/domains/registration/results/?domain=${encodeURIComponent(domain)}`,
    note,
    checkedAt: new Date().toISOString(),
  };
}

function emptyWeb(query: string, note: string, status: WebCheckStatus = "error"): WebCheck {
  return {
    status,
    provider: "",
    query,
    conflicts: [],
    resultCount: 0,
    note,
    errors: status === "error" ? [note] : [],
    checkedAt: new Date().toISOString(),
  };
}

/**
 * PKNIC exposes no public RDAP server. A clean DNS NXDOMAIN / ENOTFOUND is
 * NOT evidence of availability: a registered .pk domain may have no address
 * records. `.pk` / `.com.pk` therefore stay unverified unless RDAP or DNS
 * proves they are in use. This function was intentionally removed; see the
 * audit and `rdap.ts`.
 */

function emptyPresence(note: string, error?: string): PresenceCheck {
  return {
    ok: false,
    evidence: [],
    channels: { web: "unverified", socialDirect: "unverified" },
    note,
    ...(error ? { error } : {}),
    checkedAt: new Date().toISOString(),
  };
}

function toPresenceCheck(result: VerifyBrandPresenceResult): PresenceCheck {
  return {
    ok: result.ok,
    evidence: result.evidence.map((hit) => ({
      url: hit.url,
      title: hit.title,
      snippet: hit.snippet,
      matchStrength: hit.matchStrength,
    })),
    channels: {
      web: result.channels.web,
      socialDirect: "unverified",
    },
    ...(result.error ? { error: result.error } : {}),
    checkedAt: new Date().toISOString(),
  };
}

function stageTemplate(tlds: CheckTld[]): ProgressStage[] {
  return [
    {
      stage: "domains",
      status: "pending",
      completed: 0,
      total: tlds.length,
      message: `Waiting to check ${tlds.length} domains.`,
    },
    {
      stage: "web",
      status: "pending",
      completed: 0,
      total: 1,
      message: "Waiting to search the web.",
    },
    {
      stage: "registries",
      status: "pending",
      completed: 0,
      total: 3,
      message: "Waiting to check GitHub, npm and PyPI.",
    },
    {
      stage: "verdict",
      status: "pending",
      completed: 0,
      total: 1,
      message: "Waiting to analyze conflicts.",
    },
  ];
}

function readyFingerprint(ddgEnabled: boolean): string {
  return `gemini|ddg:${ddgEnabled ? "on" : "off"}`;
}

export async function runNameCheck(
  input: NameCheckRequest,
  options: RunOptions = {},
): Promise<NameCheckReport> {
  const validation: NameValidation = validateName(input.name);
  if (!validation.ok) throw new NameCheckInputError(validation.error);

  const { name, slug } = validation;
  const tlds = normalizeTlds(input.tlds);
  const includeSocial = input.includeSocial !== false;
  const deps = options.deps ?? {};
  // Injected dependencies mean a test or an explicit caller owns the lookup.
  // The cross-restart cache must never shortcut those injections.
  const persistentCacheEnabled = Object.keys(deps).length === 0 && input.force !== true;
  const signal = options.signal;
  const now = deps.now ?? (() => Date.now());
  const makeId = deps.id ?? defaultId;
  const startedAt = now();
  const emit = (event: NameCheckEvent): void => {
    try {
      options.emit?.(event);
    } catch {
      /* A disconnected stream must not break the check. */
    }
  };

  const fingerprint = readyFingerprint(envFlag("NAME_CHECKER_DDG_FALLBACK", true));
  const cacheId = cacheKey(
    "name-checker",
    // The display name affects search queries, conflicts and the summary. Two
    // names with the same slug must never share a cached report.
    name,
    slug,
    tlds.join(","),
    includeSocial ? "social" : "no-social",
    fingerprint,
  );

  if (input.force !== true) {
    const cached = cacheGet<NameCheckReport>(cacheId) ??
      (persistentCacheEnabled
        ? await cacheRead<NameCheckReport>("name-check", cacheId, CACHE_TTL_CLEAR).catch(() => null)
        : null);
    if (cached) {
      const report: NameCheckReport = { ...cached, cached: true };
      emit({ type: "report", report });
      emit({ type: "done", id: report.id });
      return report;
    }
  }

  const stages = stageTemplate(tlds);
  const updateStage = (stage: CheckStage, patch: Partial<ProgressStage>): void => {
    const index = stages.findIndex((entry) => entry.stage === stage);
    const current = index >= 0 ? stages[index] : undefined;
    if (!current) return;
    const next: ProgressStage = { ...current, ...patch };
    stages[index] = next;
    emit({ type: "stage", stage: next });
  };

  const targets = domainTargets(slug, tlds);
  const domainChecker =
    deps.checkDomain ??
    (async (domain: string, tld: CheckTld): Promise<CheckedDomain> => {
      if (signal?.aborted) return fallbackDomain(domain, tld, "The check was cancelled.");
      const rdap = await rdapThrottle.run(() => checkDomainViaRdap(domain, tld, { signal }));
      if (rdap.status !== "unverified") return rdap;

      const dns = await lookupDns(domain, { signal });
      if (dns.hasRecords) {
        return {
          ...rdap,
          status: "registered",
          method: "dns",
          confirmed: true,
          note: dns.note,
        };
      }
      return { ...rdap, method: "dns", note: dns.note };
    });

  const domainStage = async (): Promise<CheckedDomain[]> => {
    updateStage("domains", {
      status: "running",
      completed: 0,
      total: targets.length,
      message: `Checking ${targets.length} domains via RDAP…`,
    });

    const results: CheckedDomain[] = [];
    let completed = 0;

    await Promise.all(
      targets.map(async (domain, index) => {
        const tld = tlds[index];
        if (!tld || signal?.aborted) return;
        let check: CheckedDomain;
        try {
          check = await domainChecker(domain, tld);
        } catch {
          check = fallbackDomain(domain, tld, "The domain check failed unexpectedly.");
        }
        results.push(check);
        completed += 1;
        updateStage("domains", {
          completed,
          message: `Checked ${completed} of ${targets.length} domains…`,
        });
      }),
    );

    if (signal?.aborted) {
      updateStage("domains", {
        status: "skipped",
        completed: 0,
        message: "The check was cancelled.",
      });
      return results;
    }

    results.sort((a, b) => targets.indexOf(a.domain) - targets.indexOf(b.domain));
    const unverified = results.filter((entry) => entry.status === "unverified").length;
    updateStage("domains", {
      status: results.length > 0 && unverified === results.length ? "failed" : "done",
      completed: results.length,
      message:
        unverified === 0
          ? `All ${results.length} domains returned a live answer.`
          : `${results.length - unverified} of ${results.length} domains confirmed; ${unverified} unverified.`,
    });
    return results;
  };

  const webStage = async (): Promise<WebCheck> => {
    const queries = searchQueries(name);
    const queryLabel = queries.join(" | ");
    const useGemini = Boolean(deps.geminiSearch) || Boolean(env("GEMINI_API_KEY"));

    updateStage("web", {
      status: "running",
      completed: 0,
      total: 1,
      message: useGemini ? "Searching Google via Gemini…" : "Searching the web for existing brands…",
    });

    if (signal?.aborted) {
      updateStage("web", { status: "skipped", completed: 1, message: "The check was cancelled." });
      return emptyWeb(queryLabel, "The check was cancelled.", "error");
    }

    // Layer A: Gemini + Google Search grounding (primary when configured).
    if (useGemini) {
      const runner =
        deps.geminiSearch ??
        ((n: string, s: string) => searchGeminiGrounding(n, s, { signal }));
      const grounded = await runner(name, slug).catch((): GeminiSearchResult => ({
        status: "error",
        provider: "gemini-grounding",
        model: textModel(),
        query: queryLabel,
        sources: [],
        conflicts: [],
        resultCount: 0,
        note: "Gemini Search grounding failed. The name was not verified against live Google Search.",
        errors: ["Gemini search failed."],
        checkedAt: new Date().toISOString(),
      }));

      const ok = grounded.status === "ok";
      updateStage("web", {
        status: ok ? "done" : "failed",
        completed: 1,
        message: ok
          ? `Google Search grounding returned ${grounded.resultCount} source${grounded.resultCount === 1 ? "" : "s"}; ${grounded.conflicts.length} name match${grounded.conflicts.length === 1 ? "" : "es"} found.`
          : grounded.note,
      });

      if (ok) {
        return {
          status: grounded.status,
          provider: ok ? "gemini-grounding" : grounded.provider,
          query: grounded.query || queryLabel,
          conflicts: grounded.conflicts,
          sources: grounded.sources.map((s) => ({
            title: s.title,
            url: s.url,
            domain: s.domain,
            source: s.source,
            category: s.category,
          })),
          resultCount: grounded.resultCount,
          note: grounded.note,
          errors: grounded.errors,
          checkedAt: grounded.checkedAt,
        };
      }
      // A failed grounding call falls through to the keyless DuckDuckGo
      // fallback below; it is never presented as a successful verification.
    }

    const ddgEnabled = envFlag("NAME_CHECKER_DDG_FALLBACK", true);
    if (!ddgEnabled) {
      updateStage("web", {
        status: "skipped",
        completed: 1,
        message: "No search provider configured and the keyless fallback is disabled.",
      });
      return emptyWeb(
        queryLabel,
        "No web-search provider is configured and the keyless fallback is disabled.",
        "unconfigured",
      );
    }

    const ddg = deps.ddgSearch ?? ((query: string) => searchDuckDuckGo(query, { signal }));
    const settled = await mapBoundedSettled(queries.slice(0, 5), 5, async (query) => {
      if (!query || signal?.aborted) throw new Error("The check was cancelled.");
      return ddg(query);
    });
    const outcomes: DdgSearchResult[] = settled.map((outcome, index) =>
      outcome.status === "fulfilled"
        ? outcome.value
        : {
            status: "error" as const,
            results: [],
            note: signal?.aborted ? "The check was cancelled." : "Web search failed for this query.",
          },
    );

    const anyOk = outcomes.some((outcome) => outcome.status === "ok");
    const anyBlocked = outcomes.some((outcome) => outcome.status === "blocked");
    const results = dedupeResults(outcomes.flatMap((outcome) => outcome.results));
    const conflicts = classifyConflicts(name, slug, results);
    const status: WebCheckStatus = anyOk ? "ok" : anyBlocked ? "blocked" : "error";
    const note = anyOk
      ? "DuckDuckGo keyless fallback responded. For production reliability, configure a search API key."
      : anyBlocked
        ? "DuckDuckGo blocked the request with a CAPTCHA or rate limit. Add a search API key for reliable results."
        : "DuckDuckGo could not be reached. Add a search API key for reliable results.";

    updateStage("web", {
      status: anyOk ? "done" : "failed",
      completed: 1,
      message: anyOk
        ? `Fallback search returned ${results.length} results; ${conflicts.length} name matches found.`
        : note,
    });

    return {
      status,
      provider: anyOk ? "duckduckgo" : "",
      query: queryLabel,
      conflicts,
      sources: results.map((result) => ({
        title: result.title,
        url: result.url,
        domain: hostOf(result.url),
        source: result.source,
        category: "other" as const,
      })),
      resultCount: results.length,
      note,
      errors: anyOk ? [] : outcomes.map((outcome) => outcome.note),
      checkedAt: new Date().toISOString(),
    };
  };

  const registryStage = async (): Promise<RegistryCheck[]> => {
    if (signal?.aborted) {
      updateStage("registries", {
        status: "skipped",
        completed: 0,
        message: "The check was cancelled.",
      });
      return includeSocial ? socialChecks(slug) : [];
    }
    updateStage("registries", {
      status: "running",
      completed: 0,
      total: 3,
      message: "Checking GitHub, npm and PyPI…",
    });

    try {
      const checker = deps.checkRegistries ?? checkRegistries;
      const checks =
        deps.checkRegistries === undefined
          ? await checkRegistries(slug, { includeSocial }, { signal })
          : await checker(slug, { includeSocial });
      const automated = checks.filter((entry) => entry.automated);
      const definitive = automated.filter(
        (entry) => entry.status === "taken" || entry.status === "clear",
      ).length;
      updateStage("registries", {
        status: automated.length > 0 && definitive === automated.length ? "done" : "failed",
        completed: definitive,
        total: automated.length,
        message:
          definitive === automated.length
            ? "GitHub, npm and PyPI all returned a definitive answer."
            : `${definitive} of ${automated.length} registry checks completed; the rest are unverified.`,
      });
      return checks;
    } catch {
      const fallback = includeSocial ? socialChecks(slug) : [];
      updateStage("registries", {
        status: "failed",
        completed: 0,
        total: 3,
        message: "Registry checks failed. GitHub, npm and PyPI are unverified.",
      });
      return fallback;
    }
  };

  const presenceStage = async (): Promise<PresenceCheck> => {
    if (signal?.aborted) {
      return emptyPresence("The check was cancelled.", "cancelled");
    }
    const verify = options.verifyPresence ?? verifyBrandPresence;
    try {
      const result = await verify({ brandName: name, signal });
      // Never treat a failed/unavailable tool as live-web clear.
      if (!result || result.channels?.web !== "live-web") {
        return toPresenceCheck({
          ok: false,
          brandName: name,
          evidence: result?.evidence ?? [],
          channels: { web: "unverified", socialDirect: "unverified" },
          error: result?.error ?? "Live web presence search was unavailable or timed out.",
        });
      }
      return toPresenceCheck(result);
    } catch (error) {
      const message =
        error instanceof Error && error.name === "AbortError"
          ? "Live web presence search timed out."
          : "Live web presence search failed.";
      return emptyPresence(message, message);
    }
  };

  const [domainsOutcome, webOutcome, registriesOutcome, presenceOutcome] =
    await Promise.allSettled([domainStage(), webStage(), registryStage(), presenceStage()]);

  const domains = domainsOutcome.status === "fulfilled" ? domainsOutcome.value : [];
  const web =
    webOutcome.status === "fulfilled"
      ? webOutcome.value
      : emptyWeb(searchQueries(name).join(" | "), "Web search failed unexpectedly.");
  const registries =
    registriesOutcome.status === "fulfilled" ? registriesOutcome.value : [];
  const presence =
    presenceOutcome.status === "fulfilled"
      ? presenceOutcome.value
      : emptyPresence("Live web presence search failed unexpectedly.", "presence stage failed");

  // the FastAPI research engine is the authoritative live-web channel. When it succeeded, a
  // legacy DuckDuckGo CAPTCHA / HTTP 202 is fallback noise: it must not
  // downgrade coverage to "unverified" or leak provider errors into the report.
  const effectiveWeb: WebCheck =
    presence.channels.web === "live-web" && (web.status === "blocked" || web.status === "error")
      ? {
          ...web,
          errors: [],
          note: "Live web coverage was confirmed by the FastAPI research engine; the legacy search fallback was not required.",
        }
      : web;
  // Resolve PKNIC's missing RDAP from clean DNS only after every other live
  // stage has settled, so a web match can veto the availability inference.
  const effectiveDomains = domains;

  if (domainsOutcome.status === "rejected") {
    updateStage("domains", {
      status: "failed",
      message: "Domain checks failed unexpectedly.",
    });
  }
  if (webOutcome.status === "rejected") {
    updateStage("web", { status: "failed", message: "Web search failed unexpectedly." });
  }
  if (registriesOutcome.status === "rejected") {
    updateStage("registries", {
      status: "failed",
      message: "Registry checks failed unexpectedly.",
    });
  }

  updateStage("verdict", {
    status: "running",
    completed: 0,
    total: 1,
    message: "Analyzing conflicts…",
  });

  const result = computeVerdict({ name, domains: effectiveDomains, web: effectiveWeb, registries, presence });

  updateStage("verdict", {
    status: "done",
    completed: 1,
    message:
      result.verdict === "clear"
        ? "No conflicts found across the sources that responded."
        : result.verdict === "taken"
          ? "Conflicts found. Test a different name."
          : "No conflict found, but some checks could not be completed.",
  });

  let suggestions: string[] = [];
  if (result.verdict === "taken" && !signal?.aborted) {
    const suggest = deps.suggestNames ?? ((n: string) => suggestAlternativeNames(n, { signal }));
    suggestions = await suggest(name).catch(() => []);
  }

  const report: NameCheckReport = {
    id: makeId(),
    name,
    slug,
    verdict: result.verdict,
    summary: result.summary,
    reasons: result.reasons,
    domains: effectiveDomains,
    web: effectiveWeb,
    presence,
    registries,
    ...(suggestions.length > 0 ? { suggestions } : {}),
    coverage: result.coverage,
    screening: buildScreening({
      name, domains: effectiveDomains, web: effectiveWeb, registries, presence,
      verdict: result.verdict, checkedAt: new Date().toISOString(),
    }),
    stages: stages.map((stage) => ({ ...stage })),
    checkedAt: new Date().toISOString(),
    durationMs: Math.max(0, now() - startedAt),
    cached: false,
    persisted: false,
  };

  // A cancelled check must not consume history space or seed the cache with a
  // report built from partially aborted stages.
  if (signal?.aborted) {
    report.persisted = false;
    emit({ type: "error", message: "The name check was cancelled." });
    return report;
  }

  const saver = deps.saveCheck ?? saveCheck;
  try {
    const saved = await saver(report);
    report.persisted = saved.persisted;
  } catch {
    report.persisted = false;
  }

  cacheSet(
    cacheId,
    report,
    report.verdict === "clear" ? CACHE_TTL_CLEAR : CACHE_TTL_PARTIAL,
  );
  if (persistentCacheEnabled) await cacheWrite("name-check", cacheId, report).catch(() => undefined);

  emit({ type: "report", report });
  emit({ type: "done", id: report.id });
  return report;
}

export { NameCheckInputError as NameCheckError };
