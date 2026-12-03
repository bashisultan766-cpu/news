import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckedDomain, NameCheckReport } from "@/lib/nameChecker/types";
import {
  deleteHistory,
  getHistoryReport,
  historyFile,
  listHistory,
  resetHistoryStore,
  saveCheck,
  storageStatus,
} from "../store";

let dataDir = "";

function domain(
  value: string,
  status: CheckedDomain["status"] = "available",
): CheckedDomain {
  return {
    domain: value,
    tld: value.split(".").pop() as CheckedDomain["tld"],
    status,
    method: status === "unverified" ? "none" : "rdap",
    confirmed: status !== "unverified",
    registrarUrl: `https://www.namecheap.com/domains/registration/results/?domain=${value}`,
    checkedAt: "2026-01-01T00:00:00.000Z",
  };
}

function report(overrides: Partial<NameCheckReport> = {}): NameCheckReport {
  const name = overrides.name ?? "Acme Labs";
  return {
    id: overrides.id ?? "check_test",
    name,
    slug: overrides.slug ?? "acmelabs",
    verdict: overrides.verdict ?? "clear",
    summary: overrides.summary ?? "No conflicts found in this test fixture.",
    reasons: overrides.reasons ?? ["Fixture reason."],
    domains: overrides.domains ?? [
      domain("acmelabs.com"),
      domain("acmelabs.io", "registered"),
    ],
    web: overrides.web ?? {
      status: "ok",
      provider: "stub",
      query: `"${name}"`,
      conflicts: [
        {
          title: "Acme Labs",
          url: "https://acmelabs.example",
          snippet: "Acme Labs builds things.",
          source: "stub",
          domain: "acmelabs.example",
          kind: "exact",
        },
      ],
      resultCount: 1,
      note: "Fixture web result.",
      errors: [],
      checkedAt: "2026-01-01T00:00:00.000Z",
    },
    presence: overrides.presence ?? {
      ok: true,
      evidence: [],
      channels: { web: "live-web", socialDirect: "unverified" },
      checkedAt: "2026-01-01T00:00:00.000Z",
    },
    registries: overrides.registries ?? [
      {
        id: "github",
        label: "GitHub account",
        kind: "registry",
        status: "clear",
        automated: true,
        url: "https://github.com/acmelabs",
        checkedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "instagram",
        label: "Instagram",
        kind: "social",
        status: "manual",
        automated: false,
        url: "https://www.instagram.com/acmelabs/",
        checkedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
    coverage: overrides.coverage ?? {
      domainsDefinitive: 2,
      domainsTotal: 2,
      webResponded: true,
      registriesDefinitive: 1,
      registriesTotal: 1,
      complete: true,
    },
    stages: overrides.stages ?? [],
    checkedAt: overrides.checkedAt ?? "2026-01-01T00:00:00.000Z",
    durationMs: overrides.durationMs ?? 42,
    cached: overrides.cached ?? false,
    persisted: overrides.persisted ?? false,
  };
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "brand-forge-name-checker-"));
  process.env.NAME_CHECKER_DATA_DIR = dataDir;
  resetHistoryStore();
});

afterEach(async () => {
  resetHistoryStore();
  delete process.env.NAME_CHECKER_DATA_DIR;
  await rm(dataDir, { recursive: true, force: true });
});

describe("name checker history store", () => {
  it("returns an empty list when no file exists", async () => {
    await expect(listHistory()).resolves.toEqual([]);
    expect(storageStatus().file).toBe(path.join(dataDir, "history.json"));
  });

  it("saves a report atomically and lists a compact entry", async () => {
    const saved = await saveCheck(report());
    expect(saved).toEqual({ persisted: true });

    const raw = await readFile(historyFile(), "utf8");
    const parsed = JSON.parse(raw) as { schema: number; entries: NameCheckReport[] };
    expect(parsed.schema).toBe(1);
    expect(parsed.entries).toHaveLength(1);

    const entries = await listHistory();
    expect(entries).toEqual([
      {
        id: "check_test",
        name: "Acme Labs",
        slug: "acmelabs",
        verdict: "clear",
        summary: "No conflicts found in this test fixture.",
        checkedAt: "2026-01-01T00:00:00.000Z",
        takenDomains: ["acmelabs.io"],
        conflictCount: 1,
      },
    ]);
  });

  it("returns the full report by id", async () => {
    await saveCheck(report());
    const full = await getHistoryReport("check_test");
    expect(full?.domains).toHaveLength(2);
    expect(full?.web.conflicts[0]?.kind).toBe("exact");
    await expect(getHistoryReport("missing")).resolves.toBeNull();
  });

  it("replaces an entry with the same id instead of duplicating it", async () => {
    await saveCheck(report({ summary: "first" }));
    await saveCheck(report({ summary: "second" }));

    const entries = await listHistory();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.summary).toBe("second");
  });

  it("orders newest saves first", async () => {
    await saveCheck(report({ id: "check_a", name: "Alpha" }));
    await saveCheck(report({ id: "check_b", name: "Beta" }));

    const entries = await listHistory();
    expect(entries.map((entry) => entry.id)).toEqual(["check_b", "check_a"]);
  });

  it("deletes a single entry and reports the count", async () => {
    await saveCheck(report({ id: "check_a", name: "Alpha" }));
    await saveCheck(report({ id: "check_b", name: "Beta" }));

    await expect(deleteHistory("check_a")).resolves.toEqual({ deleted: 1, persisted: true });
    const entries = await listHistory();
    expect(entries.map((entry) => entry.id)).toEqual(["check_b"]);

    await expect(deleteHistory("missing")).resolves.toEqual({ deleted: 0, persisted: true });
  });

  it("clears all entries when no id is given", async () => {
    await saveCheck(report({ id: "check_a" }));
    await saveCheck(report({ id: "check_b" }));

    await expect(deleteHistory()).resolves.toEqual({ deleted: 2, persisted: true });
    await expect(listHistory()).resolves.toEqual([]);
  });

  it("recovers from a corrupt file without throwing", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(historyFile(), "this is not json", "utf8");
    resetHistoryStore();

    await expect(listHistory()).resolves.toEqual([]);

    const saved = await saveCheck(report());
    expect(saved.persisted).toBe(true);
    await expect(listHistory()).resolves.toHaveLength(1);
  });

  it("ignores files with an unknown schema or malformed entries", async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      historyFile(),
      JSON.stringify({
        schema: 99,
        entries: [report()],
      }),
      "utf8",
    );
    resetHistoryStore();
    await expect(listHistory()).resolves.toEqual([]);

    await writeFile(
      historyFile(),
      JSON.stringify({
        schema: 1,
        entries: [{ id: "broken" }, report()],
      }),
      "utf8",
    );
    resetHistoryStore();
    const entries = await listHistory();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe("check_test");
  });

  it("falls back to memory when the directory cannot be written", async () => {
    // Point at a path whose parent is a file, so mkdir/write must fail.
    const blocker = path.join(dataDir, "blocker");
    await writeFile(blocker, "not a directory", "utf8");
    process.env.NAME_CHECKER_DATA_DIR = path.join(blocker, "nested");
    resetHistoryStore();

    const saved = await saveCheck(report());
    expect(saved.persisted).toBe(false);
    expect(storageStatus().persistent).toBe(false);

    // The in-memory copy still serves reads for this process.
    const entries = await listHistory();
    expect(entries).toHaveLength(1);
    await expect(getHistoryReport("check_test")).resolves.not.toBeNull();
  });
});
