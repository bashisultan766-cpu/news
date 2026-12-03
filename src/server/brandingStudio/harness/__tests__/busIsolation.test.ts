import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOGO_TECHNIQUES, type BrandDNA, type LogoConceptSpec, type LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";
import type { ResearchDossier } from "@/lib/brandingStudio/harnessTypes";
import type { GeminiClient } from "../../geminiClient";
import {
  AgentBus,
  type AgentEnvelope,
  type AgentRole,
  type SendInput,
} from "../agentBus";
import { resetLearningStore } from "../learningStore";
import { runLogoLane } from "../orchestrator";

const HEX = "#101820";
let dir = "";
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "harness-bus-"));
  previous = process.env.BRANDING_DATA_DIR;
  process.env.BRANDING_DATA_DIR = dir;
  await resetLearningStore();
});
afterEach(async () => {
  if (previous === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = previous;
  await resetLearningStore();
  await rm(dir, { recursive: true, force: true });
});

const dna = {
  colors: [{ role: "Primary", hex: HEX, name: "Ink", usage: "Mark field" }],
  colorUsage: { primaryShare: 60, secondaryShare: 30, accentShare: 10, rule: "Ink dominates." },
  shapes: { motif: "arc", geometry: "Circles", supergraphic: "Repeating arc" },
  typography: { display: "Space Grotesk", heading: "Manrope", body: "Inter", letteringCharacter: "One cut terminal." },
  strategy: { positioning: "Archival precision for working painters." },
} as unknown as BrandDNA;
const dossier = { symbolStory: "One fused brush arc." } as unknown as ResearchDossier;

function conceptFor(technique: LogoTechniqueId): LogoConceptSpec {
  const meta = LOGO_TECHNIQUES.find((item) => item.id === technique)!;
  return {
    technique,
    label: meta.label,
    conceptName: `${meta.shortLabel} Raw`,
    rationale: `${meta.description} Drawn from the loaded brush arc.`,
    construction: meta.constructionBrief,
    silhouette: "One solid silhouette with a single erased cut.",
    negativeSpace: "One hidden arc inside the mass.",
    colorPlan: `${HEX} on paper.`,
  };
}

function promptFor(technique: LogoTechniqueId): string {
  return `${technique} mark. Two solid masses share one stem and one bridge with a cut counter, exact ${HEX} fill on a flat paper field, crisp flat vector edges, one confident silhouette, mark fills sixty percent of the frame, no text, no gradient, no watermark, no bevel.`;
}

const HIGH = { geometryCraft: 9.4, distinctness: 9.3, brandDnaFidelity: 9.2, modernRestraint: 9.1, modelRenderability: 9.2 };
const LOW = { geometryCraft: 6.0, distinctness: 6.0, brandDnaFidelity: 6.0, modernRestraint: 6.0, modelRenderability: 6.0 };

/**
 * Observability harness around the production bus:
 *  - records every send so we can assert each lane used its own scoped session;
 *  - exposes a barrier released once both critiques are published;
 *  - leaves drained messages visible so a broken (shared) session would leak the
 *    other lane's critique into each rebuild instead of being silently consumed.
 */
class ObservedBus extends AgentBus {
  readonly sends: { sessionId: string; to: string; kind: string }[] = [];
  private revisionCount = 0;
  private release!: () => void;
  readonly bothRevisionsPublished = new Promise<void>((resolve) => { this.release = resolve; });

  override send<T>(input: SendInput<T>): AgentEnvelope<T> {
    this.sends.push({ sessionId: input.sessionId, to: input.to, kind: input.kind });
    const message = super.send(input);
    if (input.to === "prompt-master" && input.kind === "revision") {
      this.revisionCount += 1;
      if (this.revisionCount >= 2) this.release();
    }
    return message;
  }

  override drain(agent: AgentRole, sessionId?: string): AgentEnvelope[] {
    return this.inbox(agent, sessionId).map((item) => ({ ...item }));
  }
}

describe("concurrent logo-lane bus isolation", () => {
  it("keeps each lane's critique in its own scoped session and clears it on completion", async () => {
    const bus = new ObservedBus();
    const verdictCalls = new Map<LogoTechniqueId, number>();
    const refinerPrompts = new Map<LogoTechniqueId, string>();

    const client = {
      json: async (call: { name: string; prompt: string; parse: (raw: unknown) => unknown }) => {
        if (call.name === "logo-craft-lane") {
          const technique = (call.prompt.match(/literal string "([a-z-]+)"/)?.[1] ?? "interlocking") as LogoTechniqueId;
          return { value: call.parse({ concepts: [conceptFor(technique)] }), model: "test", attempts: 1 };
        }
        if (call.name === "logo-prompts") {
          const technique = ([...new Set([...call.prompt.matchAll(/- ([a-z-]+) \(/g)].map((m) => m[1]!))][0] ?? "interlocking") as LogoTechniqueId;
          return { value: call.parse({ prompts: [{
            technique, prompt: promptFor(technique), negativePrompt: "no gradient",
            composition: "Centred", typography: "Custom",
          }] }), model: "test", attempts: 1 };
        }
        if (call.name === "creative-director-verdict") {
          const auditSection = call.prompt.split("ITEMS TO AUDIT:")[1] ?? "";
          const technique = ([...new Set([...auditSection.matchAll(/\[([a-z-]+)\]/g)].map((m) => m[1]!))][0] ?? "interlocking") as LogoTechniqueId;
          const count = (verdictCalls.get(technique) ?? 0) + 1;
          verdictCalls.set(technique, count);
          const rejected = count === 1;
          return { value: call.parse({ verdicts: [{
            id: technique,
            status: rejected ? "REJECTED" : "APPROVED",
            subScores: rejected ? LOW : HIGH,
            issues: rejected ? [`ISSUE_FOR_${technique.toUpperCase()}`] : [],
            refinedPrompt: "",
          }] }), model: "test", attempts: 1 };
        }
        if (call.name === "adversarial-prompt-refinement") {
          // Both critiques are published before either rebuild captures feedback.
          await bus.bothRevisionsPublished;
          const technique = (call.prompt.match(/EXACT TECHNIQUE \(never change\): ([a-z-]+)/)?.[1] ?? "interlocking") as LogoTechniqueId;
          refinerPrompts.set(technique, call.prompt);
          return { value: call.parse({ flaws: ["Tighten the optical construction."], rebuilt: {
            prompt: promptFor(technique), negativePrompt: "no gradient",
            composition: "Centred", typography: "Custom",
          } }), model: "test", attempts: 1 };
        }
        throw new Error(`Unexpected harness call: ${call.name}`);
      },
    } as unknown as GeminiClient;

    const baseSession = "concurrent-brand";
    const deps = {
      client,
      bus,
      sessionId: baseSession,
      save: vi.fn(async () => ({ id: "unused" })) as never,
    };

    const [interlocking, negativeSpace] = await Promise.all([
      runLogoLane({ dna, dossier, technique: "interlocking", brandName: "Raw Painter", industry: "Art supplies" }, deps),
      runLogoLane({ dna, dossier, technique: "negative-space", brandName: "Raw Painter", industry: "Art supplies" }, deps),
    ]);

    expect(interlocking.technique).toBe("interlocking");
    expect(negativeSpace.technique).toBe("negative-space");

    // Each refiner saw only its own lane's issue, never the sibling's.
    const aPrompt = refinerPrompts.get("interlocking") ?? "";
    const bPrompt = refinerPrompts.get("negative-space") ?? "";
    expect(aPrompt).toContain("ISSUE_FOR_INTERLOCKING");
    expect(aPrompt).not.toContain("ISSUE_FOR_NEGATIVE-SPACE");
    expect(bPrompt).toContain("ISSUE_FOR_NEGATIVE-SPACE");
    expect(bPrompt).not.toContain("ISSUE_FOR_INTERLOCKING");

    // Messages were published to distinct scoped sessions, never the bare base.
    const revisionSends = bus.sends.filter((send) => send.to === "prompt-master" && send.kind === "revision");
    expect(revisionSends.map((send) => send.sessionId).sort()).toEqual([
      `${baseSession}:interlocking`,
      `${baseSession}:negative-space`,
    ]);
    expect(bus.sends.some((send) => send.sessionId === baseSession)).toBe(false);

    // finally {} cleared every scoped inbox, so a later run cannot inherit traffic.
    expect(bus.inbox("prompt-master", `${baseSession}:interlocking`)).toHaveLength(0);
    expect(bus.inbox("prompt-master", `${baseSession}:negative-space`)).toHaveLength(0);
  });
});
