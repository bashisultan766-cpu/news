import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BrandKit } from "@/lib/brandingStudio/types";
import { buildBrandBookHtml, buildBrandBookJson } from "@/lib/brandingStudio/export";
import { env, envFlag } from "@/server/env";
import { buildKitPrompt } from "../brandKit";
import { mapGeminiError } from "../gemini";
import { buildSuggestPrompt } from "../nameSuggestions";
import { buildStrategistPrompt } from "../harness/agents/brandStrategist";

const SECRETS = [
  "gemini-key-do-not-echo-123",
  "cf-token-do-not-echo-456",
  "0123456789abcdef0123456789abcdef",
];
const ENV_KEYS = ["GEMINI_API_KEY", "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "FEATURE_FLAG_TEST"];
let savedEnv: Record<string, string | undefined> = {};

const kit: BrandKit = {
  id: "kit_secret1",
  profile: {
    name: "Aurora Field", industry: "Apparel", audience: "Hikers", vibe: "Bold Tech",
    colors: "#101820", description: "Technical outerwear for commutes.",
  },
  taglines: ["One", "Two", "Three", "Four", "Five"],
  palette: [
    { role: "Primary", hex: "#101820", name: "Midnight", usage: "Buttons" },
    { role: "Secondary", hex: "#253B4A", name: "Slate", usage: "Panels" },
    { role: "Accent", hex: "#35D0BA", name: "Aurora", usage: "CTAs" },
    { role: "Background", hex: "#F2F5F8", name: "Paper", usage: "Backgrounds" },
    { role: "Dark", hex: "#0B0F14", name: "Ink", usage: "Copy" },
    { role: "Highlight", hex: "#FFB347", name: "Ember", usage: "Badges" },
  ],
  fonts: { display: "Space Grotesk", heading: "Manrope", body: "Inter", note: "" },
  voice: "Confident and practical without shouting.",
  model: "test-model",
  createdAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.GEMINI_API_KEY = SECRETS[0];
  process.env.CLOUDFLARE_API_TOKEN = SECRETS[1];
  process.env.CLOUDFLARE_ACCOUNT_ID = SECRETS[2];
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

async function sourceFiles(directory: string): Promise<string[]> {
  const output: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      output.push(...await sourceFiles(full));
    } else if (entry.name.endsWith(".ts")) {
      output.push(full);
    }
  }
  return output;
}

describe("credentials stay on the server", () => {
  it("env() trims blanks and envFlag() parses the same values as providers/config", () => {
    process.env.FEATURE_FLAG_TEST = "  YES  ";
    expect(env("FEATURE_FLAG_TEST")).toBe("YES");
    expect(envFlag("FEATURE_FLAG_TEST", false)).toBe(true);
    process.env.FEATURE_FLAG_TEST = "   ";
    expect(env("FEATURE_FLAG_TEST")).toBeUndefined();
    expect(envFlag("FEATURE_FLAG_TEST", true)).toBe(true);
    process.env.FEATURE_FLAG_TEST = "off";
    expect(envFlag("FEATURE_FLAG_TEST", true)).toBe(false);
    process.env.FEATURE_FLAG_TEST = "maybe";
    expect(envFlag("FEATURE_FLAG_TEST", true)).toBe(true);
  });

  it("never echoes a key from prompts, exports or errors", () => {
    const outputs = [
      buildKitPrompt(kit.profile),
      buildSuggestPrompt({ description: "x", industry: "y", audience: "z" }),
      buildStrategistPrompt({ profile: kit.profile, instructions: "", skills: "" }),
      buildBrandBookHtml(kit),
      buildBrandBookJson(kit),
      mapGeminiError(new Error("401 invalid api key")).message,
    ].join("\n");
    for (const secret of SECRETS) expect(outputs).not.toContain(secret);
  });

  it("owns no import from providers/config and no console logging", async () => {
    const root = process.cwd();
    const files = [
      ...await sourceFiles(path.join(root, "src", "server", "brandingStudio")),
      ...await sourceFiles(path.join(root, "src", "app", "api", "branding")),
      path.join(root, "src", "server", "env.ts"),
    ];
    for (const file of files) {
      const source = await readFile(file, "utf8");
      expect(source, file).not.toMatch(/from\s+["']@\/server\/providers\/config["']/);
      expect(source, file).not.toMatch(/console\.(log|debug|info)\s*\(/);
    }
  });
});
