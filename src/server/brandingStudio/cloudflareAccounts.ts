/**
 * Cloudflare account discovery for the Branding Studio.
 *
 * One loader owns every supported .env shape, up to 15 credential pairs:
 *  - CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN (slot 1)
 *  - CLOUDFLARE_ACCOUNT_ID_1 + CLOUDFLARE_API_TOKEN_1 … _15
 *  - CLOUDFLARE_1_ACCOUNT_ID + CLOUDFLARE_1_API_TOKEN … CLOUDFLARE_15_*
 *    (legacy prefix-number form, still accepted)
 *  - CLOUDFLARE_ACCOUNTS as a JSON array of objects or [id, token] tuples
 *  - CLOUDFLARE_ACCOUNT_IDS + CLOUDFLARE_API_TOKENS as comma-separated lists
 *
 * Accounts are read from env on every call — nothing is cached, and no
 * credential is ever returned to a route or log.
 */

import { env } from "@/server/env";

const ACCOUNT_RE = /^[a-f0-9]{32}$/i;
const MODEL_RE = /^@cf\/[a-z0-9-]+\/[a-zA-Z0-9._-]+$/;
/** High-detail studio model used only when every Gemini key is unavailable. */
export const DEFAULT_CLOUDFLARE_MODEL = "@cf/black-forest-labs/flux-2-dev";
export const DEFAULT_CLOUDFLARE_STEPS = 20;
const MAX_STEPS = 40;
export const MAX_CLOUDFLARE_ACCOUNTS = 15;

export type CloudflareAccount = {
  /** Log-safe label, e.g. "primary" or "Cloudflare 2". Never an id or token. */
  label: string;
  accountId: string;
  token: string;
  model: string;
  steps: number;
};

type AccountCandidate = {
  label?: string;
  id?: string;
  token?: string;
  model?: string;
  steps?: string | number;
};

type SlotNames = {
  label: string;
  id: string[];
  token: string[];
  model: string[];
  steps: string[];
};

function firstEnv(names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = env(name);
    if (value) return value;
  }
  return undefined;
}

/**
 * Both numbered orders are accepted. The suffix form is preferred for new
 * configs; the prefix form keeps every existing `.env` working unchanged.
 */
function slotNames(index: number): SlotNames {
  if (index === 1) {
    return {
      label: "primary",
      id: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ACCOUNT_ID_1", "CLOUDFLARE_1_ACCOUNT_ID"],
      token: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_API_TOKEN_1", "CLOUDFLARE_1_API_TOKEN"],
      model: ["CLOUDFLARE_IMAGE_MODEL", "CLOUDFLARE_IMAGE_MODEL_1", "CLOUDFLARE_1_IMAGE_MODEL"],
      steps: ["CLOUDFLARE_IMAGE_STEPS", "CLOUDFLARE_IMAGE_STEPS_1", "CLOUDFLARE_1_IMAGE_STEPS"],
    };
  }
  return {
    label: `Cloudflare ${index}`,
    id: [`CLOUDFLARE_ACCOUNT_ID_${index}`, `CLOUDFLARE_${index}_ACCOUNT_ID`],
    token: [`CLOUDFLARE_API_TOKEN_${index}`, `CLOUDFLARE_${index}_API_TOKEN`],
    model: [`CLOUDFLARE_IMAGE_MODEL_${index}`, `CLOUDFLARE_${index}_IMAGE_MODEL`],
    steps: [`CLOUDFLARE_IMAGE_STEPS_${index}`, `CLOUDFLARE_${index}_IMAGE_STEPS`],
  };
}

function candidateForSlot(index: number): AccountCandidate {
  const names = slotNames(index);
  return {
    label: names.label,
    id: firstEnv(names.id),
    token: firstEnv(names.token),
    model: firstEnv(names.model),
    steps: firstEnv(names.steps),
  };
}

function parseModel(value: string | undefined): string | undefined {
  return value && MODEL_RE.test(value) ? value : undefined;
}

function parseSteps(value: string | number | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(MAX_STEPS, Math.round(parsed)));
}

