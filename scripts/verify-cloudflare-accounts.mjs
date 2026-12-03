/**
 * Verify configured Cloudflare accounts WITHOUT generating any image.
 *
 * Uses read-only REST endpoints only, so no Workers AI Neurons are consumed.
 * Prints statuses only — never account ids or tokens.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = readFileSync(path.join(root, ".env"), "utf8");

function envValue(...names) {
  for (const name of names) {
    const match = env.match(new RegExp(`^${name}=(.*)$`, "m"));
    if (match) {
      const value = match[1].trim();
      if (value) return value;
    }
  }
  return undefined;
}

const ACCOUNT_RE = /^[a-f0-9]{32}$/i;
const accounts = [];
for (let index = 1; index <= 15; index += 1) {
  const id =
    index === 1
      ? envValue("CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_1_ACCOUNT_ID")
      : envValue(`CLOUDFLARE_${index}_ACCOUNT_ID`);
  const token =
    index === 1
      ? envValue("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_1_API_TOKEN")
      : envValue(`CLOUDFLARE_${index}_API_TOKEN`);
  accounts.push({ label: `Cloudflare ${index}`, id, token });
}

let ok = 0;
let configured = 0;
const rows = [];

for (const account of accounts) {
  if (!account.id || !account.token) {
    rows.push({ account: account.label, result: "NOT_CONFIGURED" });
    continue;
  }
  configured += 1;
  if (!ACCOUNT_RE.test(account.id)) {
    rows.push({ account: account.label, result: "INVALID_ACCOUNT_ID_FORMAT" });
    continue;
  }

  try {
    // A deliberately invalid model name authenticates the account+token pair
    // but never runs a model, so zero Neurons are consumed. A 400/404 with a
    // model error code means the pair is valid; 401/403 means it is not.
    const url = `https://api.cloudflare.com/client/v4/accounts/${account.id}/ai/run/@cf/invalid/nonexistent-model`;
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "x" }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => null);
    const codes = Array.isArray(body?.errors) ? body.errors.map((error) => error?.code) : [];
    const authenticated =
      response.status === 400 || response.status === 404
        ? codes.includes(7000) || codes.includes(10001) || codes.includes(10000)
        : false;
    const result = authenticated
      ? "OK"
      : response.status === 401 || response.status === 403
        ? "TOKEN_INVALID_OR_NO_ACCESS"
        : response.status === 429
          ? "RATE_LIMITED"
          : `HTTP_${response.status}`;
    if (result === "OK") ok += 1;
    rows.push({ account: account.label, result });
  } catch {
    rows.push({ account: account.label, result: "NETWORK_ERROR" });
  }
}

console.log(JSON.stringify({ configured, verified: ok, failed: configured - ok, accounts: rows }, null, 2));
process.exitCode = configured > 0 && ok === configured ? 0 : 1;
