import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../dns", () => ({
  lookupDns: vi.fn(async () => ({
    hasRecords: false,
    records: [],
    note: "RDAP was unavailable and DNS returned no records. Availability is unverified.",
  })),
}));

import { checkDomainViaRdap } from "../rdap";
import { checkRegistries, type SocialSearchFn } from "../registries";

const failingFetch = (async () => ({ status: 503, text: async () => "" })) as unknown as typeof fetch;
const notFoundFetch = (async () => ({ status: 404, text: async () => "" })) as unknown as typeof fetch;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("no availability claims from DNS absence", () => {
  it("keeps .ae unverified when RDAP is unavailable and DNS is clean", async () => {
    const result = await checkDomainViaRdap("acmestudio.ae", "ae", { fetchImpl: failingFetch });
    expect(result.status).toBe("unverified");
    expect(result.confirmed).toBe(false);
    expect(result.note).toMatch(/DNS absence is not registry availability/);
  });

  it("keeps .pk and .com.pk unverified when RDAP is unavailable and DNS is clean", async () => {
    const pk = await checkDomainViaRdap("acmestudio.pk", "pk", { fetchImpl: failingFetch });
    const comPk = await checkDomainViaRdap("acmestudio.com.pk", "com.pk", { fetchImpl: failingFetch });
    expect(pk.status).toBe("unverified");
    expect(pk.confirmed).toBe(false);
    expect(pk.note).toContain("PKNIC RDAP is unsupported");
    expect(comPk.status).toBe("unverified");
    expect(comPk.confirmed).toBe(false);
  });
});

describe("social handle honesty", () => {
  async function social(search: SocialSearchFn) {
    const checks = await checkRegistries(
      "acmestudio",
      { includeSocial: true },
      { fetchImpl: notFoundFetch, socialSearch: search },
    );
    return checks.filter((entry) => entry.kind === "social");
  }

  const noResults: SocialSearchFn = async () => ({ ok: true, results: [] });

  it("returns manual, never clear, when search finds no profile", async () => {
    const rows = await social(noResults);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => row.status === "manual")).toBe(true);
    expect(rows.some((row) => row.status === "clear")).toBe(false);
  });

  it("matches exact TikTok and YouTube @handle profile paths", async () => {
    const rows = await social(async () => ({
      ok: true,
      results: [
        { title: "TikTok", url: "https://www.tiktok.com/@acmestudio", snippet: "" },
        { title: "YouTube", url: "https://www.youtube.com/@acmestudio/", snippet: "" },
      ],
    }));
    expect(rows.find((row) => row.id === "tiktok")?.status).toBe("taken");
    expect(rows.find((row) => row.id === "youtube")?.status).toBe("taken");
  });

  it("does not treat a deeper content URL as the profile", async () => {
    const rows = await social(async () => ({
      ok: true,
      results: [{ title: "Video", url: "https://www.youtube.com/@acmestudio/video/123", snippet: "" }],
    }));
    expect(rows.find((row) => row.id === "youtube")?.status).toBe("manual");
  });
});
