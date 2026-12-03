import { beforeEach, describe, expect, it, vi } from "vitest";
import { cacheClear } from "@/server/cache";
import type { WebResult } from "@/server/nameChecker/webTypes";
import type { WebConflict } from "@/lib/nameChecker/types";
import type { GeminiSearchResult } from "@/server/nameChecker/geminiSearch";
import type {
  CheckTld,
  CheckedDomain,
  NameCheckEvent,
  NameCheckReport,
  RegistryCheck,
} from "@/lib/nameChecker/types";
import type { VerifyBrandPresenceResult } from "@/server/research/agentReach";
import { NameCheckInputError, runNameCheck, type NameCheckDeps, type RunOptions } from "../orchestrator";

const CHECKED_AT = "2026-01-01T00:00:00.000Z";

/** Mocked presence — never calls the live research engine. */
function livePresence(
  overrides: Partial<VerifyBrandPresenceResult> = {},
): VerifyBrandPresenceResult {
  return {
    ok: true,
    brandName: "Acme Labs",
    evidence: [],
    channels: { web: "live-web", socialDirect: "unverified" },
    ...overrides,
  };
}

function unverifiedPresence(
  error = "Live web presence search was unavailable or timed out.",
): VerifyBrandPresenceResult {
  return {
    ok: false,
    brandName: "Acme Labs",
    evidence: [],
    channels: { web: "unverified", socialDirect: "unverified" },
    error,
  };
}

function availableDomain(domain: string, tld: CheckTld): CheckedDomain {
  return {
    domain,
    tld,
    status: "available",
    method: "rdap",
    confirmed: true,
    registrarUrl: `https://www.namecheap.com/domains/registration/results/?domain=${domain}`,
    note: "No RDAP record found.",
    checkedAt: CHECKED_AT,
  };
}

function registeredDomain(domain: string, tld: CheckTld): CheckedDomain {
  return {
    ...availableDomain(domain, tld),
    status: "registered",
    registrar: "Example Registrar",
    note: "Registered according to RDAP.",
  };
}

function clearRegistries(): RegistryCheck[] {
  return [
    {
      id: "github",
      label: "GitHub account",
      kind: "registry",
      status: "clear",
      automated: true,
      url: "https://github.com/acmelabs",
      detail: "No GitHub user or organisation with this slug.",
      checkedAt: CHECKED_AT,
    },
    {
      id: "npm",
      label: "npm package",
      kind: "registry",
      status: "clear",
      automated: true,
      url: "https://www.npmjs.com/package/acmelabs",
      detail: "No package with this exact name.",
      checkedAt: CHECKED_AT,
    },
    {
      id: "pypi",
      label: "PyPI package",
      kind: "registry",
      status: "clear",
      automated: true,
      url: "https://pypi.org/project/acmelabs/",
      detail: "No package with this exact name.",
      checkedAt: CHECKED_AT,
    },
    {
      id: "instagram",
      label: "Instagram",
      kind: "social",
      status: "manual",
      automated: false,
      url: "https://www.instagram.com/acmelabs/",
      detail: "No public availability API; open the profile to verify.",
      checkedAt: CHECKED_AT,
    },
  ];
}

function webResult(title: string, url: string, snippet = ""): WebResult {
  return { title, url, snippet, source: "stub" };
}

function groundedResult(conflicts: WebConflict[] = []): GeminiSearchResult {
  return {
    status: "ok",
    provider: "gemini-grounding",
    model: "test-model",
    query: "test",
    sources: conflicts.map((conflict) => ({
      title: conflict.title,
      url: conflict.url,
      domain: conflict.domain,
      source: "gemini-grounding" as const,
      category: "other" as const,
    })),
    conflicts,
    resultCount: conflicts.length,
    note: "Grounding responded.",
    errors: [],
    checkedAt: CHECKED_AT,
  };
}

function baseDeps(overrides: Partial<NameCheckDeps> = {}): NameCheckDeps {
  return {
    checkDomain: async (domain, tld) => availableDomain(domain, tld),
    geminiSearch: async () => groundedResult(),
    checkRegistries: async () => clearRegistries(),
    saveCheck: async () => ({ persisted: true }),
    id: () => "check_fixed",
    now: () => 1_000_000,
    ...overrides,
  };
}

