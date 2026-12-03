import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GeminiClient } from "../../geminiClient";
import { routeIntent } from "../agents/intentRouterAgent";
import { brandConsultant } from "../agents/brandConsultantAgent";
import {
  clearLearningCache,
  promoteLessonsToSkills,
  recordRejection,
  recordWin,
  relevantLessons,
  resetLearningStore,
} from "../learningStore";
import { invalidateAll, loadSkill, resetSkillCache } from "../skillRegistry";

const AGENT_FILES = [
  "brandStrategist.ts", "identityArchitect.ts", "logoCraftDirector.ts",
  "promptMasterEngineer.ts", "promptRefiner.ts", "creativeDirectorCritic.ts",
  "socialCampaignDirector.ts", "crossSetAuditor.ts", "intentRouterAgent.ts",
  "brandConsultantAgent.ts",
];

let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "phase2-compliance-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  await resetLearningStore();
  resetSkillCache();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  await resetLearningStore();
  invalidateAll();
  await rm(dir, { recursive: true, force: true });
});

function clientReturning(value: unknown): GeminiClient {
  return {
    json: async (call: { parse: (raw: unknown) => unknown }) => ({
      value: call.parse(value),
      model: "test",
      attempts: 1,
    }),
  } as unknown as GeminiClient;
}

describe("Phase 2 compliance", () => {
  it("passes a response contract in every sub-agent", async () => {
    const root = path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "agents");
    for (const name of AGENT_FILES) {
      const source = await readFile(path.join(root, name), "utf8");
      expect(source, name).toContain("client.json");
      if (name === "identityArchitect.ts") {
        // The Brand Bible JSON is too deeply nested for flash-lite responseSchema.
        expect(source, name).not.toMatch(/schema:\s*[A-Z_]+/);
        expect(source, name).toContain("maxOutputTokens: 8192");
      } else {
        expect(source, name).toMatch(/schema:\s*[A-Z_]+/);
      }
    }
  });

  it("has no regex intent router, canned reply or competing harness", async () => {
    const root = process.cwd();
    const turn = await readFile(path.join(root, "src", "server", "brandingStudio", "studioChat", "turn.ts"), "utf8");
    expect(turn).not.toContain("function statusOf");
    expect(turn).not.toContain("I have ${");
    expect(turn).toContain("routeIntent");
    expect(turn).toContain("brandConsultant");
    for (const legacy of [
      "harnessOrchestrator.ts", "promptCriticAgent.ts", "logoAndAssetArchitect.ts",
      "promptArchitect.ts", "brandResearchAgent.ts", "brandDesignerAgent.ts",
    ]) {
      const target = path.join(root, "src", "server", "brandingStudio", legacy);
      await expect(readFile(target, "utf8")).rejects.toThrow();
    }
  });

  it("routes intent and answers consultation through harness agents", async () => {
    const router = await routeIntent(
      {
        message: "Make the interlock sharper and build 4:5 posts",
        history: [{ role: "user", content: "Build Raw Painter" }],
        brandSummary: "Brand: Raw Painter. Ink #101820.",
        instructions: "Be brutalist.",
      },
      {
        client: clientReturning({
          action: "customize-logo",
          brandNames: [],
          ratios: ["4:5"],
          audience: "painters",
          needsLiveResearch: false,
          confidence: "high",
          rationale: "Geometry edit plus campaign request.",
        }),
      },
    );
    expect(router.action).toBe("customize-logo");
    expect(router.ratios).toEqual(["4:5"]);

    const consultant = await brandConsultant(
      {
        message: "Why is our palette restrained?",
        brandSummary: "Brand: Raw Painter. Primary #101820. 60-30-10.",
        history: [],
        instructions: "",
      },
      { client: clientReturning({ answer: "Ink owns the largest surface.", suggestions: ["Regenerate set"], groundedIn: "Primary #101820" }) },
    );
    expect(consultant.answer).toContain("Ink owns");
    expect(consultant.groundedIn).toContain("#101820");
  });

  it("persists learned lessons across cache resets and injects them", async () => {
    await recordRejection({ technique: "interlocking", industry: "Paints", issues: ["Letters side by side"], fix: "Share one stem", score: 7 });
    await recordWin({ technique: "interlocking", industry: "Paints", signal: "lock", structure: "Shared stem PA", promptPattern: "Flat vector fused initials" });
    clearLearningCache();
    const lessons = await relevantLessons({ technique: "interlocking", industry: "Paints" });
    expect(lessons).toContain("REJECTED interlocking");
    expect(lessons).toContain("WINNING interlocking");
  });

  it("hot-reloads edited skill Markdown without restarting", async () => {
    const file = path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "skills", "logo-geometry-and-ligatures.md");
    const original = await readFile(file, "utf8");
    try {
      const first = await loadSkill("logo-geometry");
      expect(first).not.toContain("PHASE2_MARKER");
      await writeFile(file, `${original}\n\nPHASE2_MARKER\n`, "utf8");
      const future = new Date(Date.now() + 5000);
      await utimes(file, future, future);
      const second = await loadSkill("logo-geometry");
      expect(second).toContain("PHASE2_MARKER");
    } finally {
      await writeFile(file, original, "utf8");
      invalidateAll();
    }
  });

  it("promotes high-confidence lessons with a versioned backup", async () => {
    const file = path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "skills", "logo-geometry-and-ligatures.md");
    const original = await readFile(file, "utf8");
    try {
      await recordRejection({ technique: "interlocking", industry: "Paints", issues: ["Weak counter"], fix: "Carve a single counter", score: 7.1 });
      for (let index = 0; index < 3; index += 1) {
        await recordRejection({ technique: "interlocking", industry: "Paints", issues: ["Weak counter"], fix: "Carve a single counter", score: 7.1 });
      }
      const result = await promoteLessonsToSkills();
      expect(result.updated).toContain("logo-geometry-and-ligatures.md");
      const promoted = await readFile(file, "utf8");
      expect(promoted).toContain("## Learned Field Notes (Auto-Evolved)");
      expect(result.backups.length).toBeGreaterThan(0);
    } finally {
      await writeFile(file, original, "utf8");
      const skillsDir = path.dirname(file);
      for (const name of await readdir(skillsDir)) {
        if (name.includes(".bak.")) await rm(path.join(skillsDir, name), { force: true });
      }
      invalidateAll();
    }
  });
});
