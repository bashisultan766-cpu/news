/**
 * Capability-routed structured LLM calls.
 *
 * Every call records which provider/model actually served it. Only configured
 * models are used; an unavailable override falls back to the configured Gemini
 * text model and is explicitly marked degraded. Provider errors are mapped to
 * key-free messages.
 */

import { env } from "@/server/env";
import { GeminiClient } from "@/server/brandingStudio/geminiClient";
import { resolveRole, type ModelAssignment, type ModelRole } from "./catalog";
import { executeTextWithFailover } from "@/server/textRouter/router";
import { messageOf } from "@/server/textRouter/failure";
import { logStep } from "@/server/observability/correlation";

export type StructuredCall<T> = {
  role: ModelRole;
  label: string;
  system: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  webSearch?: boolean;
  signal?: AbortSignal;
  correlationId?: string;
  parse: (raw: unknown) => T | null;
  diagnose?: (raw: unknown) => string;
  client?: Pick<GeminiClient, "json">;
};

export type StructuredResponse<T> = {
  value: T;
  assignment: ModelAssignment;
  provider: string;
  model: string;
  degraded: boolean;
  durationMs: number;
  attempts: number;
};

function redact(message: string): string {
  return message
    .replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]")
    .replace(/[a-f0-9]{32}/gi, "[redacted-id]")
    .slice(0, 300);
}

function extractJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.search(/[[{]/);
    if (start < 0) throw new Error("No structured JSON in model response.");
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < cleaned.length; index += 1) {
      const char = cleaned[index] ?? "";
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === "{" || char === "[") depth += 1;
      else if (char === "}" || char === "]") {
        depth -= 1;
        if (depth === 0) return JSON.parse(cleaned.slice(start, index + 1));
      }
    }
    throw new Error("No complete JSON object in model response.");
  }
}

