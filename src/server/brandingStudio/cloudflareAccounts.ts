/**
 * Cloudflare account discovery for the Branding Studio.
 *
 * Up to 15 accounts can be configured: the legacy primary pair plus
 * CLOUDFLARE_2_* … CLOUDFLARE_15_*. Accounts are read from env on every call —
 * nothing is cached, and no credential is ever returned to a route or log.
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

type AccountKeys = {
  label: string;
  id: string;
  token: string;
  model: string;
  steps: string;
};

function keysFor(index: number): AccountKeys {
  if (index === 1) {
    return {
      label: "primary",
      id: "CLOUDFLARE_ACCOUNT_ID",
      token: "CLOUDFLARE_API_TOKEN",
      model: "CLOUDFLARE_IMAGE_MODEL",
      steps: "CLOUDFLARE_IMAGE_STEPS",
    };
  }
  return {
    label: `Cloudflare ${index}`,
    id: `CLOUDFLARE_${index}_ACCOUNT_ID`,
    token: `CLOUDFLARE_${index}_API_TOKEN`,
    model: `CLOUDFLARE_${index}_IMAGE_MODEL`,
    steps: `CLOUDFLARE_${index}_IMAGE_STEPS`,
  };
}

/** Accept both the legacy primary names and the numbered CLOUDFLARE_1_* form. */
function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = env(name);
    if (value) return value;
  }
  return undefined;
}

function valuesFor(index: number) {
  const keys = keysFor(index);
  if (index === 1) {
    return {
      label: keys.label,
      id: firstEnv(keys.id, "CLOUDFLARE_1_ACCOUNT_ID"),
      token: firstEnv(keys.token, "CLOUDFLARE_1_API_TOKEN"),
      model: firstEnv(keys.model, "CLOUDFLARE_1_IMAGE_MODEL"),
      steps: firstEnv(keys.steps, "CLOUDFLARE_1_IMAGE_STEPS"),
    };
  }
  return {
    label: keys.label,
    id: env(keys.id),
    token: env(keys.token),
    model: env(keys.model),
    steps: env(keys.steps),
  };
}

function parseModel(value: string | undefined): string | undefined {
  return value && MODEL_RE.test(value) ? value : undefined;
}

function parseSteps(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(MAX_STEPS, Math.round(parsed)));
}

export function cloudflareModel(): string {
  return parseModel(env("CLOUDFLARE_IMAGE_MODEL")) ?? DEFAULT_CLOUDFLARE_MODEL;
}

export function cloudflareSteps(): number {
  return parseSteps(env("CLOUDFLARE_IMAGE_STEPS"), DEFAULT_CLOUDFLARE_STEPS);
}

/** Ordered, validated accounts. Invalid or duplicate entries are skipped. */
export function listAccounts(): CloudflareAccount[] {
  const globalModel = cloudflareModel();
  const globalSteps = cloudflareSteps();
  const seen = new Set<string>();
  const accounts: CloudflareAccount[] = [];

  for (let index = 1; index <= MAX_CLOUDFLARE_ACCOUNTS; index += 1) {
    const { label, id: accountId, token, model, steps } = valuesFor(index);
    if (!accountId || !token) continue;
    if (!ACCOUNT_RE.test(accountId) || seen.has(accountId)) continue;
    seen.add(accountId);

    accounts.push({
      label,
      accountId,
      token,
      model: parseModel(model) ?? globalModel,
      steps: parseSteps(steps, globalSteps),
    });
  }

  return accounts;
}
