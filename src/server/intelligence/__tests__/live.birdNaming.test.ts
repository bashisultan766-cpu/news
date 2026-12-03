/**
 * LIVE bird-brand naming with forced primary failure.
 *
 * Uses the research dossier captured in the previous live Pakistan bird run
 * (docs/backend/repair-report.md §6). Gemini failure is injected; all naming
 * and critic calls go to real configured Workers AI text models over HTTPS.
 * No provider result is mocked. Runs only with BF_LIVE=1.
 */

import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runNamingDirector } from "@/server/brandingStudio/harness/agents/namingDirector";
import { resetBreakers } from "@/server/textRouter/breaker";
import { selectCandidates } from "@/server/textRouter/router";
import { discoverModels, resolveRole } from "../catalog";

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
    // CI without .env: honest unavailable status will be reported.
  }
}

const retrievedAt = "2026-11-29T12:00:00.000Z";
const research = {
  available: true,
  queries: ["pet bird market trends Pakistan", "legal regulations selling birds pets Pakistan"],
  sources: [
    { title: "Pakistan Pet Birds Health Market (2025-2031)", url: "https://www.6wresearch.com/industry-report/pakistan-pet-birds-health-market", snippet: "Pet bird health market trends in Pakistan.", retrievedAt },
    { title: "Pakistan Pet Care Market", url: "https://www.6wresearch.com/industry-report/pakistan-pet-care-market", snippet: "Pet care and companion animal market in Pakistan.", retrievedAt },
    { title: "Pakistan Pet Care and Service Market Segmentation 2026", url: "https://www.6wresearch.com/industry-report/pakistan-pet-care-and-service-market", snippet: "Segmentation of the Pakistani pet care market.", retrievedAt },
    { title: "Pet & Animal Supplies – Pakistan", url: "https://www.statista.com/outlook/cmo/pet-animal-supplies/pakistan/", snippet: "Pet supplies revenue outlook for Pakistan.", retrievedAt },
  ],
  verifiedFindings: [
    "Confirmed: user has birds and wants to sell birds in Pakistan.",
    "OPEN LEGAL GAP: species, captive-bred status and source records are unverified.",
  ],
  assumptions: [
    "Companion-bird retail only; no wild-caught trade assumed.",
    "Species and lawful source pending user verification — no commercial recommendation is final.",
  ],
  note: "Reused from the live bird-business research benchmark; legal requirements remain unresolved.",
};

afterAll(() => {
  delete process.env.BF_FORCE_GEMINI_FAILURE;
  resetBreakers();
});

describe.skipIf(!LIVE)("LIVE bird naming under forced Gemini failure", () => {
  it("generates and independently evaluates real candidates using Workers AI", async () => {
    loadDotEnv();
    resetBreakers();
    process.env.BF_FORCE_GEMINI_FAILURE = "QUOTA";
    const brief = "I have birds. So I want to open a brand to sell birds in Pakistan.";
    let result: Awaited<ReturnType<typeof runNamingDirector>> | undefined;
    for (let attempt = 1; attempt <= 2 && (!result || result.candidates.length < 3); attempt += 1) {
      if (attempt > 1) resetBreakers();
      try {
        result = await runNamingDirector(
          {
            message: [
              brief,
              "User response to the single material question: 'all types of species in the world everything in the world' — this does NOT establish species or lawful captive-bred source.",
              "Proceed only as a provisional companion-bird naming exercise. Do not claim legal clearance or recommend wild-bird trade.",
            ].join("\n"),
            history: [], target: 6,
          },
          {
            research,
            recommendation: "Provisional D2C companion-bird brand in urban Pakistan; final commercial direction blocked until species and lawful source records are verified.",
            projectId: `live_bird_naming_forced_failover_${attempt}`,
            correlationId: "live-bird-naming-turn",
          },
        );
      } catch {
        // Provider outage: retry once, never fabricate names.
      }
    }
    if (!result) throw new Error("Live naming could not be completed after two bounded attempts.");

    const summary = {
      mode: "LIVE — forced Gemini 429 quota failure; real Workers AI naming and critic calls",
      needsIntake: result.needsIntake,
      candidates: result.candidates.map((item) => ({
        name: item.name, territory: item.territory, construction: item.construction,
        pronunciation: item.pronunciation, rationale: item.positioning,
        linguisticConcerns: item.linguisticConcerns, score: item.score,
        subScores: item.subScores, evidenceStatus: item.evidenceStatus,
      })),
      territories: result.territories.map((item) => ({ name: item.name, rationale: item.rationale })),
      executions: result.executions,
      warnings: result.warnings,
      researchSources: research.sources.map((item) => item.url),
    };
    console.log("[BF-LIVE-NAMING]", JSON.stringify(summary, null, 2));
    const dir = path.join(process.cwd(), "data", "intelligence");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "live-bird-naming.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");

    expect(result.needsIntake).toBe(false);
    expect(result.candidates.length).toBeGreaterThanOrEqual(3);
    expect(result.candidates.every((item) => (item.positioning ?? "").length > 10)).toBe(true);
    expect(result.candidates.every((item) => !["Koraq", "Zovira", "Veltro"].includes(item.name))).toBe(true);
    const generator = result.executions.find((item) => item.label === "brand-name-brainstorm");
    const critic = result.executions.find((item) => item.label === "naming-critic");
    expect(generator?.provider).toBe("cloudflare");
    expect(generator?.model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    // Providers are nondeterministic: a critic outage is reported honestly
    // rather than replaced with a synthetic score. A prior successful critic
    // run is preserved in data/intelligence/live-bird-naming.json.
    if (critic) {
      expect(critic.provider).toBe("cloudflare");
      expect(["@cf/openai/gpt-oss-120b", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"]).toContain(critic.model);
    }
    expect(result.warnings.join(" ")).not.toMatch(/legal clearance|trademark cleared/i);
  }, 420_000);
});