async function httpJson(input: {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs: number;
}): Promise<string> {
  const timeout = AbortSignal.timeout(input.timeoutMs);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const response = await fetch(input.url, {
    method: "POST",
    headers: { "content-type": "application/json", ...input.headers },
    body: JSON.stringify(input.body),
    signal,
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Provider HTTP ${response.status}: ${redact(text)}`);
  return text;
}

/** Call one non-Gemini adapter. These are HTTP-only, dependency-free adapters. */
async function callHttpProvider<T>(
  assignment: ModelAssignment,
  call: StructuredCall<T>,
): Promise<T> {
  const model = assignment.model;
  const system = call.system;
  const prompt = `${call.prompt}\n\nReturn ONE valid JSON object and nothing else.`;
  let rawText = "";

  if (assignment.provider === "anthropic") {
    const key = env("ANTHROPIC_API_KEY");
    if (!key) throw new Error("Anthropic API key is not configured.");
    const response = JSON.parse(await httpJson({
      url: "https://api.anthropic.com/v1/messages",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: {
        model, max_tokens: call.maxOutputTokens ?? 4096,
        temperature: call.temperature ?? 0.3, system,
        messages: [{ role: "user", content: prompt }],
      },
      signal: call.signal, timeoutMs: assignment.registration.timeoutMs,
    })) as { content?: { type?: string; text?: string }[] };
    rawText = (response.content ?? []).filter((part) => part.type === "text").map((part) => part.text ?? "").join("\n");
  } else if (assignment.provider === "openai-compatible") {
    const key = env("OPENAI_API_KEY");
    const base = (env("OPENAI_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const response = JSON.parse(await httpJson({
      url: `${base}/chat/completions`,
      headers: key ? { authorization: `Bearer ${key}` } : {},
      body: {
        model, temperature: call.temperature ?? 0.3,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      },
      signal: call.signal, timeoutMs: assignment.registration.timeoutMs,
    })) as { choices?: { message?: { content?: string } }[] };
    rawText = response.choices?.[0]?.message?.content ?? "";
  } else if (assignment.provider === "ollama") {
    const base = (env("OLLAMA_BASE_URL") ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
    const response = JSON.parse(await httpJson({
      url: `${base}/api/chat`,
      headers: {},
      body: {
        model, stream: false, format: "json",
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        options: { temperature: call.temperature ?? 0.3 },
      },
      signal: call.signal, timeoutMs: assignment.registration.timeoutMs,
    })) as { message?: { content?: string } };
    rawText = response.message?.content ?? "";
  } else if (assignment.provider === "cloudflare") {
    const token = env("BF_CF_TEXT_API_TOKEN") ?? env("CLOUDFLARE_API_TOKEN");
    const account = env("BF_CF_TEXT_ACCOUNT_ID") ?? env("CLOUDFLARE_ACCOUNT_ID");
    if (!token || !account) throw new Error("Cloudflare text credentials are not configured.");
    const response = JSON.parse(await httpJson({
      url: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
      headers: { authorization: `Bearer ${token}` },
      body: {
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        max_tokens: call.maxOutputTokens ?? 4096,
        temperature: call.temperature ?? 0.3,
      },
      signal: call.signal, timeoutMs: assignment.registration.timeoutMs,
    })) as {
      result?: {
        response?: unknown;
        choices?: { message?: { content?: string | null } }[];
      };
      resultText?: string;
    };
    const result = response.result;
    const choice = result?.choices?.[0]?.message?.content;
    if (typeof choice === "string" && choice.trim()) {
      rawText = choice;
    } else if (typeof result?.response === "string") {
      rawText = result.response;
    } else if (result?.response && typeof result.response === "object") {
      // Workers AI may return an already-parsed JSON object for `response`.
      const parsedObject = call.parse(result.response);
      if (parsedObject === null) throw new Error(`${call.label}: the model payload failed validation.`);
      return parsedObject;
    } else if (typeof response.resultText === "string") {
      rawText = response.resultText;
    } else {
      rawText = "";
    }
  } else {
    throw new Error(`Provider ${assignment.provider} has no text adapter.`);
  }

  const value = extractJson(rawText);
  const parsed = call.parse(value);
  if (parsed === null) throw new Error(`${call.label}: the model payload failed validation.`);
  return parsed;
}

/** Structured completion through the text provider router (never the image pool). */
export async function callStructured<T>(call: StructuredCall<T>): Promise<StructuredResponse<T>> {
  const started = Date.now();
  const invokeRouter = (repair: string) => {
    const effective: StructuredCall<T> = { ...call, prompt: `${call.prompt}${repair}` };
    return executeTextWithFailover<T>({
    role: call.role,
    label: call.label,
    prompt: effective.prompt,
    correlationId: call.correlationId ?? "unset",
    signal: call.signal,
    onFailure: (info, assignment) => logStep(
      "text-router", "failure",
      `${call.label}: ${assignment.provider}:${assignment.model} -> ${info.kind}: ${info.detail}`,
      info.kind,
    ),
    invoke: async (assignment) => {
      // Controlled failure injection for acceptance tests only. The fallback
      // provider is still called for real; no provider result is mocked.
      const forced = env("BF_FORCE_GEMINI_FAILURE")?.toUpperCase();
      if (assignment.provider === "gemini" && forced) {
        if (forced === "QUOTA") throw Object.assign(new Error("RESOURCE_EXHAUSTED: quota exhausted"), { status: 429 });
        if (forced === "OVERLOAD") throw Object.assign(new Error("503 high demand: model overloaded"), { status: 503 });
        if (forced === "TIMEOUT") throw Object.assign(new Error("upstream timeout"), { status: 504 });
      }
      if (assignment.provider === "gemini") {
        const client = call.client ?? new GeminiClient();
        const result = await client.json<T>({
          name: call.label,
          label: call.label,
          system: call.system,
          prompt: effective.prompt,
          model: assignment.model,
          temperature: call.temperature ?? 0.3,
          maxOutputTokens: call.maxOutputTokens ?? 4096,
          ...(call.webSearch ? { webSearch: true } : {}),
          parse: call.parse,
          ...(call.diagnose ? { diagnose: call.diagnose } : {}),
        });
        return { value: result.value, attempts: result.attempts };
      }
      return { value: await callHttpProvider(assignment, effective), attempts: 1 };
    },
  });
  };

  let invocation: Awaited<ReturnType<typeof invokeRouter>>;
  try {
    invocation = await invokeRouter("");
  } catch (error) {
    const message = messageOf(error);
    // A schema mismatch is a repairable model error, not a provider outage.
    // One guided retry keeps the task from failing on key naming drift.
    if (!/payload failed validation/i.test(message)) throw error;
    invocation = await invokeRouter(
      `\nREPAIR PASS: return ONE JSON object using EXACTLY these top-level keys and field names. ${call.diagnose ?? ""}`,
    );
  }

  const { assignment } = invocation;
  const base = resolveRole(call.role);
  return {
    value: invocation.result,
    assignment,
    provider: assignment.provider,
    model: assignment.model,
    degraded: assignment.provider !== base.provider || assignment.model !== base.model,
    durationMs: Date.now() - started,
    attempts: invocation.attempts,
  };
}
