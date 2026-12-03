/**
 * Typed agent-to-agent bus (Prime Agent `inbox` / `rlm.spawn` pattern).
 *
 * Specialised agents collaborate directly inside one run instead of failing
 * blindly on a rigid single-shot chain. A critic sends a structured critique
 * straight into the Prompt Master's inbox; the Prompt Master drains it and
 * rebuilds. Every loop is hard-bounded, every message is typed and size-capped,
 * and a failed judge never becomes an implicit approval.
 *
 * This is pure TypeScript in the web backend — no CLI shell, no unsandboxed
 * process, no provider changes.
 */

import { randomUUID } from "node:crypto";

export type AgentRole =
  | "market-research"
  | "creative-lead"
  | "identity-architect"
  | "logo-craft"
  | "collateral-packaging"
  | "prompt-master"
  | "adversarial-critic";

export type MessageKind = "finding" | "review" | "revision" | "consensus" | "failure";

export type AgentEnvelope<T = unknown> = {
  id: string;
  seq: number;
  sessionId: string;
  from: AgentRole;
  to: AgentRole;
  kind: MessageKind;
  payload: T;
  createdAt: string;
  consumedAt?: string;
};

export type SendInput<T> = {
  sessionId: string;
  from: AgentRole;
  to: AgentRole;
  kind: MessageKind;
  payload: T;
};

const MAX_PENDING_PER_AGENT = 20;
const MAX_MESSAGE_CHARS = 16_384;
const DIRECT_PATTERN = /^[a-z-]{2,40}$/;

/** Reject broadcast wildcards and unknown agent names — direct delivery only. */
function assertDirect(role: AgentRole): void {
  const target: string = role;
  if (!DIRECT_PATTERN.test(target) || target === "all" || target === "broadcast" || target === "*") {
    throw new Error("AgentBus supports direct delivery only.");
  }
}

export class AgentBus {
  private readonly messages: AgentEnvelope[] = [];
  private seq = 0;

  send<T>(input: SendInput<T>): AgentEnvelope<T> {
    assertDirect(input.to);
    assertDirect(input.from);
    const serialised = JSON.stringify(input.payload ?? null);
    if (serialised.length > MAX_MESSAGE_CHARS) {
      throw new Error("Agent message exceeds the size cap.");
    }
    const key = `${input.sessionId}::${input.to}`;
    const pending = this.messages.filter(
      (item) => `${item.sessionId}::${item.to}` === key && !item.consumedAt,
    );
    if (pending.length >= MAX_PENDING_PER_AGENT) {
      throw new Error("Agent inbox is full.");
    }
    this.seq += 1;
    const envelope: AgentEnvelope<T> = {
      id: `agentmsg_${randomUUID()}`,
      seq: this.seq,
      sessionId: input.sessionId,
      from: input.from,
      to: input.to,
      kind: input.kind,
      payload: input.payload,
      createdAt: new Date().toISOString(),
    };
    this.messages.push(envelope as AgentEnvelope);
    return envelope;
  }

  /** Peek at an agent's unconsumed inbox (oldest first). */
  inbox(agent: AgentRole, sessionId?: string): AgentEnvelope[] {
    return this.messages.filter((item) =>
      item.to === agent && !item.consumedAt && (!sessionId || item.sessionId === sessionId),
    );
  }

  /** Drain and acknowledge an agent's inbox in one atomic step. */
  drain(agent: AgentRole, sessionId?: string): AgentEnvelope[] {
    const due = this.inbox(agent, sessionId);
    const stamp = new Date().toISOString();
    due.forEach((item) => { item.consumedAt = stamp; });
    return due;
  }

  clear(sessionId: string): void {
    for (const item of this.messages) {
      if (item.sessionId === sessionId) item.consumedAt = new Date().toISOString();
    }
  }

  count(agent: AgentRole, sessionId?: string): number {
    return this.inbox(agent, sessionId).length;
  }
}

export type CritiquePayload = {
  approved: boolean;
  score: number;
  issues: string[];
  target?: string;
};

export type RevisionLoopResult<T> = {
  output: T;
  passes: number;
  feedback: CritiquePayload[];
};

export type RevisionLoopInput<T> = {
  bus: AgentBus;
  sessionId: string;
  producer: AgentRole;
  critic: AgentRole;
  maxPasses?: number;
  produce: (pass: number, feedback: CritiquePayload[]) => Promise<T>;
  judge: (output: T) => Promise<CritiquePayload>;
};

/**
 * Bounded direct-revision loop. Each rejection is delivered from the critic to
 * the producer's inbox and drained into the next production pass. After
 * `maxPasses` (default 2) a still-failing judge throws — never rubber-stamped.
 */
export async function runRevisionLoop<T>(input: RevisionLoopInput<T>): Promise<RevisionLoopResult<T>> {
  const maxPasses = Math.max(1, Math.min(2, input.maxPasses ?? 2));
  const feedback: CritiquePayload[] = [];
  let output: T | undefined;
  for (let pass = 1; pass <= maxPasses; pass += 1) {
    output = await input.produce(pass, feedback.slice());
    const verdict = await input.judge(output);
    verdict.target ??= input.producer;
    input.bus.send({
      sessionId: input.sessionId,
      from: input.critic,
      to: input.producer,
      kind: verdict.approved ? "consensus" : "revision",
      payload: verdict,
    });
    feedback.push(verdict);
    if (verdict.approved) return { output, passes: pass, feedback };
    // Direct inbox hand-off: the producer consumes the critique before pass 2.
    input.bus.drain(input.producer, input.sessionId);
  }
  const issues = feedback.flatMap((item) => item.issues);
  throw new Error(`Quality gate rejected after ${maxPasses} passes: ${issues.slice(0, 3).join("; ")}`);
}

/** Process-wide default bus, scoped by session id. */
export const agentBus = new AgentBus();
