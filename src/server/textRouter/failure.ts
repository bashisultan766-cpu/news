/**
 * Provider failure taxonomy.
 *
 * A 429 quota exhaustion and a 429 per-minute rate limit are NOT the same
 * failure: the first must open a model-level breaker, the second only cools a
 * key. Treating 503 overload as invalid payload (as the old pipeline did)
 * caused pointless "repair" retries against an unavailable model.
 */

export type FailureClass =
  | "QUOTA_EXHAUSTED"
  | "RATE_LIMITED"
  | "MODEL_OVERLOADED"
  | "AUTHENTICATION"
  | "BILLING_PERMISSION"
  | "INVALID_REQUEST"
  | "TIMEOUT"
  | "NETWORK_FAILURE"
  | "UNKNOWN";

export type FailureInfo = {
  kind: FailureClass;
  retryable: boolean;
  circuitScope: "none" | "key" | "model" | "provider";
  retryAfterMs?: number;
  detail: string;
};

export function retryAfterMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value * 1000;
  if (typeof value === "string") {
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Math.max(0, seconds) * 1000;
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return undefined;
}

/** Classify a provider error from HTTP status, message and optional Retry-After. */
export function classifyFailure(
  status: number | undefined,
  message: string,
  headers?: Record<string, unknown>,
): FailureInfo {
  const lower = String(message ?? "").toLowerCase();
  const after = retryAfterMs(headers?.["retry-after"] ?? headers?.["Retry-After"]);
  const base: Omit<FailureInfo, "kind" | "detail"> = {
    retryable: false, circuitScope: "none", ...(after !== undefined ? { retryAfterMs: after } : {}),
  };

  if (status === 429 || lower.includes("429") || lower.includes("rate limit") || lower.includes("resource_exhausted")) {
    const quota = /resource_exhausted|quota|daily limit|per day|exhausted|billing|limit: ?0/i.test(lower);
    return quota
      ? { ...base, kind: "QUOTA_EXHAUSTED", retryable: false, circuitScope: "model", detail: "Project/model quota exhausted — stop rotating keys." }
      : { ...base, kind: "RATE_LIMITED", retryable: true, circuitScope: "key", detail: "Per-key rate limit — cool this key and retry after the indicated delay." };
  }
  if (status === 503 || status === 502 || status === 500 || /high demand|overloaded|unavailable|temporarily/i.test(lower)) {
    return { ...base, kind: "MODEL_OVERLOADED", retryable: true, circuitScope: "provider", detail: "Model/provider overload — brief provider circuit, then retry." };
  }
  if (status === 401 || /unauthenticated|invalid api key|api key not valid|permission_denied/i.test(lower)) {
    return { ...base, kind: "AUTHENTICATION", retryable: false, circuitScope: "key", detail: "Credential rejected — mark that key invalid." };
  }
  if (status === 402 || status === 403 || /billing|permission|not allowed|forbidden|payment/i.test(lower)) {
    return { ...base, kind: "BILLING_PERMISSION", retryable: false, circuitScope: "provider", detail: "Billing or permission failure — do not retry." };
  }
  if (status === 400 || /invalid request|malformed|bad request/i.test(lower)) {
    return { ...base, kind: "INVALID_REQUEST", retryable: false, circuitScope: "none", detail: "Invalid request — fix the payload, do not retry." };
  }
  if (status === 408 || status === 504 || /timeout|timed out|abort/i.test(lower)) {
    return { ...base, kind: "TIMEOUT", retryable: true, circuitScope: "provider", detail: "Timeout — bounded retry with backoff." };
  }
  if (/network|fetch failed|enotfound|econnreset|dns/i.test(lower)) {
    return { ...base, kind: "NETWORK_FAILURE", retryable: true, circuitScope: "provider", detail: "Network failure — bounded retry." };
  }
  const safe = lower.replace(/\b(?:AIza|sk-)[-_a-zA-Z0-9]{8,}\b/g, "[redacted-key]").replace(/[a-f0-9]{32}/gi, "[redacted-id]").slice(0, 140);
  return { ...base, kind: "UNKNOWN", retryable: false, circuitScope: "none", detail: `Unclassified provider failure: ${safe}` };
}

export function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const row = error as { status?: unknown; statusCode?: unknown };
  const value = Number(row.status ?? row.statusCode);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}
