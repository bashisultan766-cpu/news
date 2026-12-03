/**
 * Verify every configured Gemini key without generating an image.
 *
 * Mirrors geminiRotation.ts discovery: GEMINI_API_KEY (or GEMINI_API_KEY_1) is
 * slot 1, then GEMINI_API_KEY_2 … _15. Values are trimmed and de-duplicated.
 * Each key makes one minimal text request, so no image quota is consumed.
 *
 * Prints statuses only — keys are masked and never printed in full.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseEnv(contents) {
  const values = new Map();
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    let value = match[2].trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'" || quote === "`") && value.endsWith(quote)) {
      value = value.slice(1, -1);
    }
    values.set(match[1], value.trim());
  }
  return values;
}

const fileEnv = parseEnv(readFileSync(path.join(root, ".env"), "utf8"));

function envValue(name) {
  const fromProcess = process.env[name];
  if (typeof fromProcess === "string" && fromProcess.trim()) return fromProcess.trim();
  const fromFile = fileEnv.get(name);
  return fromFile && fromFile.trim() ? fromFile.trim() : undefined;
}

function maskKey(key) {
  return key.length <= 4 ? "••••" : `••••${key.slice(-4)}`;
}

const keys = [];
const seen = new Set();
for (let index = 1; index <= 15; index += 1) {
  const names = index === 1 ? ["GEMINI_API_KEY", "GEMINI_API_KEY_1"] : [`GEMINI_API_KEY_${index}`];
  let key;
  for (const name of names) {
    key = envValue(name);
    if (key) break;
  }
  if (!key || seen.has(key)) continue;
  seen.add(key);
  keys.push({ label: `gemini-key-${index}`, key });
}

const testModels = [
  ...new Set(
    [
      envValue("GEMINI_TEXT_MODEL"),
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash",
    ].filter((model) => typeof model === "string" && model.length > 0),
  ),
];

const KEY_ERROR_RE =
  /api key not valid|api[ _-]?key[ _-]?invalid|invalid api key|api key expired|unauthenticated|permission_denied|permission denied/i;
const REQUEST_TIMEOUT_MS = 20_000;

async function request(model, key) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
        generationConfig: { maxOutputTokens: 1, temperature: 0 },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  const body = await response.text().catch(() => "");
  return { status: response.status, body };
}

async function verifyKey(entry) {
  const startedAt = Date.now();
  let lastStatus = 0;
  let lastBody = "";

  for (const model of testModels) {
    let response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        response = await request(model, entry.key);
        break;
      } catch {
        if (attempt === 1) {
          return {
            key: entry.label,
            masked: maskKey(entry.key),
            status: "NETWORK_ERROR",
            latencyMs: Date.now() - startedAt,
          };
        }
      }
    }
    if (!response) continue;

    lastStatus = response.status;
    lastBody = response.body;

    if (response.status === 200) {
      return {
        key: entry.label,
        masked: maskKey(entry.key),
        status: "HEALTHY",
        model,
        http: response.status,
        latencyMs: Date.now() - startedAt,
      };
    }
    if (response.status === 404) continue;
    break;
  }

  if (lastStatus === 404) {
    return {
      key: entry.label,
      masked: maskKey(entry.key),
      status: "MODEL_UNAVAILABLE",
      http: lastStatus,
      latencyMs: Date.now() - startedAt,
    };
  }
  if (lastStatus === 429) {
    return {
      key: entry.label,
      masked: maskKey(entry.key),
      status: "QUOTA_COOLDOWN",
      http: lastStatus,
      latencyMs: Date.now() - startedAt,
    };
  }
  if (lastStatus === 401 || lastStatus === 403 || (lastStatus === 400 && KEY_ERROR_RE.test(lastBody))) {
    return {
      key: entry.label,
      masked: maskKey(entry.key),
      status: "INVALID",
      http: lastStatus,
      latencyMs: Date.now() - startedAt,
    };
  }
  return {
    key: entry.label,
    masked: maskKey(entry.key),
    status: lastStatus >= 500 ? "UNAVAILABLE" : "HTTP_ERROR",
    http: lastStatus,
    latencyMs: Date.now() - startedAt,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runner()));
  return results;
}

const rows = await mapLimit(keys, 4, verifyKey);
const summary = {
  configured: rows.length,
  healthy: rows.filter((row) => row.status === "HEALTHY").length,
  quotaCooldown: rows.filter((row) => row.status === "QUOTA_COOLDOWN").length,
  invalid: rows.filter((row) => row.status === "INVALID").length,
  other: rows.filter((row) => !["HEALTHY", "QUOTA_COOLDOWN", "INVALID"].includes(row.status)).length,
};

console.log(JSON.stringify({ ...summary, models: testModels, keys: rows }, null, 2));
process.exitCode = summary.configured > 0 && summary.healthy === summary.configured ? 0 : 1;
