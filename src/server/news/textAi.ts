/**
 * Shared text-JSON helper for Newsroom & Revamp.
 *
 * Provider chain:
 *   1. Gemini primary (`GEMINI_TEXT_MODEL=gemini-3.5-flash-lite` via 15-key `geminiClient`)
 *   2. Cloudflare Workers AI text fallback (`CLOUDFLARE_TEXT_MODEL` across
 *      dedicated `BF_CF_TEXT_*` credentials + up to 15 Cloudflare accounts)
 */

import { listAccounts } from "@/server/brandingStudio/cloudflareAccounts";
import { geminiClient, type GeminiClient } from "@/server/brandingStudio/geminiClient";
import { env } from "@/server/env";

export type NewsJsonRequest<T> = {
  name: string;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  parse: (raw: unknown) => T | null;
  diagnose: (raw: unknown) => string;
  signal?: AbortSignal;
  client?: Pick<GeminiClient, "json">;
  allowCloudflareFallback?: boolean;
};

type CloudflareCred = { accountId: string; token: string };

function cloudflareTextCreds(): CloudflareCred[] {
  const seen = new Set<string>();
  const creds: CloudflareCred[] = [];

  const push = (accountId: string | undefined, token: string | undefined) => {
    if (!accountId || !token || seen.has(accountId)) return;
    seen.add(accountId);
    creds.push({ accountId, token });
  };

  push(
    env("BF_CF_TEXT_ACCOUNT_ID") ?? env("CLOUDFLARE_ACCOUNT_ID"),
    env("BF_CF_TEXT_API_TOKEN") ?? env("CLOUDFLARE_API_TOKEN"),
  );
  for (const account of listAccounts()) {
    push(account.accountId, account.token);
  }
  return creds;
}

function extractJsonObjectText(raw: string): string | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return cleaned.slice(start, end + 1);
}

async function runCloudflareTextJson<T>(
  input: NewsJsonRequest<T>,
): Promise<{ value: T; model: string } | null> {
  const model = env("CLOUDFLARE_TEXT_MODEL");
  const creds = cloudflareTextCreds();
  if (!model || creds.length === 0) return null;

  for (const cred of creds) {
    if (input.signal?.aborted) return null;
    try {
      const timeout = AbortSignal.timeout(input.timeoutMs ?? 45_000);
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${cred.accountId}/ai/run/${model}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cred.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messages: [
              { role: "system", content: input.system },
              { role: "user", content: `${input.prompt}\n\nReturn valid JSON only.` },
            ],
            max_tokens: input.maxOutputTokens ?? 3072,
            temperature: input.temperature ?? 0.3,
          }),
          signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
          cache: "no-store",
        },
      );
      if (!response.ok) continue;
      const payload = (await response.json().catch(() => null)) as
        | { result?: { response?: unknown } }
        | null;
      const rawText =
        typeof payload?.result?.response === "string" ? payload.result.response : "";
      if (!rawText) continue;
      const jsonText = extractJsonObjectText(rawText);
      if (!jsonText) continue;
      const parsed = input.parse(JSON.parse(jsonText));
      if (parsed !== null) {
        return { value: parsed, model };
      }
    } catch {
      // Fail over cleanly to the next Cloudflare account without leaking credentials.
    }
  }
  return null;
}

export async function generateNewsJson<T>(
  input: NewsJsonRequest<T>,
): Promise<{ value: T; model: string }> {
  const client = input.client ?? geminiClient;
  try {
    const res = await client.json<T>({
      name: input.name,
      system: input.system,
      prompt: input.prompt,
      schema: input.schema,
      temperature: input.temperature ?? 0.35,
      maxOutputTokens: input.maxOutputTokens ?? 3072,
      parse: input.parse,
      diagnose: input.diagnose,
    });
    return { value: res.value, model: res.model };
  } catch (geminiError) {
    if (input.signal?.aborted) throw geminiError;
    if (input.allowCloudflareFallback === false) throw geminiError;
    const cf = await runCloudflareTextJson(input);
    if (cf) return cf;
    throw geminiError;
  }
}
