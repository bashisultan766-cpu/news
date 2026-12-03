/**
 * Text provider router — separate from image generation.
 *
 * Selects genuinely available text models per role, honours circuit breakers,
 * prevents silent downgrade to a local model for complex strategy, and tries a
 * real alternate before declaring the model unavailable.
 */

import { discoverModels, resolveRole, type ModelAssignment, type ModelRole } from "@/server/intelligence/catalog";
import { breakerKey, coolKey, isAvailable, recordFailure, recordSuccess } from "./breaker";
import { classifyFailure, messageOf, statusOf, type FailureInfo } from "./failure";
import { dedupe, logUsage, requestKey } from "./usage";

export class TextModelUnavailableError extends Error {
  constructor(
    message: string,
    readonly failures: { provider: string; model: string; kind: string; detail: string }[] = [],
  ) {
    super(message);
    this.name = "TextModelUnavailableError";
  }
}

const COMPLEX_ROLES: ModelRole[] = ["principal", "research", "creative", "naming-creative", "critic"];

function explicitlyConfigured(role: ModelRole): boolean {
  const upper = role.toUpperCase().replace(/-([A-Z])/g, "_$1");
  return Boolean(process.env[`BF_${upper}_MODEL`] || process.env[`BF_${upper}_PROVIDER`]);
}

/** Candidates in priority order. The image provider pool is never included. */
export function selectCandidates(role: ModelRole): ModelAssignment[] {
  const models = discoverModels();
  const primary = resolveRole(role, models);
  const selected: ModelAssignment[] = [];
  const push = (assignment: ModelAssignment): void => {
    const key = breakerKey(assignment.provider, assignment.model);
    if (!assignment.available || !isAvailable(key)) return;
    if (selected.some((item) => item.provider === assignment.provider && item.model === assignment.model)) return;
    selected.push(assignment);
  };
  push(primary);

  // A local model is never silently substituted for complex strategy work.
  const allowLocal = !COMPLEX_ROLES.includes(role) || explicitlyConfigured(role);
  const order = ["anthropic", "openai-compatible", "cloudflare", "gemini", "ollama"];
  for (const provider of order) {
    const model = models.find((item) => item.provider === provider && item.available && item.id !== primary.model);
    if (!model) continue;
    if (model.provider === "ollama" && !allowLocal) continue;
    if (IMAGE_ONLY_MODEL.test(model.id)) continue;
    push({
      role,
      provider: model.provider,
      model: model.id,
      registration: model,
      available: model.available,
      degraded: false,
      overridden: true,
      note: `Alternate ${model.provider} text model selected after primary evaluation.`,
    });
  }
  if (selected.length === 0) {
    // Last resort: the configured Gemini default, only if its breaker is closed.
    const fallback = resolveRole("fast", models);
    push(fallback);
  }
  return selected.slice(0, 3);
}

const IMAGE_ONLY_MODEL = /flux|image|imagen|dall-e|stable-diffusion|sdxl/i;

export type TextInvocation<T> = {
  assignment: ModelAssignment;
  result: T;
  attempts: number;
};

export type FailoverOptions<T> = {
  role: ModelRole;
  label: string;
  prompt: string;
  correlationId: string;
  signal?: AbortSignal;
  maxCandidates?: number;
  /** Test-only explicit candidates; production always discovers from config. */
  candidates?: ModelAssignment[];
  invoke: (assignment: ModelAssignment) => Promise<{ value: T; attempts?: number }>;
  onFailure?: (info: FailureInfo, assignment: ModelAssignment) => void;
};

/** Execute with bounded, classified failover. Returns the serving assignment. */
export async function executeTextWithFailover<T>(options: FailoverOptions<T>): Promise<TextInvocation<T>> {
  const candidates = (options.candidates ?? selectCandidates(options.role)).slice(0, options.maxCandidates ?? 3);
  const failures: TextModelUnavailableError["failures"] = [];
  if (!candidates.length) {
    await logUsage({
      at: new Date().toISOString(), correlationId: options.correlationId, role: options.role,
      label: options.label, provider: "none", model: "none", outcome: "unavailable", durationMs: 0,
      failureClass: "NO_MODEL",
    });
    throw new TextModelUnavailableError("No authorised text model is available. The job state has been preserved.", failures);
  }

  for (const assignment of candidates) {
    const key = breakerKey(assignment.provider, assignment.model);
    if (!isAvailable(key)) continue;
    const dedupeKey = requestKey(assignment.provider, assignment.model, options.label, options.prompt);
    try {
      const result = await dedupe(dedupeKey, async () => options.invoke(assignment));
      recordSuccess(key);
      await logUsage({
        at: new Date().toISOString(), correlationId: options.correlationId, role: options.role,
        label: options.label, provider: assignment.provider, model: assignment.model,
        outcome: "success", durationMs: 0, attempts: result.attempts ?? 1,
      });
      return { assignment, result: result.value, attempts: result.attempts ?? 1 };
    } catch (error) {
      const status = statusOf(error);
      const info = classifyFailure(status, messageOf(error));
      const delay = info.circuitScope === "none"
        ? 0
        : recordFailure(key, info.kind, info.retryAfterMs);
      if (info.circuitScope === "key") coolKey(assignment.provider, info.retryAfterMs ?? 30_000);
      options.onFailure?.(info, assignment);
      failures.push({ provider: assignment.provider, model: assignment.model, kind: info.kind, detail: `${info.detail} (breaker ${Math.round(delay / 1000)}s)` });
      await logUsage({
        at: new Date().toISOString(), correlationId: options.correlationId, role: options.role,
        label: options.label, provider: assignment.provider, model: assignment.model,
        outcome: "failure", durationMs: 0, failureClass: info.kind,
      });
      // Quota exhaustion stops duplicate attempts against the SAME model (we
      // issue one call, then the model-level breaker opens) but still allows a
      // genuine alternate provider to serve the request. Billing/auth failures
      // are terminal for the job.
      if (info.kind === "BILLING_PERMISSION" || info.kind === "AUTHENTICATION") break;
    }
  }
  throw new TextModelUnavailableError(
    "Every authorised text model is unavailable. No result was fabricated; retry when a provider recovers.",
    failures,
  );
}
