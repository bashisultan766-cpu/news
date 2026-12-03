/**
 * LIVE failover acceptance: forced Gemini failures, REAL alternate provider.
 *
 * Only the primary failure is injected. The alternate Workers AI model is
 * called over the network and its structured output is validated. Runs with
 * BF_LIVE=1 only; no mocked provider result is used anywhere in this file.
 */

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { callStructured } from "../llm";
import { breakerSnapshot, resetBreakers } from "@/server/textRouter/breaker";

const LIVE = process.env.BF_LIVE === "1";

function loadDotEnv(): void {
  try {
    const raw = readFileSync(new URL("../../../../.env", import.meta.url), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (!match?.[1] || match[2] === undefined || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    // CI without .env: the honest unavailable status will be reported.
  }
}

type Answer = { ok: boolean; evidence: string; note: string };

const parse = (raw: unknown): Answer | null => {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!row || row.ok !== true || typeof row.evidence !== "string") return null;
  return { ok: true, evidence: row.evidence.slice(0, 200), note: String(row.note ?? "").slice(0, 200) };
};

const CASES = [
  { name: "429 quota exhausted", forced: "QUOTA", expectedClass: "QUOTA_EXHAUSTED" },
  { name: "503 overloaded", forced: "OVERLOAD", expectedClass: "MODEL_OVERLOADED" },
  { name: "504 timeout", forced: "TIMEOUT", expectedClass: "TIMEOUT" },
] as const;

afterEach(() => {
  delete process.env.BF_FORCE_GEMINI_FAILURE;
  resetBreakers();
});

describe.skipIf(!LIVE)("LIVE forced Gemini failure → real alternate text provider", () => {
  for (const testCase of CASES) {
    it(`successfully serves a structured request during ${testCase.name}`, async () => {
      loadDotEnv();
      resetBreakers();
      process.env.BF_FORCE_GEMINI_FAILURE = testCase.forced;
      const started = Date.now();
      const response = await callStructured<Answer>({
        role: "principal",
        label: `forced-${testCase.forced.toLowerCase()}`,
        system: "You are a failover verification model. Return JSON only, with no commentary.",
        prompt: [
          "Preserve and echo the research context in your JSON answer.",
          "EVIDENCE: pet birds and captive-bred bird retail in Pakistan; legal permits unresolved.",
          'Return exactly {"ok":true,"evidence":"<short context echo>","note":"failover"}',
        ].join("\n"),
        parse,
      });
      const snapshot = breakerSnapshot();
      const geminiKey = "gemini:gemini-3.5-flash-lite";
      const summary = {
        injectedFailure: testCase.name,
        servedBy: `${response.provider}:${response.model}`,
        degraded: response.degraded,
        attempts: response.attempts,
        durationMs: Date.now() - started,
        structuredOutput: response.value,
        breaker: snapshot[geminiKey] ?? null,
      };
      console.log("[BF-LIVE-FAILOVER]", JSON.stringify(summary, null, 2));

      expect(response.provider).toBe("cloudflare");
      expect(response.model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
      expect(response.value.ok).toBe(true);
      expect(response.value.evidence.toLowerCase()).toMatch(/bird|pakistan/);
      expect(snapshot[geminiKey]?.state).toBe("open");
      expect(snapshot[geminiKey]?.lastFailure).toBe(testCase.expectedClass);
      expect(response.degraded).toBe(true);
    }, 180_000);
  }
});
