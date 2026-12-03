import { describe, expect, it } from "vitest";
import {
  CHECK_TLDS,
  TRADEMARK_CAVEAT,
  computeCoverage,
  computeVerdict,
  domainTargets,
  isSafeExternalUrl,
  nameToSlug,
  normalizeName,
  normalizeTlds,
  searchQueries,
  validateName,
} from "@/lib/nameChecker";
import type {
  CheckTld,
  CheckedDomain,
  PresenceCheck,
  RegistryCheck,
  WebCheck,
  WebConflict,
} from "@/lib/nameChecker/types";

function domain(
  tld: CheckTld,
  status: CheckedDomain["status"] = "available",
): CheckedDomain {
  return {
    domain: `acme.${tld}`,
    tld,
    status,
    method: status === "unverified" ? "dns" : "rdap",
    confirmed: status !== "unverified",
    registrarUrl: `https://example.test/${tld}`,
    checkedAt: "2026-01-01T00:00:00.000Z",
  };
}

function allDomains(status: CheckedDomain["status"] = "available"): CheckedDomain[] {
  return CHECK_TLDS.map((tld) => domain(tld, status));
}

function web(
  status: WebCheck["status"],
  conflicts: WebConflict[] = [],
): WebCheck {
  return {
    status,
    provider: status === "ok" ? "test" : "",
    query: '"Acme"',
    conflicts,
    resultCount: conflicts.length,
    note: "Test search.",
    errors: [],
    checkedAt: "2026-01-01T00:00:00.000Z",
  };
}

function presence(
  channel: PresenceCheck["channels"]["web"] = "live-web",
  evidence: PresenceCheck["evidence"] = [],
): PresenceCheck {
  return {
    ok: channel === "live-web",
    evidence,
    channels: { web: channel, socialDirect: "unverified" },
    checkedAt: "2026-01-01T00:00:00.000Z",
  };
}

function registry(
  id: string,
  status: RegistryCheck["status"],
  automated = true,
): RegistryCheck {
  return {
    id,
    label: id,
    kind: automated ? "registry" : "social",
    status,
    automated,
    url: `https://example.test/${id}`,
    checkedAt: "2026-01-01T00:00:00.000Z",
  };
}

function registries(): RegistryCheck[] {
  return [registry("github", "clear"), registry("npm", "clear"), registry("pypi", "clear")];
}

function conflict(kind: WebConflict["kind"]): WebConflict {
  return {
    title: "Acme",
    url: "https://acme.example",
    snippet: "Acme builds things.",
    source: "test",
    domain: "acme.example",
    kind,
  };
}

describe("name normalisation", () => {
  it("collapses whitespace and keeps the chosen casing", () => {
    expect(normalizeName("  Acme   Labs ")).toBe("Acme Labs");
  });

  it("builds a compact DNS-safe slug", () => {
    expect(nameToSlug("Acme Labs")).toBe("acmelabs");
    expect(nameToSlug("Café & Co.")).toBe("cafeandco");
    expect(nameToSlug("  ")).toBe("");
  });

  it("rejects names that are too short, empty or contain unsafe characters", () => {
    expect(validateName("A").ok).toBe(false);
    expect(validateName("!!").ok).toBe(false);
    expect(validateName("Acme<script>").ok).toBe(false);
    expect(validateName("Acme / Labs").ok).toBe(false);
  });

  it("accepts letters, numbers and common brand punctuation", () => {
    const result = validateName("Café & Co.");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.slug).toBe("cafeandco");
  });

  it("keeps only supported TLDs including .pk and .com.pk", () => {
    expect(normalizeTlds(["com", ".IO", "bad", "com", "pk", "com.pk"])).toEqual([
      "com",
      "io",
      "pk",
      "com.pk",
    ]);
    expect(normalizeTlds([])).toEqual([...CHECK_TLDS]);
    expect(domainTargets("acme", ["com", "pk", "com.pk"])).toEqual([
      "acme.com",
      "acme.pk",
      "acme.com.pk",
    ]);
  });

  it("builds human-like search queries", () => {
    const queries = searchQueries("Acme Labs");
    expect(queries[0]).toBe('"Acme Labs"');
    expect(queries[1]).toContain("brand");
  });
});

