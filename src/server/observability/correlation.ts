/**
 * Correlated backend execution logging.
 *
 * AsyncLocalStorage carries identifiers through nested agent/research calls so
 * a search result can be tied back to its chat, turn, query and agent run —
 * the old logs interleaved fish and bird runs with no reliable association.
 */

import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type Correlation = {
  chatId?: string;
  turnId?: string;
  projectId?: string;
  brandId?: string;
  researchJobId?: string;
  queryId?: string;
  agentRunId?: string;
  providerRequestId?: string;
  trace: CorrelationStep[];
};

export type CorrelationStep = {
  at: string;
  stage: string;
  action: string;
  detail: string;
  ids: Partial<Correlation>;
  failureClass?: string;
};

const storage = new AsyncLocalStorage<Correlation>();

export function newCorrelation(seed: Partial<Correlation> = {}): Correlation {
  const ids: Correlation = {
    turnId: seed.turnId ?? `turn_${randomUUID()}`,
    agentRunId: seed.agentRunId ?? `agent_${randomUUID()}`,
    ...seed,
    trace: [],
  };
  return ids;
}

export function currentCorrelation(): Correlation | undefined {
  return storage.getStore();
}

export function setCorrelation(correlation: Correlation): void {
  storage.enterWith(correlation);
}

export function withCorrelation<T>(correlation: Correlation, fn: () => T): T {
  return storage.run(correlation, fn);
}

function redact(value: string): string {
  return String(value ?? "")
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .slice(0, 400);
}

/** Append a structured step to the active correlation and emit a safe log line. */
export function logStep(stage: string, action: string, detail: string, failureClass?: string): void {
  const correlation = currentCorrelation();
  const step: CorrelationStep = {
    at: new Date().toISOString(), stage, action, detail: redact(detail),
    ids: correlation ? {
      chatId: correlation.chatId, turnId: correlation.turnId, projectId: correlation.projectId,
      brandId: correlation.brandId, researchJobId: correlation.researchJobId,
      queryId: correlation.queryId, agentRunId: correlation.agentRunId,
      providerRequestId: correlation.providerRequestId,
    } : {},
    ...(failureClass ? { failureClass } : {}),
  };
  if (correlation) correlation.trace.push(step);
  console.log("[bf-correlation]", JSON.stringify({ ...step, ids: Object.fromEntries(Object.entries(step.ids).filter(([, value]) => value !== undefined)) }));
}

export function snapshotCorrelation(): CorrelationStep[] {
  return [...(currentCorrelation()?.trace ?? [])];
}
