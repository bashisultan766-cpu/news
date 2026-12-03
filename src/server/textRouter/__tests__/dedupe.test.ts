import { describe, expect, it, vi } from "vitest";
import { dedupe, resetDedupe } from "../usage";

describe("request deduplication", () => {
  it("collapses concurrent identical calls and caches a short-lived result", async () => {
    // Dedupe is disabled under Vitest to keep other suites deterministic;
    // stub the environment to exercise the production path here.
    vi.stubEnv("VITEST", "");
    vi.stubEnv("NODE_ENV", "development");
    resetDedupe();
    try {
      let calls = 0;
      const job = async (): Promise<string> => {
        calls += 1;
        return "ok";
      };
      const [a, b] = await Promise.all([dedupe("k", job), dedupe("k", job)]);
      expect([a, b]).toEqual(["ok", "ok"]);
      expect(calls).toBe(1);
      expect(await dedupe("k", job)).toBe("ok");
      expect(calls).toBe(1);
    } finally {
      resetDedupe();
      vi.unstubAllEnvs();
    }
  });
});
