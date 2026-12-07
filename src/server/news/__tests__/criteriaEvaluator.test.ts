import { describe, expect, it, vi } from "vitest";
import type { InmateCriterionId, NewsStory } from "@/lib/news/types";
import { evaluateInmateCriteria } from "../criteriaEvaluator";

function makeStory(id: string, rank: number, overrides: Partial<NewsStory> = {}): NewsStory {
  return {
    id,
    rank,
    headline: `Story ${rank}: Community College Expands Reentry Courses`,
    summary: "Accredited programs help inmates earn degrees and prepare for positive employment after release.",
    newspaper: "global",
    category: "inmate-education",
    region: "us-en",
    sourceName: "NBC News",
    sourceUrl: `https://www.nbcnews.com/story/${rank}`,
    publishedAt: new Date().toISOString(),
    publishedLabel: "2h ago",
    priorityChannel: true,
    verification: {
      verified: true,
      sourceCount: 2,
      badge: "NBC News + 1 more",
      confidence: 1,
      sources: [],
    },
    ...overrides,
  };
}

function allChecks(override: Partial<Record<InmateCriterionId, boolean>> = {}): Record<InmateCriterionId, boolean> {
  return {
    usRelevance: true,
    inmateSuitability: true,
    positiveValue: true,
    educationalValue: true,
    contentSensitivity: true,
    evergreenValue: true,
    timelessOneMonth: true,
    feelsUpdated: true,
    ...override,
  };
}

describe("evaluateInmateCriteria (8-point evaluator)", () => {
  it("marks 8/8 passing stories as Green Verified and partial scores as Editorial Pick", async () => {
    const greenStory = makeStory("story_green001", 2, { priorityChannel: true });
    const editorialStory = makeStory("story_edit0002", 1, {
      headline: "Red Carpet Rumor Sparked Brief Social Buzz",
      summary: "Short-lived gossip headline from Hollywood.",
      priorityChannel: true,
    });

    const client = {
      json: vi.fn().mockResolvedValue({
        value: new Map([
          ["story_green001", { id: "story_green001", checks: allChecks(), rationale: "8/8 uplifting U.S. education milestone." }],
          ["story_edit0002", { id: "story_edit0002", checks: allChecks({ educationalValue: false, timelessOneMonth: false }), rationale: "Lacks lasting educational value." }],
        ]),
        model: "gemini-3.5-flash-lite",
      }),
    };

    const result = await evaluateInmateCriteria([editorialStory, greenStory], {
      deps: { client, allowCloudflareFallback: false },
    });

    expect(result).toHaveLength(2);
    // Green 8/8 story moves to rank 1 ahead of editorial pick within priority tier.
    expect(result[0]!.id).toBe("story_green001");
    expect(result[0]!.rank).toBe(1);
    expect(result[0]!.criteria?.allPassed).toBe(true);
    expect(result[0]!.criteria?.tier).toBe("green");
    expect(result[0]!.criteria?.passedCount).toBe(8);

    expect(result[1]!.id).toBe("story_edit0002");
    expect(result[1]!.rank).toBe(2);
    expect(result[1]!.criteria?.allPassed).toBe(false);
    expect(result[1]!.criteria?.tier).toBe("editorial");
    expect(result[1]!.criteria?.passedCount).toBe(6);
  });

  it("forces stale (>60d) and unsafe articles out of Green Verified via deterministic guards", async () => {
    const staleDate = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const oldStory = makeStory("story_old00003", 1, { publishedAt: staleDate });
    const unsafeStory = makeStory("story_bad00004", 2, {
      headline: "Detailed guide on how to smuggle contraband items",
      summary: "Instructions inside.",
    });

    const client = {
      json: vi.fn().mockResolvedValue({
        value: new Map([
          ["story_old00003", { id: "story_old00003", checks: allChecks(), rationale: "AI passed." }],
          ["story_bad00004", { id: "story_bad00004", checks: allChecks(), rationale: "AI passed." }],
        ]),
        model: "gemini-3.5-flash-lite",
      }),
    };

    const result = await evaluateInmateCriteria([oldStory, unsafeStory], {
      deps: { client, allowCloudflareFallback: false },
    });

    const oldOut = result.find((s) => s.id === "story_old00003")!;
    expect(oldOut.criteria?.checks.feelsUpdated).toBe(false);
    expect(oldOut.criteria?.allPassed).toBe(false);
    expect(oldOut.criteria?.tier).toBe("editorial");

    const unsafeOut = result.find((s) => s.id === "story_bad00004")!;
    expect(unsafeOut.criteria?.checks.contentSensitivity).toBe(false);
    expect(unsafeOut.criteria?.allPassed).toBe(false);
    expect(unsafeOut.criteria?.tier).toBe("editorial");
  });

  it("never fabricates a Green badge when AI providers are unavailable", async () => {
    const story = makeStory("story_offline1", 1);
    const client = {
      json: vi.fn().mockRejectedValue(new Error("all keys exhausted")),
    };

    const result = await evaluateInmateCriteria([story], {
      deps: { client, allowCloudflareFallback: false },
    });

    expect(result).toHaveLength(1);
    expect(result[0]!.criteria?.allPassed).toBe(false);
    expect(result[0]!.criteria?.tier).toBe("editorial");
    expect(result[0]!.criteria?.rationale).toContain("awaiting live AI");
  });

  it("parses raw JSON { evaluations: [...] } through parse() callback cleanly", async () => {
    const s1 = makeStory("story_raw00001", 1);
    const client = {
      json: vi.fn(async (req: { parse: (raw: unknown) => unknown }) => ({
        value: req.parse({
          evaluations: [
            {
              id: "story_raw00001",
              checks: allChecks(),
              rationale: "Verified positive U.S. education update.",
            },
          ],
        }),
        model: "gemini-3.5-flash-lite",
      })),
    };

    const result = await evaluateInmateCriteria([s1], {
      deps: { client: client as never, allowCloudflareFallback: false },
    });

    expect(result[0]!.criteria?.allPassed).toBe(true);
    expect(result[0]!.criteria?.tier).toBe("green");
    expect(result[0]!.criteria?.rationale).toBe("Verified positive U.S. education update.");
  });

  it("falls back to Cloudflare Workers AI text pool when Gemini client rejects", async () => {
    vi.stubEnv("CLOUDFLARE_TEXT_MODEL", "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    vi.stubEnv("BF_CF_TEXT_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
    vi.stubEnv("BF_CF_TEXT_API_TOKEN", "cf-test-token-placeholder");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          result: {
            response: JSON.stringify({
              evaluations: [
                {
                  id: "story_cf000001",
                  checks: allChecks(),
                  rationale: "Cloudflare text evaluator verified all 8 criteria.",
                },
              ],
            }),
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    try {
      const s1 = makeStory("story_cf000001", 1);
      const failingGemini = { json: vi.fn().mockRejectedValue(new Error("429 all Gemini keys exhausted")) };
      const result = await evaluateInmateCriteria([s1], {
        deps: { client: failingGemini },
      });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(result[0]!.criteria?.allPassed).toBe(true);
      expect(result[0]!.criteria?.tier).toBe("green");
      expect(result[0]!.criteria?.rationale).toBe("Cloudflare text evaluator verified all 8 criteria.");
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