describe("verdict precedence", () => {
  it("is taken when any domain is registered", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains().map((entry) =>
        entry.tld === "com" ? { ...entry, status: "registered" as const } : entry,
      ),
      web: web("ok"),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("taken");
    expect(result.summary).toContain("acme.com");
    expect(result.summary).toMatch(/different name/i);
  });

  it("is taken when any domain is reserved", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains().map((entry) =>
        entry.tld === "io" ? { ...entry, status: "reserved" as const } : entry,
      ),
      web: web("ok"),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("taken");
  });

  it("is taken on an exact live web conflict", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok", [conflict("exact")]),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("taken");
    expect(result.summary).toMatch(/already using/i);
  });

  it("is taken on strong exact presence evidence with proof URLs", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok"),
      presence: presence("live-web", [
        {
          url: "https://acme.example",
          title: "Acme",
          snippet: "Acme brand",
          matchStrength: "exact",
        },
      ]),
      registries: registries(),
    });
    expect(result.verdict).toBe("taken");
    expect(result.summary).toMatch(/proof URLs|exact/i);
  });

  it("does not treat a similar-only match as a conflict", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok", [conflict("similar")]),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("clear");
  });

  it("is taken when a package or account exists", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok"),
      presence: presence(),
      registries: [registry("npm", "taken"), registry("github", "clear")],
    });
    expect(result.verdict).toBe("taken");
    expect(result.summary).toContain("npm");
  });

  it("is clear only when every live source responded with no conflict", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok"),
      presence: presence(),
      registries: [...registries(), registry("instagram", "manual", false)],
    });
    expect(result.verdict).toBe("clear");
    expect(result.coverage.complete).toBe(true);
    expect(result.summary).toContain(TRADEMARK_CAVEAT);
  });

  it("is unverified when a domain could not be confirmed", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains().map((entry) =>
        entry.tld === "dev" ? { ...entry, status: "unverified" as const } : entry,
      ),
      web: web("ok"),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("unverified");
    expect(result.summary).toMatch(/1 of \d+ domain/i);
  });

  it("is unverified when live presence search is unavailable", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: allDomains(),
      web: web("ok"),
      presence: presence("unverified"),
      registries: registries(),
    });
    expect(result.verdict).toBe("unverified");
    expect(result.coverage.webResponded).toBe(false);
  });

  it("never marks clear with zero domains checked", () => {
    const result = computeVerdict({
      name: "Acme",
      domains: [],
      web: web("ok"),
      presence: presence(),
      registries: registries(),
    });
    expect(result.verdict).toBe("unverified");
    expect(result.coverage.complete).toBe(false);
  });

  it("computes coverage from definitive answers only", () => {
    const coverage = computeCoverage({
      name: "Acme",
      domains: allDomains().map((entry) =>
        entry.tld === "app" ? { ...entry, status: "unverified" as const } : entry,
      ),
      web: web("ok"),
      presence: presence(),
      registries: registries(),
    });
    expect(coverage.domainsDefinitive).toBe(CHECK_TLDS.length - 1);
    expect(coverage.domainsTotal).toBe(CHECK_TLDS.length);
    expect(coverage.complete).toBe(false);
  });
});

describe("external URL safety", () => {
  it("accepts ordinary public http(s) links", () => {
    expect(isSafeExternalUrl("https://acme.example/about")).toBe(true);
    expect(isSafeExternalUrl("http://example.org")).toBe(true);
  });

  it("rejects non-http schemes, loopback, private and link-local hosts", () => {
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalUrl("data:text/html,hello")).toBe(false);
    expect(isSafeExternalUrl("http://localhost:3000/admin")).toBe(false);
    expect(isSafeExternalUrl("http://127.0.0.1/")).toBe(false);
    expect(isSafeExternalUrl("http://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeExternalUrl("http://192.168.1.1/")).toBe(false);
    expect(isSafeExternalUrl("http://[::1]/")).toBe(false);
    expect(isSafeExternalUrl("not a url")).toBe(false);
  });
});
