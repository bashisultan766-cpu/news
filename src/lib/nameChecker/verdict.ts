/**
 * Pure verdict engine.
 *
 * Precedence is intentionally conservative (3-state honesty):
 *   1. registered/reserved domain              -> TAKEN
 *   2. exact live web conflict with proof URL  -> TAKEN
 *   3. strong exact presence evidence + URLs   -> TAKEN
 *   4. exact package/account                   -> TAKEN
 *   5. incomplete coverage / tool failure      -> UNVERIFIED
 *   6. only then                               -> CLEAR
 *      (live DNS/RDAP + live web search, with IPO Pakistan / USPTO caveat)
 *
 * "Clear" never means legal clearance and never means every possible name
 * variant is free. It means every source we could actually reach responded and
 * none reported a conflict.
 */

import type {
  CheckCoverage,
  CheckVerdict,
  CheckedDomain,
  NameCheckReport,
  PresenceCheck,
  RegistryCheck,
  WebCheck,
  NameScreening,
  ScreeningStatus,
} from "./types";

export const TRADEMARK_CAVEAT =
  "Trademark clearance is not included and varies by jurisdiction — verify with the relevant registry (for example IPO Pakistan, USPTO or EUIPO) before committing.";

export type VerdictInput = {
  name: string;
  domains: CheckedDomain[];
  web: WebCheck;
  registries: RegistryCheck[];
  presence: PresenceCheck;
};

export type VerdictResult = {
  verdict: CheckVerdict;
  summary: string;
  reasons: string[];
  coverage: CheckCoverage;
};

function quote(name: string): string {
  return `“${name}”`;
}

function listDomains(domains: CheckedDomain[]): string {
  return domains.map((entry) => entry.domain).join(", ");
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}

/**
 * Live-web coverage is authoritative ONLY when the FastAPI research engine succeeded. A legacy
 * DuckDuckGo CAPTCHA / HTTP 202 is fallback noise and can never downgrade this
 * signal to "unverified" — nor fabricate a "clear" when presence is missing.
 */
function liveWebCovered(presence: PresenceCheck): boolean {
  return presence.channels.web === "live-web";
}

function exactPresenceHits(presence: PresenceCheck) {
  return presence.evidence.filter(
    (hit) => hit.matchStrength === "exact" && typeof hit.url === "string" && hit.url.length > 0,
  );
}

/**
 * Translate a check report into the five honest screening states. CLEAR means
 * only that reachable automated sources returned no conflict — never ownership.
 */
export function buildScreening(input: VerdictInput & {
  verdict: CheckVerdict; checkedAt: string;
}): NameScreening {
  const sources = [
    ...input.domains.map((domain) => ({
      kind: "domain", label: domain.domain, status: domain.status,
      source: domain.method || "RDAP/DNS", checkedAt: domain.checkedAt,
    })),
    {
      kind: "web", label: "live web / brand presence",
      status: input.web.status, source: input.web.query || "research engine",
      checkedAt: input.presence.checkedAt ?? input.checkedAt,
    },
    ...input.registries.map((registry) => ({
      kind: registry.kind, label: registry.label, status: registry.status,
      source: registry.url, checkedAt: registry.checkedAt,
    })),
  ];
  const coverage = computeCoverage(input);
  let status: ScreeningStatus;
  if (input.verdict === "unverified" || !coverage.complete) status = "UNVERIFIED";
  else if (input.verdict === "taken" && input.domains.some((domain) => domain.status === "registered" || domain.status === "reserved")) status = "TAKEN";
  else if (input.verdict === "taken") status = "CONFLICT";
  else if (input.registries.some((registry) => registry.status === "manual" || registry.status === "unknown")) status = "MANUAL REVIEW";
  else status = "CLEAR";
  return {
    status,
    disclaimer: `${TRADEMARK_CAVEAT} Automated screening cannot guarantee trademark ownership, handle availability or legal clearance.`,
    checkedAt: input.checkedAt,
    sources,
  };
}

export function computeCoverage(input: VerdictInput): CheckCoverage {
  const domainsTotal = input.domains.length;
  const domainsDefinitive = input.domains.filter((entry) => entry.status !== "unverified").length;
  const automated = input.registries.filter((entry) => entry.automated);
  const registriesDefinitive = automated.filter(
    (entry) => entry.status === "taken" || entry.status === "clear",
  ).length;
  // Live web honesty comes from the FastAPI research engine presence; Gemini/DDG alone never clears a name.
  const webResponded = liveWebCovered(input.presence);

  return {
    domainsTotal,
    domainsDefinitive,
    webResponded,
    registriesTotal: automated.length,
    registriesDefinitive,
    complete:
      domainsTotal > 0 &&
      domainsDefinitive === domainsTotal &&
      webResponded &&
      registriesDefinitive === automated.length,
  };
}

