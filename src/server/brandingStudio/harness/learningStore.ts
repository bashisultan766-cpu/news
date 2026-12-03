/**
 * Self-Training Learning Engine.
 *
 * Persists two cross-session signals:
 *  - Critic rejection lessons (failure pattern + concrete fix)
 *  - Winning patterns from Lock / Customize decisions
 *
 * Lessons are injected into Logo Craft, Prompt Master and the Critic on every
 * subsequent run. `promoteLessonsToSkills` writes high-confidence lessons into
 * versioned Markdown field notes with backups and cache invalidation.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/server/env";
import type { LogoTechniqueId } from "@/lib/brandingStudio/studioTypes";

const SCHEMA = 2;
const MAX_REJECTIONS = 80;
const MAX_WINS = 80;

type Rejection = {
  id: string;
  technique: string;
  industry: string;
  pattern: string;
  fix: string;
  score: number;
  createdAt: string;
  confidence: number;
};

type Win = {
  id: string;
  technique: string;
  industry: string;
  signal: "lock" | "customize";
  structure: string;
  promptPattern: string;
  createdAt: string;
  confidence: number;
};

type LearningFile = {
  schema: 2;
  rejections: Rejection[];
  wins: Win[];
  updatedAt: string;
};

let cache: LearningFile | null = null;
let writeChain: Promise<void> = Promise.resolve();

function file(): string {
  const configured = env("BRANDING_DATA_DIR");
  const dir = configured ? path.resolve(configured) : path.join(process.cwd(), "data", "branding");
  return path.join(dir, "skill-evolution.json");
}

function empty(): LearningFile {
  return { schema: SCHEMA, rejections: [], wins: [], updatedAt: new Date().toISOString() };
}

async function read(): Promise<LearningFile> {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(await readFile(file(), "utf8"));
    if (parsed && typeof parsed === "object") {
      const row = parsed as Partial<LearningFile>;
      if (row.schema === SCHEMA) {
        cache = {
          schema: SCHEMA,
          rejections: Array.isArray(row.rejections) ? row.rejections.slice(-MAX_REJECTIONS) : [],
          wins: Array.isArray(row.wins) ? row.wins.slice(-MAX_WINS) : [],
          updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date().toISOString(),
        };
        return cache;
      }
    }
  } catch {
    // Missing or corrupt evolution data starts fresh; nothing is fabricated.
  }
  cache = empty();
  return cache;
}

async function commit(next: LearningFile): Promise<void> {
  const job = writeChain.then(async () => {
    const target = file();
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      next.updatedAt = new Date().toISOString();
      await writeFile(temp, JSON.stringify(next, null, 2), "utf8");
      await rename(temp, target);
      cache = next;
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  });
  writeChain = job.catch(() => undefined);
  await job;
}

const short = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

export async function recordRejection(input: {
  technique: string;
  industry: string;
  issues: string[];
  fix: string;
  score: number;
}): Promise<void> {
  const current = await read();
  const pattern = short(input.issues.join(" | "), 400);
  if (!pattern) return;
  const duplicate = current.rejections.find((item) =>
    item.technique === input.technique && item.pattern.toLowerCase() === pattern.toLowerCase(),
  );
  if (duplicate) {
    duplicate.confidence = Math.min(1, duplicate.confidence + 0.2);
    duplicate.createdAt = new Date().toISOString();
  } else {
    current.rejections.push({
      id: `rej_${randomUUID()}`,
      technique: short(input.technique, 60),
      industry: short(input.industry, 80),
      pattern,
      fix: short(input.fix, 400),
      score: input.score,
      createdAt: new Date().toISOString(),
      confidence: 0.5,
    });
  }
  current.rejections = current.rejections.slice(-MAX_REJECTIONS);
  await commit(current);
}

export async function recordWin(input: {
  technique: string;
  industry: string;
  signal: "lock" | "customize";
  structure: string;
  promptPattern: string;
}): Promise<void> {
  const current = await read();
  const structure = short(input.structure, 400);
  const duplicate = current.wins.find((item) =>
    item.technique === input.technique && item.structure.toLowerCase() === structure.toLowerCase(),
  );
  if (duplicate) {
    duplicate.confidence = Math.min(1, duplicate.confidence + (input.signal === "lock" ? 0.3 : 0.15));
    duplicate.createdAt = new Date().toISOString();
  } else {
    current.wins.push({
      id: `win_${randomUUID()}`,
      technique: short(input.technique, 60),
      industry: short(input.industry, 80),
      signal: input.signal,
      structure,
      promptPattern: short(input.promptPattern, 500),
      createdAt: new Date().toISOString(),
      confidence: input.signal === "lock" ? 0.7 : 0.5,
    });
  }
  current.wins = current.wins.slice(-MAX_WINS);
  await commit(current);
}

/** Pick the most relevant learned lessons for this technique/industry. */
export async function relevantLessons(input: {
  technique?: string;
  industry?: string;
  intent?: string;
  limit?: number;
}): Promise<string> {
  const current = await read();
  const limit = Math.max(1, Math.min(12, input.limit ?? 6));
  const score = (row: { technique: string; industry: string; confidence: number }) =>
    row.confidence +
    (input.technique && row.technique === input.technique ? 1 : 0) +
    (input.industry && row.industry.toLowerCase() === input.industry.toLowerCase() ? 0.6 : 0);
  const rejections = current.rejections.slice().sort((a, b) => score(b) - score(a)).slice(0, limit);
  const wins = current.wins.slice().sort((a, b) => score(b) - score(a)).slice(0, limit);
  const lines = [
    ...rejections.map((item) => `REJECTED ${item.technique} (${item.score}/10): ${item.pattern}. Fix: ${item.fix}`),
    ...wins.map((item) => `WINNING ${item.technique} (${item.signal}): ${item.structure}. Prompt pattern: ${item.promptPattern}`),
  ];
  return lines.length ? `LEARNED FIELD LESSONS:\n- ${lines.join("\n- ")}` : "";
}

