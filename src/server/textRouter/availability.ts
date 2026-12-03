/**
 * Real availability validation for optional text providers.
 *
 * Configuration presence is not proof a text model works. Ollama is probed via
 * its local tag list; Cloudflare Workers AI is probed with a minimal text
 * generation (only when a text model is explicitly configured). The image Flux
 * model is never treated as a text LLM.
 */

import { env } from "@/server/env";
import type { ModelRegistration } from "@/server/intelligence/catalog";

export type ProbeResult = { provider: string; available: boolean; reason: string; latencyMs: number };

const IMAGE_ONLY_PATTERN = /image|flux|imagen|dall|stable-diffusion|sdxl/i;

async function probe(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  return fetch(url, { ...init, signal, cache: "no-store" });
}

export async function probeTextProvider(model: ModelRegistration): Promise<ProbeResult> {
  const started = Date.now();
  const latency = (): number => Date.now() - started;
  if (IMAGE_ONLY_PATTERN.test(model.id)) {
    return { provider: model.provider, available: false, reason: `${model.id} is an image model, not a text LLM.`, latencyMs: latency() };
  }
  if (!model.configured) {
    return { provider: model.provider, available: false, reason: "No authorised model id/credentials configured.", latencyMs: latency() };
  }
  try {
    if (model.provider === "ollama") {
      const base = (env("OLLAMA_BASE_URL") ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
      const response = await probe(`${base}/api/tags`, {}, 4_000);
      if (!response.ok) return { provider: model.provider, available: false, reason: `Ollama tags HTTP ${response.status}.`, latencyMs: latency() };
      const body = await response.json() as { models?: { name?: string }[] };
      const names = (body.models ?? []).map((item) => item.name ?? "");
      const found = names.some((name) => name === model.id || name.startsWith(`${model.id}:`));
      return { provider: model.provider, available: found, reason: found ? "Local model present." : `Model ${model.id} not present in Ollama.`, latencyMs: latency() };
    }
    if (model.provider === "cloudflare") {
      const token = env("BF_CF_TEXT_API_TOKEN") ?? env("CLOUDFLARE_API_TOKEN");
      const account = env("BF_CF_TEXT_ACCOUNT_ID") ?? env("CLOUDFLARE_ACCOUNT_ID");
      if (!token || !account) return { provider: model.provider, available: false, reason: "Cloudflare text credentials absent.", latencyMs: latency() };
      const response = await probe(
        `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model.id}`,
        { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ prompt: "Reply with OK.", max_tokens: 8 }) },
        12_000,
      );
      if (!response.ok) return { provider: model.provider, available: false, reason: `Workers AI text probe HTTP ${response.status}.`, latencyMs: latency() };
      return { provider: model.provider, available: true, reason: "Workers AI text model responded.", latencyMs: latency() };
    }
    if (model.provider === "gemini") {
      return { provider: model.provider, available: true, reason: "Gemini SDK adapter configured; health checked on first request.", latencyMs: latency() };
    }
    // Anthropic/OpenAI-compatible probes would spend billed tokens; presence of
    // a genuine model id plus credential is the honest local signal.
    return { provider: model.provider, available: model.configured, reason: "Configured; no probe sent to avoid billing. First live call validates.", latencyMs: latency() };
  } catch (error) {
    return { provider: model.provider, available: false, reason: `Probe failed: ${error instanceof Error ? error.message.slice(0, 120) : "network error"}.`, latencyMs: latency() };
  }
}

export async function probeAllTextProviders(models: readonly ModelRegistration[]): Promise<ProbeResult[]> {
  return Promise.all(models.filter((model) => model.configured || model.provider === "ollama").map((model) => probeTextProvider(model)));
}