export function computeVerdict(input: VerdictInput): VerdictResult {
  const coverage = computeCoverage(input);
  const takenDomains = input.domains.filter(
    (entry) => entry.status === "registered" || entry.status === "reserved",
  );
  const exactConflicts = input.web.conflicts.filter(
    (entry) => entry.kind === "exact" && typeof entry.url === "string" && entry.url.length > 0,
  );
  const exactPresence = exactPresenceHits(input.presence);
  const takenRegistries = input.registries.filter(
    (entry) => entry.automated && entry.status === "taken",
  );
  const reasons: string[] = [];

  if (takenDomains.length > 0) {
    const domains = listDomains(takenDomains);
    reasons.push(`${domains} ${plural(takenDomains.length, "is", "are")} registered or reserved.`);
    return {
      verdict: "taken",
      summary: `${domains} ${plural(takenDomains.length, "is", "are")} already registered or reserved. Treat ${quote(
        input.name,
      )} as in use until those registrations are verified as abandoned, and test a different name.`,
      reasons,
      coverage,
    };
  }

  if (input.web.status === "ok" && exactConflicts.length > 0) {
    reasons.push(
      `Live search found ${exactConflicts.length} exact-name ${plural(
        exactConflicts.length,
        "result",
      )} using the name.`,
    );
    return {
      verdict: "taken",
      summary: `Live search found ${exactConflicts.length} ${plural(
        exactConflicts.length,
        "website or brand",
      )} already using ${quote(input.name)}. Review the sources below, then test a different name.`,
      reasons,
      coverage,
    };
  }

  if (liveWebCovered(input.presence) && exactPresence.length > 0) {
    reasons.push(
      `Live web presence found ${exactPresence.length} exact-name ${plural(
        exactPresence.length,
        "match",
        "matches",
      )} with proof URLs.`,
    );
    return {
      verdict: "taken",
      summary: `Live web presence found ${exactPresence.length} exact ${plural(
        exactPresence.length,
        "match",
        "matches",
      )} for ${quote(input.name)}. Review the proof URLs below, then test a different name.`,
      reasons,
      coverage,
    };
  }

  if (takenRegistries.length > 0) {
    const names = takenRegistries.map((entry) => entry.label).join(", ");
    reasons.push(`Existing ${plural(takenRegistries.length, "account or package")}: ${names}.`);
    return {
      verdict: "taken",
      summary: `The name already exists as ${names}. Clear those conflicts or test a different name.`,
      reasons,
      coverage,
    };
  }

  if (!coverage.complete) {
    const gaps: string[] = [];
    if (coverage.domainsDefinitive < coverage.domainsTotal) {
      gaps.push(
        `${coverage.domainsTotal - coverage.domainsDefinitive} of ${coverage.domainsTotal} domain ${plural(
          coverage.domainsTotal,
          "check",
        )} could not be confirmed`,
      );
    }
    if (!coverage.webResponded) {
      gaps.push(
        input.presence.error
          ? `Live web presence check failed (${input.presence.error})`
          : "Live web presence search was unavailable or timed out",
      );
    }
    if (coverage.registriesDefinitive < coverage.registriesTotal) {
      gaps.push(
        `${coverage.registriesTotal - coverage.registriesDefinitive} registry ${plural(
          coverage.registriesTotal,
          "check",
        )} could not be completed`,
      );
    }

    reasons.push(...gaps);
    return {
      verdict: "unverified",
      summary: `No conflict was found, but coverage is incomplete: ${gaps.join(
        "; ",
      )}. Verify the gaps manually before relying on ${quote(input.name)}.`,
      reasons,
      coverage,
    };
  }

  const registryLabels = input.registries
    .filter((entry) => entry.automated)
    .map((entry) => entry.label)
    .join(", ");

  reasons.push(
    `All ${coverage.domainsTotal} domain checks returned live answers with no registered or reserved match.`,
  );
  reasons.push("Live web presence search responded with no exact-name conflict.");
  if (registryLabels) {
    reasons.push(`${registryLabels} returned no exact match.`);
  }
  // Partial media mentions (songs, videos, lyrics) are content, not commerce.
  const mediaMentions = input.presence.evidence.filter((hit) => hit.matchStrength === "partial");
  const mediaNote = mediaMentions.length
    ? " Unrelated media/content results mentioned the name; they are not commercial brand conflicts."
    : "";
  if (mediaMentions.length) reasons.push(mediaNote.trim());
  reasons.push(TRADEMARK_CAVEAT);

  return {
    verdict: "clear",
    summary: `No conflicts were found across ${coverage.domainsTotal} checked domains and live web presence${
      registryLabels ? `, and ${registryLabels} returned no exact match` : ""
    }. ${TRADEMARK_CAVEAT}${mediaNote}`,
    reasons,
    coverage,
  };
}

/** Convenience wrapper for callers that already have a partial report. */
export function verdictForReport(
  report: Pick<NameCheckReport, "name" | "domains" | "web" | "registries" | "presence">,
): VerdictResult {
  return computeVerdict({
    name: report.name,
    domains: report.domains,
    web: report.web,
    registries: report.registries,
    presence: report.presence,
  });
}
