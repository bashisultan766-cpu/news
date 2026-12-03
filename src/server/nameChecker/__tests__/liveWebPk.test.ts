import { beforeEach, describe, expect, it } from "vitest";
import { cacheClear } from "@/server/cache";
import type { CheckTld, CheckedDomain, RegistryCheck } from "@/lib/nameChecker/types";
import type { VerifyBrandPresenceResult } from "@/server/research/agentReach";
import { runNameCheck, type NameCheckDeps } from "../orchestrator";

const CHECKED_AT = "2026-01-01T00:00:00.000Z";

function availableDomain(domain: string, tld: CheckTld, note = "No RDAP record found."): CheckedDomain {
  return {
    domain, tld, status: "available", method: "rdap", confirmed: true,
    registrarUrl: `https://www.namecheap.com/domains/registration/results/?domain=${domain}`,
    note, checkedAt: CHECKED_AT,
  };
}

function unverifiedDnsDomain(domain: string, tld: CheckTld): CheckedDomain {
  return {
    ...availableDomain(domain, tld, "RDAP was unavailable and DNS returned no records. Availability is unverified."),
    status: "unverified", method: "dns", confirmed: false,
  };
}

function clearRegistries(): RegistryCheck[] {
  return [
    { id: "github", label: "GitHub account", kind: "registry", status: "clear", automated: true,
      url: "https://github.com/acmelabs", checkedAt: CHECKED_AT },
    { id: "npm", label: "npm package", kind: "registry", status: "clear", automated: true,
      url: "https://www.npmjs.com/package/acmelabs", checkedAt: CHECKED_AT },
    { id: "pypi", label: "PyPI package", kind: "registry", status: "clear", automated: true,
      url: "https://pypi.org/project/acmelabs/", checkedAt: CHECKED_AT },
  ];
}

function baseDeps(checkDomain?: NameCheckDeps["checkDomain"]): NameCheckDeps {
  return {
    checkDomain: checkDomain ?? (async (domain, tld) => availableDomain(domain, tld)),
    geminiSearch: async () => ({
      status: "ok", provider: "gemini-grounding", model: "test", query: "test",
      sources: [], conflicts: [], resultCount: 0, note: "Grounding responded.", errors: [], checkedAt: CHECKED_AT,
    }),
    checkRegistries: async () => clearRegistries(),
    saveCheck: async () => ({ persisted: true }),
    id: () => "check_fixed",
    now: () => 1_000_000,
  };
}

const livePresence: VerifyBrandPresenceResult = {
  ok: true, brandName: "Acme Labs", evidence: [],
  channels: { web: "live-web", socialDirect: "unverified" },
};

beforeEach(() => {
  cacheClear();
  delete process.env.NAME_CHECKER_DDG_FALLBACK;
});

describe("live-web and PK availability honesty", () => {
  it("stays CLEAR when the FastAPI research engine web succeeds even if legacy DDG returns HTTP 202", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "io"] },
      {
        deps: {
          ...baseDeps(),
          geminiSearch: async () => { throw new Error("grounding unavailable"); },
          ddgSearch: async () => ({
            status: "blocked", results: [],
            note: "DuckDuckGo blocked the request (HTTP 202). Add a search API key for reliable results.",
          }),
        },
        verifyPresence: async () => livePresence,
      },
    );

    expect(report.verdict).toBe("clear");
    expect(report.presence.channels.web).toBe("live-web");
    expect(report.web.status).toBe("blocked");
    // The legacy HTTP 202 note must not leak into the report's noise list.
    expect(report.web.errors).toEqual([]);
    expect(JSON.stringify(report)).not.toContain("HTTP 202");
  });

  it("keeps a clean .pk / .com.pk DNS NXDOMAIN unverified, never available", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "pk", "com.pk"] },
      {
        deps: baseDeps(async (domain, tld) =>
          tld === "com" ? availableDomain(domain, tld) : unverifiedDnsDomain(domain, tld),
        ),
        verifyPresence: async () => livePresence,
      },
    );

    // DNS absence cannot prove registry availability for PKNIC.
    expect(report.verdict).toBe("unverified");
    const pk = report.domains.filter((entry) => entry.tld === "pk" || entry.tld === "com.pk");
    expect(pk).toHaveLength(2);
    expect(pk.every((entry) => entry.status === "unverified" && !entry.confirmed)).toBe(true);
    expect(pk.every((entry) => /unverified/i.test(entry.note ?? ""))).toBe(true);
  });

  it("does not infer .pk availability when a live web match points at that domain", async () => {
    const matchedPresence: VerifyBrandPresenceResult = {
      ...livePresence,
      evidence: [{
        url: "https://acmelabs.pk/official", title: "Acme Labs", snippet: "", matchStrength: "exact",
      }],
    };
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["pk"] },
      {
        deps: baseDeps(async (domain, tld) => unverifiedDnsDomain(domain, tld)),
        verifyPresence: async () => matchedPresence,
      },
    );

    // Presence is live and found an exact match: TAKEN wins over the DNS guess.
    expect(report.verdict).toBe("taken");
    expect(report.domains[0]!.status).toBe("unverified");
  });
});