function runOpts(
  deps: NameCheckDeps,
  extras: Partial<RunOptions> = {},
): RunOptions {
  return {
    deps,
    // Always inject a mock so vitest never calls the live research engine.
    verifyPresence: async () => livePresence(),
    ...extras,
  };
}

function collectEvents(): { events: NameCheckEvent[]; emit: (event: NameCheckEvent) => void } {
  const events: NameCheckEvent[] = [];
  return { events, emit: (event) => events.push(event) };
}

beforeEach(() => {
  cacheClear();
  delete process.env.NAME_CHECKER_DDG_FALLBACK;
});

describe("runNameCheck orchestration", () => {
  it("returns CLEAR only when every source responded without a conflict", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "io"] },
      runOpts(baseDeps()),
    );

    expect(report.verdict).toBe("clear");
    expect(report.slug).toBe("acmelabs");
    expect(report.domains.map((entry) => entry.domain)).toEqual([
      "acmelabs.com",
      "acmelabs.io",
    ]);
    expect(report.coverage.complete).toBe(true);
    expect(report.presence.channels.web).toBe("live-web");
    expect(report.summary).toMatch(/IPO Pakistan|USPTO/i);
    expect(report.persisted).toBe(true);
  });

  it("reports a registered domain as TAKEN", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "io"] },
      runOpts(
        baseDeps({
          checkDomain: async (domain, tld) =>
            domain === "acmelabs.com"
              ? registeredDomain(domain, tld)
              : availableDomain(domain, tld),
        }),
      ),
    );

    expect(report.verdict).toBe("taken");
    expect(report.summary).toContain("acmelabs.com");
    expect(report.reasons[0]).toContain("registered or reserved");
  });

  it("treats an exact live web conflict as TAKEN", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          geminiSearch: async () =>
            groundedResult([
              {
                title: "Acme Labs — official site",
                url: "https://acme-labs.example",
                snippet: "",
                source: "stub",
                domain: "acme-labs.example",
                kind: "exact",
              },
            ]),
        }),
      ),
    );

    expect(report.verdict).toBe("taken");
    expect(report.web.conflicts.some((entry) => entry.kind === "exact")).toBe(true);
    expect(report.summary).toContain("already using");
  });

  it("treats an exact package/account as TAKEN", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          checkRegistries: async () => {
            const checks = clearRegistries();
            return checks.map((entry) =>
              entry.id === "github" ? { ...entry, status: "taken" as const } : entry,
            );
          },
        }),
      ),
    );

    expect(report.verdict).toBe("taken");
    expect(report.summary).toContain("GitHub account");
  });

  it("stays CLEAR when Gemini/DDG is blocked but live presence found no conflict", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          geminiSearch: async () => {
            throw new Error("grounding unavailable");
          },
          ddgSearch: async () => ({
            status: "blocked",
            results: [],
            note: "CAPTCHA",
          }),
        }),
      ),
    );

    // Agent-reach presence is the authoritative live-web channel for clear/unverified.
    expect(report.web.status).toBe("blocked");
    expect(report.presence.channels.web).toBe("live-web");
    expect(report.verdict).toBe("clear");
  });

  it("uses a successful DuckDuckGo fallback when no search provider is configured", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          geminiSearch: async () => {
            throw new Error("grounding unavailable");
          },
          ddgSearch: async () => ({
            status: "ok",
            results: [webResult("Acme Labs", "https://acme-labs.example")],
            note: "Fallback responded.",
          }),
        }),
      ),
    );

    expect(report.web.status).toBe("ok");
    expect(report.web.provider).toBe("duckduckgo");
    expect(report.verdict).toBe("taken");
  });

  it("reports the fallback as unconfigured when it is disabled", async () => {
    process.env.NAME_CHECKER_DDG_FALLBACK = "0";
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          geminiSearch: async () => {
            throw new Error("grounding unavailable");
          },
          ddgSearch: async () => {
            throw new Error("should not be called");
          },
        }),
      ),
    );

    expect(report.web.status).toBe("unconfigured");
    expect(report.presence.channels.web).toBe("live-web");
    expect(report.verdict).toBe("clear");
  });

  it("emits stage progress, a report and a done event", async () => {
    const { events, emit } = collectEvents();
    await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "io"] },
      runOpts(baseDeps(), { emit }),
    );

    const stages = events.filter((event) => event.type === "stage");
    expect(stages.length).toBeGreaterThan(0);
    expect(stages.some((event) => event.type === "stage" && event.stage.stage === "domains")).toBe(
      true,
    );
    expect(
      stages.some(
        (event) =>
          event.type === "stage" &&
          event.stage.stage === "domains" &&
          event.stage.status === "done",
      ),
    ).toBe(true);
    expect(events.some((event) => event.type === "report")).toBe(true);
    expect(events.at(-1)).toEqual({ type: "done", id: "check_fixed" });
  });

  it("serves a cached report without re-running the stages", async () => {
    const { events, emit } = collectEvents();
    const deps = baseDeps();

    const first = await runNameCheck({ name: "Zephyr Quill", tlds: ["com"] }, runOpts(deps));
    expect(first.cached).toBe(false);

    const second = await runNameCheck(
      { name: "Zephyr Quill", tlds: ["com"] },
      runOpts(deps, { emit }),
    );

    expect(second.cached).toBe(true);
    expect(second.id).toBe(first.id);
    expect(events.filter((event) => event.type === "stage")).toHaveLength(0);
    expect(events.map((event) => event.type)).toEqual(["report", "done"]);
  });

  it("bypasses the cache when force is true", async () => {
    const deps = baseDeps();
    await runNameCheck({ name: "Zephyr Quill", tlds: ["com"] }, runOpts(deps));
    const forced = await runNameCheck(
      { name: "Zephyr Quill", tlds: ["com"], force: true },
      runOpts(deps),
    );

    expect(forced.cached).toBe(false);
  });

  it("rejects invalid names before any network work", async () => {
    let called = false;
    const deps = baseDeps({
      checkDomain: async () => {
        called = true;
        throw new Error("should not run");
      },
    });

    await expect(runNameCheck({ name: "a" }, runOpts(deps))).rejects.toBeInstanceOf(
      NameCheckInputError,
    );
    expect(called).toBe(false);
  });

  it("marks persistence false when the history write fails", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          saveCheck: async () => ({ persisted: false }),
        }),
      ),
    );

    expect(report.persisted).toBe(false);
  });

  it("does not share a cached report between names with the same slug", async () => {
    const first = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(baseDeps()),
    );
    const second = await runNameCheck(
      { name: "Acme-Labs", tlds: ["com"] },
      runOpts(baseDeps()),
    );

    expect(first.slug).toBe(second.slug);
    expect(second.cached).toBe(false);
    expect(second.name).toBe("Acme-Labs");
    expect(second.id).toBe("check_fixed");
  });

  it("stops work and skips persistence when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const saveCheck = vi.fn(async () => ({ persisted: true }));
    const report = await runNameCheck(
      { name: "Aborted Name", tlds: ["com", "io"] },
      runOpts(baseDeps({ saveCheck }), { signal: controller.signal }),
    );

    expect(saveCheck).not.toHaveBeenCalled();
    expect(report.persisted).toBe(false);
    expect(report.cached).toBe(false);
    expect(report.domains).toHaveLength(0);
    expect(report.web.status).toBe("error");
    expect(report.presence.channels.web).toBe("unverified");
    expect(report.stages.some((stage) => stage.status === "skipped")).toBe(true);
  });

  it("still returns a report when a stage throws unexpectedly", async () => {
    const report: NameCheckReport = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(
        baseDeps({
          checkDomain: async () => {
            throw new Error("boom");
          },
          geminiSearch: async () => {
            throw new Error("grounding boom");
          },
          ddgSearch: async () => ({ status: "error", results: [], note: "unavailable" }),
        }),
      ),
    );

    expect(report.domains).toHaveLength(1);
    expect(report.domains[0]?.status).toBe("unverified");
    expect(report.web.status).toBe("error");
    expect(report.verdict).toBe("unverified");
  });

  it("checks .pk and .com.pk with paired TLDs", async () => {
    const seen: string[] = [];
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["pk", "com.pk"] },
      runOpts(
        baseDeps({
          checkDomain: async (domain, tld) => {
            seen.push(`${domain}|${tld}`);
            return availableDomain(domain, tld);
          },
        }),
      ),
    );

    expect(seen).toEqual(["acmelabs.pk|pk", "acmelabs.com.pk|com.pk"]);
    expect(report.domains.map((entry) => entry.domain)).toEqual([
      "acmelabs.pk",
      "acmelabs.com.pk",
    ]);
    expect(report.verdict).toBe("clear");
  });
});