function stringField(row: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function candidateFromJson(value: unknown): AccountCandidate | null {
  if (Array.isArray(value)) {
    const [id, token, model, steps] = value;
    return {
      ...(typeof id === "string" && id.trim() ? { id: id.trim() } : {}),
      ...(typeof token === "string" && token.trim() ? { token: token.trim() } : {}),
      ...(typeof model === "string" && model.trim() ? { model: model.trim() } : {}),
      ...(typeof steps === "string" || typeof steps === "number" ? { steps } : {}),
    };
  }
  if (typeof value === "string") {
    const separator = value.includes(":") ? ":" : value.includes("|") ? "|" : null;
    if (!separator) return null;
    const [id, token] = value.split(separator);
    return id?.trim() && token?.trim() ? { id: id.trim(), token: token.trim() } : null;
  }
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    ...(stringField(row, ["accountId", "account_id", "id", "CLOUDFLARE_ACCOUNT_ID"])
      ? { id: stringField(row, ["accountId", "account_id", "id", "CLOUDFLARE_ACCOUNT_ID"]) }
      : {}),
    ...(stringField(row, ["apiToken", "api_token", "token", "CLOUDFLARE_API_TOKEN"])
      ? { token: stringField(row, ["apiToken", "api_token", "token", "CLOUDFLARE_API_TOKEN"]) }
      : {}),
    ...(stringField(row, ["model", "imageModel", "CLOUDFLARE_IMAGE_MODEL"])
      ? { model: stringField(row, ["model", "imageModel", "CLOUDFLARE_IMAGE_MODEL"]) }
      : {}),
    ...(stringField(row, ["label", "name"]) ? { label: stringField(row, ["label", "name"]) } : {}),
    ...(typeof row.steps === "number" || typeof row.steps === "string" ? { steps: row.steps } : {}),
  };
}

/** Optional JSON-array form: [{"accountId":"…","apiToken":"…"}, …]. */
function candidatesFromJson(): AccountCandidate[] {
  const raw = env("CLOUDFLARE_ACCOUNTS");
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      const candidate = candidateFromJson(entry);
      return candidate ? [candidate] : [];
    });
  } catch {
    return [];
  }
}

function commaList(name: string): string[] {
  const raw = env(name);
  if (!raw) return [];
  return raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/**
 * Optional aligned comma-separated form: ids and tokens in matching order.
 * `CLOUDFLARE_ACCOUNT_IDS` + `CLOUDFLARE_API_TOKENS`.
 */
function candidatesFromLists(): AccountCandidate[] {
  const ids = commaList("CLOUDFLARE_ACCOUNT_IDS");
  const tokens = commaList("CLOUDFLARE_API_TOKENS");
  const count = Math.min(ids.length, tokens.length, MAX_CLOUDFLARE_ACCOUNTS);
  return Array.from({ length: count }, (_, index) => ({
    id: ids[index],
    token: tokens[index],
  }));
}

export function cloudflareModel(): string {
  return (
    parseModel(firstEnv(["CLOUDFLARE_IMAGE_MODEL", "CLOUDFLARE_IMAGE_MODEL_1", "CLOUDFLARE_1_IMAGE_MODEL"])) ??
    DEFAULT_CLOUDFLARE_MODEL
  );
}

export function cloudflareSteps(): number {
  return parseSteps(
    firstEnv(["CLOUDFLARE_IMAGE_STEPS", "CLOUDFLARE_IMAGE_STEPS_1", "CLOUDFLARE_1_IMAGE_STEPS"]),
    DEFAULT_CLOUDFLARE_STEPS,
  );
}

/** Ordered, validated accounts. Invalid or duplicate entries are skipped. */
export function listAccounts(): CloudflareAccount[] {
  const globalModel = cloudflareModel();
  const globalSteps = cloudflareSteps();
  const seen = new Set<string>();
  const accounts: CloudflareAccount[] = [];

  const push = (candidate: AccountCandidate): void => {
    if (accounts.length >= MAX_CLOUDFLARE_ACCOUNTS) return;
    const accountId = candidate.id;
    const token = candidate.token;
    if (!accountId || !token) return;
    if (!ACCOUNT_RE.test(accountId) || seen.has(accountId)) return;
    seen.add(accountId);
    accounts.push({
      label: candidate.label ?? `Cloudflare ${accounts.length + 1}`,
      accountId,
      token,
      model: parseModel(candidate.model) ?? globalModel,
      steps: parseSteps(candidate.steps, globalSteps),
    });
  };

  for (let index = 1; index <= MAX_CLOUDFLARE_ACCOUNTS; index += 1) {
    push(candidateForSlot(index));
  }
  for (const candidate of candidatesFromJson()) push(candidate);
  for (const candidate of candidatesFromLists()) push(candidate);

  return accounts;
}
