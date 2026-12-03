/**
 * Runtime model capability catalogue.
 *
 * Model identifiers are NEVER invented: a provider is only registered when a
 * real model id is configured in the environment together with usable
 * credentials (or, for Ollama, a local base URL). API keys are quota pools, not
 * separate reasoning engines. Prices and context windows are published only
 * when supplied through configuration; otherwise they are null and reported as
 * unknown rather than guessed.
 */

import { env } from "@/server/env";
import { textModel } from "@/server/brandingStudio/gemini";

export type ProviderId = "gemini" | "anthropic" | "openai-compatible" | "ollama" | "cloudflare";

export type ModelRole =
  | "principal"
  | "research"
  | "creative"
  | "critic"
  | "fast"
  | "naming-creative"
  | "linguistic";

export type ModelRegistration = {
  id: string;
  provider: ProviderId;
  displayName: string;
  configured: boolean;
  available: boolean;
  reasoning: "unknown" | "standard" | "configured-reasoning";
  thinkingLevelSupport: boolean;
  toolCalling: boolean;
  jsonSchema: boolean;
  contextWindow: number | null;
  multimodal: boolean;
  imageAnalysis: boolean;
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
  rateLimit: string;
  timeoutMs: number;
  fallback: ProviderId | null;
  note: string;
};

export type ModelAssignment = {
  role: ModelRole;
  provider: ProviderId;
  model: string;
  registration: ModelRegistration;
  available: boolean;
  degraded: boolean;
  overridden: boolean;
  note: string;
};

