import { NextResponse } from "next/server";
import { authStatus } from "@/server/auth";
import { breakerSnapshot } from "@/server/textRouter/breaker";
import { probeAllTextProviders } from "@/server/textRouter/availability";
import { capabilityMatrix } from "@/server/intelligence/catalog";
import { recentExecutionTraces } from "@/server/intelligence/trace";
import { isResearchEngineAvailable } from "@/server/research/agentReach";
import { researchEngineUrl } from "@/server/research/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Safe development diagnostics: ids, model ids, breaker states, outcomes.
 * No prompts, keys, account ids or chain-of-thought are returned.
 */
export async function GET(request: Request) {
  const auth = authStatus(request);
  if (auth.required && !auth.authenticated) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const models = capabilityMatrix().models;
  const [engine, probes, traces, usageRaw] = await Promise.all([
    isResearchEngineAvailable(),
    probeAllTextProviders(models),
    recentExecutionTraces(8),
    (async () => {
      const dir = env("BF_INTELLIGENCE_DATA_DIR") ? path.resolve(env("BF_INTELLIGENCE_DATA_DIR")!) : path.join(process.cwd(), "data", "intelligence");
      try {
        const text = await readFile(path.join(dir, "text-usage.jsonl"), "utf8");
        return text.trim().split(/\r?\n/).filter(Boolean).slice(-40).map((line) => JSON.parse(line) as Record<string, unknown>);
      } catch {
        return [];
      }
    })(),
  ]);
  return NextResponse.json({
    mode: "safe-diagnostics",
    researchEngine: {
      configuredUrl: researchEngineUrl(),
      processOnline: engine,
      note: "Liveness only. It does not prove search providers are healthy or results are relevant.",
    },
    text: {
      models: models.map((model) => ({ provider: model.provider, model: model.id, available: model.available, configured: model.configured, note: model.note })),
      probes,
      breakers: breakerSnapshot(),
      usage: usageRaw,
    },
    traces: traces.map((trace) => ({
      id: trace.id, label: trace.label, correlationId: trace.correlationId, ids: trace.ids,
      researchCalls: trace.researchCalls, validation: trace.validation,
      models: trace.models, durationMs: trace.durationMs,
      steps: trace.entries.map((entry) => ({
        phase: entry.phase, action: entry.action, detail: entry.detail,
        durationMs: entry.durationMs, validation: entry.validation, failure: entry.failure,
      })),
    })),
  });
}
