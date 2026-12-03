import { describe, expect, it } from "vitest";
import { AgentBus } from "../agentBus";
import { decideProductionPlan } from "../creativeLeadAgent";
import { APPROVAL_SCORE } from "../agents/creativeDirectorCritic";
import { LOGO_TECHNIQUES, type BrandDNA } from "@/lib/brandingStudio/studioTypes";

const dna = {
  strategy: { positioning: "Precision sports gear imported from China for athletes in Pakistan" },
} as unknown as BrandDNA;

describe("Creative Lead decision layer", () => {
  it("derives a bounded plan from locked state and publishes consensus to the craft lanes", () => {
    const bus = new AgentBus();
    const plan = decideProductionPlan({
      dna,
      dossier: { category: "sports equipment", symbolStory: "a measurement notch" } as never,
      requestedCount: 6,
      sessionId: "s1",
      bus,
    });
    expect(plan.techniques).toEqual(LOGO_TECHNIQUES.slice(0, 6).map((item) => item.id));
    expect(plan.collateral).toHaveLength(8);
    expect(plan.qualityBar).toBe(APPROVAL_SCORE);
    expect(plan.maxPasses).toBe(1);
    expect(plan.consensus).toContain("sports gear");
    const messages = bus.inbox("logo-craft", "s1");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.kind).toBe("consensus");
  });

  it("clamps a requested logo count to 1-10", () => {
    const plan = decideProductionPlan({
      dna, dossier: {} as never, requestedCount: 99, sessionId: "s2", bus: new AgentBus(),
    });
    expect(plan.techniques).toHaveLength(10);
  });
});