describe("runNameCheck presence honesty (mocked the FastAPI research engine)", () => {
  it("marks TAKEN when presence returns strong exact matches with proof URLs", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(baseDeps(), {
        verifyPresence: async () =>
          livePresence({
            evidence: [
              {
                url: "https://acmelabs.example",
                title: "Acme Labs Official",
                snippet: "Welcome to Acme Labs",
                matchStrength: "exact",
              },
            ],
          }),
      }),
    );

    expect(report.verdict).toBe("taken");
    expect(report.presence.channels).toEqual({
      web: "live-web",
      socialDirect: "unverified",
    });
    expect(report.presence.evidence[0]).toMatchObject({
      url: "https://acmelabs.example",
      title: "Acme Labs Official",
      matchStrength: "exact",
    });
  });

  it("marks CLEAR when DNS/RDAP and live presence succeed with no conflict", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com", "pk"] },
      runOpts(baseDeps(), {
        verifyPresence: async () => livePresence({ evidence: [] }),
      }),
    );

    expect(report.verdict).toBe("clear");
    expect(report.presence.channels.web).toBe("live-web");
    expect(report.presence.evidence).toEqual([]);
    expect(report.summary).toMatch(/IPO Pakistan/i);
    expect(report.summary).toMatch(/USPTO/i);
  });

  it("marks UNVERIFIED when presence times out or is unavailable", async () => {
    const report = await runNameCheck(
      { name: "Acme Labs", tlds: ["com"] },
      runOpts(baseDeps(), {
        verifyPresence: async () => unverifiedPresence("timed out"),
      }),
    );

    expect(report.verdict).toBe("unverified");
    expect(report.presence.channels.web).toBe("unverified");
    expect(report.presence.channels.socialDirect).toBe("unverified");
    expect(report.coverage.webResponded).toBe(false);
    expect(report.coverage.complete).toBe(false);
  });
});

