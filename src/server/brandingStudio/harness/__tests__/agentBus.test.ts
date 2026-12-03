import { describe, expect, it } from "vitest";
import { AgentBus, runRevisionLoop, type CritiquePayload } from "../agentBus";

describe("AgentBus (direct agent-to-agent inbox)", () => {
  it("delivers only to the named agent and drains exactly once", () => {
    const bus = new AgentBus();
    const message = bus.send({
      sessionId: "s1", from: "adversarial-critic", to: "prompt-master",
      kind: "revision", payload: { approved: false, score: 7, issues: ["weak counter"] },
    });
    expect(message.id).toMatch(/^agentmsg_/);
    expect(bus.count("prompt-master", "s1")).toBe(1);
    expect(bus.count("logo-craft", "s1")).toBe(0);
    expect(bus.drain("prompt-master", "s1")).toHaveLength(1);
    expect(bus.drain("prompt-master", "s1")).toHaveLength(0);
  });

  it("rejects broadcast targets and over-capacity inboxes", () => {
    const bus = new AgentBus();
    expect(() => bus.send({
      sessionId: "s1", from: "creative-lead", to: "all" as never,
      kind: "consensus", payload: {},
    })).toThrow(/direct delivery/i);
    for (let index = 0; index < 20; index += 1) {
      bus.send({ sessionId: "s1", from: "creative-lead", to: "logo-craft", kind: "finding", payload: { index } });
    }
    expect(() => bus.send({
      sessionId: "s1", from: "creative-lead", to: "logo-craft", kind: "finding", payload: { index: 21 },
    })).toThrow(/full/i);
  });

  it("runs a bounded critic → prompt-master revision loop without rubber-stamping", async () => {
    const bus = new AgentBus();
    const produce = async (pass: number, feedback: CritiquePayload[]) => ({
      pass, feedback: feedback.length,
    });
    const judge = async (output: { pass: number }) => ({
      approved: output.pass >= 2,
      score: output.pass >= 2 ? 9 : 7,
      issues: output.pass >= 2 ? [] : ["add a grid"],
      target: "prompt-master" as const,
    });
    const result = await runRevisionLoop({
      bus, sessionId: "s2", producer: "prompt-master", critic: "adversarial-critic",
      produce, judge,
    });
    expect(result.passes).toBe(2);
    expect(result.output.pass).toBe(2);
    expect(result.feedback).toHaveLength(2);
    // The approval ("consensus") stays in the inbox; only rejections are drained.
    const remaining = bus.inbox("prompt-master", "s2");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.kind).toBe("consensus");
  });

  it("hard-fails after two rejections", async () => {
    const bus = new AgentBus();
    await expect(runRevisionLoop({
      bus, sessionId: "s3", producer: "prompt-master", critic: "adversarial-critic",
      produce: async () => ({}),
      judge: async () => ({ approved: false, score: 5, issues: ["lazy geometry"], target: "prompt-master" }),
    })).rejects.toThrow(/rejected after 2 passes/i);
  });
});
