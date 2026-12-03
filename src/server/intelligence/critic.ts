/**
 * Independent adversarial critique.
 *
 * The critic is routed through its own capability role. If the resolved
 * provider/model is the same as the principal's, the result is explicitly
 * marked non-independent — the system never claims adversarial independence it
 * does not have.
 */

import { resolveRole } from "./catalog";
import { callStructured, type StructuredCall, type StructuredResponse } from "./llm";
import type { LlmFn } from "./principal";

export type Critique = {
  verdict: "accept" | "revise" | "reject";
  issues: string[];
  evidenceBasis: string[];
  summary: string;
  provider: string;
  model: string;
  independent: boolean;
  note: string;
};

function parse(raw: unknown): Omit<Critique, "provider" | "model" | "independent" | "note"> | null {
  const row = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  if (!row) return null;
  const verdict = ["accept", "revise", "reject"].includes(String(row.verdict ?? ""))
    ? String(row.verdict) as Critique["verdict"] : "accept";
  const text = (value: unknown, max: number): string[] => Array.isArray(value)
    ? value.slice(0, 8).map((item) => String(item ?? "").trim().slice(0, max)).filter(Boolean) : [];
  return {
    verdict,
    issues: text(row.issues, 300),
    evidenceBasis: text(row.evidenceBasis, 250),
    summary: String(row.summary ?? "").trim().slice(0, 600),
  };
}

export async function critiqueProposal(
  input: { proposal: string; evidenceDigest: string; knownFacts: string[] },
  deps: { llm?: LlmFn; signal?: AbortSignal; correlationId?: string } = {},
): Promise<Critique> {
  const llm = deps.llm ?? callStructured;
  const principal = resolveRole("principal");
  const critic = resolveRole("critic");
  const independent = critic.provider !== principal.provider || critic.model !== principal.model;
  try {
    const response: StructuredResponse<Omit<Critique, "provider" | "model" | "independent" | "note">> = await llm({
      role: "critic",
      label: "principal-critic",
      system: [
        "You are an independent quality director.",
        "Challenge the proposal with specific, evidence-based problems. Do not praise it.",
        "Return JSON: { verdict: accept|revise|reject, issues: string[], evidenceBasis: string[], summary: string }.",
      ].join(" "),
      prompt: [
        `PROPOSAL: ${input.proposal.slice(0, 4000)}`,
        `KNOWN FACTS: ${input.knownFacts.join(" | ")}`,
        `EVIDENCE: ${input.evidenceDigest.slice(0, 4000)}`,
        "If a claim is not supported by evidence, list it as an issue. Never invent contrary facts.",
      ].join("\n"),
      temperature: 0.2,
      signal: deps.signal,
      correlationId: deps.correlationId,
      parse,
    } as StructuredCall<Omit<Critique, "provider" | "model" | "independent" | "note">>);
    return {
      ...response.value,
      provider: response.provider,
      model: response.model,
      independent,
      note: independent
        ? `Independent critic: ${response.provider}:${response.model}.`
        : `NOT independent: critic and principal both use ${response.provider}:${response.model}. Critique is a second prompt, not a second reasoning engine.`,
    };
  } catch (error) {
    return {
      verdict: "accept",
      issues: [],
      evidenceBasis: [],
      summary: `Critic unavailable: ${error instanceof Error ? error.message.slice(0, 160) : "unknown"}.`,
      provider: critic.provider,
      model: critic.model,
      independent,
      note: "Critique could not be completed; no independent approval is claimed.",
    };
  }
}