describe("non-brand media vs real commercial conflicts", () => {
  it("stays CLEAR when only Spotify/Volumo song pages mention the name", async () => {
    const report = await runNameCheck(
      { name: "Kynetic Pulse", tlds: ["com", "io"] },
      runOpts(baseDeps(), {
        verifyPresence: async () => livePresence({
          brandName: "Kynetic Pulse",
          evidence: [
            { url: "https://open.spotify.com/track/abc123", title: "Kynetic Pulse", snippet: "song", matchStrength: "partial" },
            { url: "https://volumo.com/track/xyz789", title: "Kynetic Pulse", snippet: "track", matchStrength: "partial" },
          ],
        }),
      }),
    );

    expect(report.verdict).toBe("clear");
    expect(report.summary).toMatch(/unrelated media/i);
    expect(report.presence.evidence.every((hit) => hit.matchStrength === "partial")).toBe(true);
  });

  it("ignores music-track URLs in web conflict classification", async () => {
    const report = await runNameCheck(
      { name: "Kynetic Pulse", tlds: ["com"] },
      runOpts(baseDeps({
        geminiSearch: async () => { throw new Error("grounding unavailable"); },
        ddgSearch: async () => ({
          status: "ok",
          results: [webResult("Kynetic Pulse — song", "https://open.spotify.com/track/abc123")],
          note: "Fallback responded.",
        }),
      })),
    );

    expect(report.web.conflicts).toHaveLength(0);
    expect(report.verdict).not.toBe("taken");
  });

  it("still blocks a real brand with registered com/pk domains", async () => {
    const report = await runNameCheck(
      { name: "Zong", tlds: ["com", "pk", "com.pk"] },
      runOpts(baseDeps({ checkDomain: async (domain, tld) => registeredDomain(domain, tld) })),
    );

    expect(report.verdict).toBe("taken");
    expect(report.domains.map((entry) => entry.domain)).toEqual([
      "zong.com", "zong.pk", "zong.com.pk",
    ]);
  });
});