export async function learningStatus() {
  const current = await read();
  return {
    rejections: current.rejections.length,
    wins: current.wins.length,
    updatedAt: current.updatedAt,
  };
}

const TECHNIQUE_SKILL: Record<string, string> = {
  interlocking: "logo-geometry-and-ligatures.md",
  "negative-space": "logo-geometry-and-ligatures.md",
  "neo-geometric": "logo-geometry-and-ligatures.md",
  "bespoke-wordmark": "typography-and-brand-voice.md",
  pictorial: "logo-geometry-and-ligatures.md",
  "modular-emblem": "supergraphics-and-brand-shapes.md",
};

const SECTION_START = "## Learned Field Notes (Auto-Evolved)";

/** Controlled promotion of high-confidence lessons into versioned skill files. */
export async function promoteLessonsToSkills(): Promise<{ updated: string[]; backups: string[] }> {
  const current = await read();
  const groups = new Map<string, string[]>();
  for (const row of current.rejections.filter((item) => item.confidence >= 0.7)) {
    const target = TECHNIQUE_SKILL[row.technique] ?? "cloudflare-image-prompting.md";
    const line = `- Rejected (${row.score}/10, ${row.technique}): ${row.pattern}. Fix: ${row.fix}`;
    groups.set(target, [...(groups.get(target) ?? []), line]);
  }
  for (const row of current.wins.filter((item) => item.confidence >= 0.7)) {
    const target = TECHNIQUE_SKILL[row.technique] ?? "cloudflare-image-prompting.md";
    const line = `- Winning ${row.technique} (${row.signal}): ${row.structure}. Pattern: ${row.promptPattern}`;
    groups.set(target, [...(groups.get(target) ?? []), line]);
  }

  const skillsDir = path.join(process.cwd(), "src", "server", "brandingStudio", "harness", "skills");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const updated: string[] = [];
  const backups: string[] = [];

  for (const [name, lines] of groups) {
    const target = path.join(skillsDir, name);
    let original = "";
    try {
      original = await readFile(target, "utf8");
    } catch {
      continue;
    }
    const backup = `${target}.bak.${stamp}`;
    await writeFile(backup, original, "utf8");
    backups.push(backup);
    const withoutSection = original.split(SECTION_START)[0]!.trimEnd();
    const section = `${SECTION_START}\n\n${[...new Set(lines)].slice(-30).join("\n")}\n`;
    await writeFile(target, `${withoutSection}\n\n${section}\n`, "utf8");
    updated.push(name);
  }

  if (updated.length) {
    const { invalidateAll } = await import("./skillRegistry");
    invalidateAll();
  }
  return { updated, backups };
}

/** Test helper: drop the in-memory cache without deleting persisted lessons. */
export function clearLearningCache(): void {
  cache = null;
}

/** Test helper. */
export async function resetLearningStore(): Promise<void> {
  cache = null;
  writeChain = Promise.resolve();
  await rm(file(), { force: true }).catch(() => undefined);
}