function numeric(name: string): number | null {
  const raw = env(name);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function keyCount(prefix: string, first: string): number {
  let count = 0;
  for (let index = 1; index <= 15; index += 1) {
    if (env(index === 1 ? first : `${prefix}${index}`)) count += 1;
  }
  return count;
}

/** All providers that are actually wired in this codebase. */
export function discoverModels(): ModelRegistration[] {
  const models: ModelRegistration[] = [];
  const geminiKeys = keyCount("GEMINI_API_KEY_", "GEMINI_API_KEY");
  models.push({
    id: textModel(),
    provider: "gemini",
    displayName: `Gemini text (${textModel()})`,
    configured: true,
    available: geminiKeys > 0,
    reasoning: env("BF_GEMINI_REASONING") === "configured-reasoning" ? "configured-reasoning" : "standard",
    thinkingLevelSupport: envFlag("BF_GEMINI_THINKING_LEVEL"),
    toolCalling: true,
    jsonSchema: true,
    contextWindow: numeric("BF_GEMINI_CONTEXT_WINDOW"),
    multimodal: true,
    imageAnalysis: true,
    inputPricePerMillion: numeric("BF_GEMINI_INPUT_PRICE"),
    outputPricePerMillion: numeric("BF_GEMINI_OUTPUT_PRICE"),
    rateLimit: `${geminiKeys} key(s) — quota failover, not independent models`,
    timeoutMs: numeric("BF_GEMINI_TIMEOUT_MS") ?? 90_000,
    fallback: "cloudflare",
    note: "Tool calling is executed by the application-level decision loop (structured tool calls); native provider function calling is not claimed.",
  });

  const anthropicModel = env("ANTHROPIC_MODEL");
  const anthropicKey = env("ANTHROPIC_API_KEY");
  models.push({
    id: anthropicModel ?? "not-configured",
    provider: "anthropic",
    displayName: anthropicModel ? `Anthropic (${anthropicModel})` : "Anthropic — no model configured",
    configured: Boolean(anthropicModel && anthropicKey),
    available: Boolean(anthropicModel && anthropicKey),
    reasoning: "unknown",
    thinkingLevelSupport: false,
    toolCalling: false,
    jsonSchema: false,
    contextWindow: numeric("BF_ANTHROPIC_CONTEXT_WINDOW"),
    multimodal: false,
    imageAnalysis: false,
    inputPricePerMillion: numeric("BF_ANTHROPIC_INPUT_PRICE"),
    outputPricePerMillion: numeric("BF_ANTHROPIC_OUTPUT_PRICE"),
    rateLimit: "Provider-managed",
    timeoutMs: numeric("BF_ANTHROPIC_TIMEOUT_MS") ?? 60_000,
    fallback: "gemini",
    note: anthropicModel
      ? "HTTP Messages API adapter; enable explicitly by assigning this provider to a role."
      : "Set ANTHROPIC_MODEL to a genuine, authorised model id to enable.",
  });

  const openaiModel = env("OPENAI_MODEL");
  const openaiKey = env("OPENAI_API_KEY");
  const openaiCompatible = Boolean(openaiModel && (openaiKey || env("OPENAI_BASE_URL")));
  models.push({
    id: openaiModel ?? "not-configured",
    provider: "openai-compatible",
    displayName: openaiModel ? `OpenAI-compatible (${openaiModel})` : "OpenAI-compatible — no model configured",
    configured: openaiCompatible,
    available: openaiCompatible,
    reasoning: envFlag("BF_OPENAI_REASONING") ? "configured-reasoning" : "standard",
    thinkingLevelSupport: envFlag("BF_OPENAI_THINKING_LEVEL"),
    toolCalling: envFlag("BF_OPENAI_TOOL_CALLING"),
    jsonSchema: true,
    contextWindow: numeric("BF_OPENAI_CONTEXT_WINDOW"),
    multimodal: false,
    imageAnalysis: false,
    inputPricePerMillion: numeric("BF_OPENAI_INPUT_PRICE"),
    outputPricePerMillion: numeric("BF_OPENAI_OUTPUT_PRICE"),
    rateLimit: "Provider-managed",
    timeoutMs: numeric("BF_OPENAI_TIMEOUT_MS") ?? 60_000,
    fallback: "gemini",
    note: openaiModel
      ? "Chat Completions HTTP adapter. Set OPENAI_BASE_URL for a compatible provider."
      : "Set OPENAI_MODEL (and OPENAI_API_KEY or OPENAI_BASE_URL) to enable.",
  });

  const ollamaModel = env("OLLAMA_MODEL");
  const ollamaAvailable = Boolean(ollamaModel && (env("OLLAMA_BASE_URL") || "http://127.0.0.1:11434"));
  models.push({
    id: ollamaModel ?? "not-configured",
    provider: "ollama",
    displayName: ollamaModel ? `Ollama (${ollamaModel})` : "Ollama — no local model configured",
    configured: Boolean(ollamaModel),
    available: ollamaAvailable,
    reasoning: envFlag("BF_OLLAMA_REASONING") ? "configured-reasoning" : "standard",
    thinkingLevelSupport: false,
    toolCalling: false,
    jsonSchema: true,
    contextWindow: numeric("BF_OLLAMA_CONTEXT_WINDOW"),
    multimodal: false,
    imageAnalysis: false,
    inputPricePerMillion: 0,
    outputPricePerMillion: 0,
    rateLimit: "Local hardware",
    timeoutMs: numeric("BF_OLLAMA_TIMEOUT_MS") ?? 60_000,
    fallback: "gemini",
    note: "Local model; no remote quota. Capabilities reflect the wired HTTP adapter, not unverified model claims.",
  });

  const cfModel = env("CLOUDFLARE_TEXT_MODEL");
  // Text uses its own credentials; the image account pool must not be treated
  // as a text LLM pool. Primary credentials remain a compatible fallback.
  const cfToken = env("BF_CF_TEXT_API_TOKEN") ?? env("CLOUDFLARE_API_TOKEN");
  const cfAccount = env("BF_CF_TEXT_ACCOUNT_ID") ?? env("CLOUDFLARE_ACCOUNT_ID");
  models.push({
    id: cfModel ?? "not-configured",
    provider: "cloudflare",
    displayName: cfModel ? `Cloudflare Workers AI (${cfModel})` : "Cloudflare Workers AI — no text model configured",
    configured: Boolean(cfModel && cfToken && cfAccount),
    available: Boolean(cfModel && cfToken && cfAccount),
    reasoning: "unknown",
    thinkingLevelSupport: false,
    toolCalling: false,
    jsonSchema: false,
    contextWindow: numeric("BF_CLOUDFLARE_CONTEXT_WINDOW"),
    multimodal: false,
    imageAnalysis: false,
    inputPricePerMillion: numeric("BF_CLOUDFLARE_INPUT_PRICE"),
    outputPricePerMillion: numeric("BF_CLOUDFLARE_OUTPUT_PRICE"),
    rateLimit: "Workers AI Neurons",
    timeoutMs: numeric("BF_CLOUDFLARE_TIMEOUT_MS") ?? 60_000,
    fallback: "gemini",
    note: "Cloudflare is configured as an image fallback; text is opt-in via CLOUDFLARE_TEXT_MODEL.",
  });
  return models;
}

function envFlag(name: string): boolean {
  return env(name) === "1" || env(name) === "true";
}

const ROLE_ENV: Record<ModelRole, { provider: string; model: string }> = {
  principal: { provider: "BF_PRINCIPAL_PROVIDER", model: "BF_PRINCIPAL_MODEL" },
  research: { provider: "BF_RESEARCH_PROVIDER", model: "BF_RESEARCH_MODEL" },
  creative: { provider: "BF_CREATIVE_PROVIDER", model: "BF_CREATIVE_MODEL" },
  critic: { provider: "BF_CRITIC_PROVIDER", model: "BF_CRITIC_MODEL" },
  fast: { provider: "BF_FAST_PROVIDER", model: "BF_FAST_MODEL" },
  "naming-creative": { provider: "BF_CREATIVE_PROVIDER", model: "BF_CREATIVE_MODEL" },
  linguistic: { provider: "BF_FAST_PROVIDER", model: "BF_FAST_MODEL" },
};

function matchProvider(models: readonly ModelRegistration[], provider: string | undefined, model: string | undefined): ModelRegistration {
  const gemini = models.find((item) => item.provider === "gemini")!;
  if (provider && model) {
    const byProvider = models.find((item) => item.provider === provider && item.available);
    if (byProvider) {
      // An explicit model id from configuration is authoritative. Availability
      // is inherited from the validated provider credentials, not invented.
      return byProvider.id === model ? byProvider : { ...byProvider, id: model, note: `Explicit configured model id ${model} on ${provider}.` };
    }
    return {
      ...gemini,
      id: model,
      available: false,
      note: `Requested ${provider}:${model} is not registered. Refusing to invent a model id.`,
    };
  }
  if (model && !provider) {
    const candidate = /^([a-z-]+):(.+)$/.exec(model);
    if (candidate) return matchProvider(models, candidate[1], candidate[2]);
    return { ...gemini, id: model, available: false, note: `Model ${model} has no provider prefix. Set BF_<ROLE>_PROVIDER.` };
  }
  if (provider && !model) {
    return { ...gemini, provider: provider as ProviderId, available: false, note: `Provider ${provider} selected without a model id.` };
  }
  return gemini;
}

/** Resolve one role, degrading explicitly when the requested model is absent. */
export function resolveRole(role: ModelRole, models: readonly ModelRegistration[] = discoverModels()): ModelAssignment {
  const settings = ROLE_ENV[role];
  const requested = matchProvider(models, env(settings.provider), env(settings.model));
  const gemini = models.find((item) => item.provider === "gemini")!;
  const overridden = requested.id !== gemini.id || requested.provider !== "gemini";
  const available = requested.available;
  const degraded = overridden && !available;
  const served = available ? requested : gemini;
  return {
    role,
    provider: served.provider,
    model: served.id,
    registration: served,
    available,
    degraded,
    overridden,
    note: degraded
      ? `${requested.provider}:${requested.id} is not available; using ${served.provider}:${served.id}. Intelligence is DEGRADED, not equivalent.`
      : overridden
        ? `Explicit configured model ${served.provider}:${served.id} is active.`
        : `${served.provider}:${served.id} is the configured default for this role. A role prompt is not a different reasoning engine.`,
  };
}

/** Privacy-safe capability report: no keys, no account ids, no secrets. */
export function capabilityMatrix(): {
  models: ModelRegistration[];
  assignments: ModelAssignment[];
  disclaimer: string;
} {
  const models = discoverModels();
  return {
    models,
    assignments: (["principal", "research", "creative", "critic", "fast"] as ModelRole[])
      .map((role) => resolveRole(role, models)),
    disclaimer: "API keys provide quota failover, not distinct model capabilities. Roles differ in reasoning engine only when a real provider/model is configured. No frontier-level reasoning is claimed without an authorised model.",
  };
}
