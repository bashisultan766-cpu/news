import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  continualStatus,
  focusedDigest,
  recordBrandL2,
  recordLesson,
  recordRefinement,
  resetContinualHarness,
  restoreSnapshot,
  rollbackRefinement,
  snapshot,
} from "../continualHarness";

let original: string | undefined;
let dir: string;

beforeEach(async () => {
  original = process.env.BRANDING_DATA_DIR;
  dir = await mkdtemp(path.join(os.tmpdir(), "brand-harness-"));
  process.env.BRANDING_DATA_DIR = dir;
  await resetContinualHarness();
});

afterEach(async () => {
  await resetContinualHarness();
  if (original === undefined) delete process.env.BRANDING_DATA_DIR;
  else process.env.BRANDING_DATA_DIR = original;
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
});

describe("Continual Harness (versioned state + rollback)", () => {
  it("versions a refinement and rolls it back with a before/after snapshot", async () => {
    const first = await recordRefinement({
      kind: "prompt", title: "Shared-stem rule", content: "Fuse initials on one stem.", reason: "winning lock",
    });
    expect(first.applied.action).toBe("create");
    expect(first.applied.after?.version).toBe(1);

    const second = await recordRefinement({
      kind: "prompt", title: "Shared-stem rule", content: "Fuse initials on one stem, cut one counter.", reason: "refined",
    });
    expect(second.applied.after?.version).toBe(2);

    expect(await rollbackRefinement(second.id)).toBe(true);
    const digest = await focusedDigest({ query: "shared stem" });
    expect(digest).toContain("Fuse initials on one stem.");
    expect(digest).not.toContain("cut one counter");
  });

  it("refuses to roll back when the entry changed after the refinement", async () => {
    const event = await recordRefinement({
      kind: "memory", title: "Counter lesson", content: "Carve one counter.", reason: "critic rejection",
    });
    await recordRefinement({
      kind: "memory", title: "Counter lesson", content: "Carve two counters.", reason: "later refinement",
    });
    expect(await rollbackRefinement(event.id)).toBe(false);
  });

  it("snapshots and restores the full state", async () => {
    await recordLesson({ technique: "interlocking", issue: "letters side by side", fix: "share a stem" });
    const id = await snapshot("before snapshot test");
    await recordRefinement({ kind: "prompt", title: "temp", content: "temporary", reason: "test" });
    expect(await restoreSnapshot(id)).toBe(true);
    const status = await continualStatus();
    expect(status.entries).toBe(1);
  });

  it("persists a per-brand L2 checkpoint and serves a ranked L1 digest", async () => {
    await recordBrandL2({
      id: "brand_test",
      profile: { name: "Shift Metric", industry: "sports equipment imported from China" },
      dossier: { symbolStory: "a precise measurement notch" },
      marketResearch: { competitorLandscape: [] },
      dna: { colors: [], strategy: { positioning: "precision sports gear" } },
      logos: [{ prompt: "fused SM mark", versions: [{ id: "v1" }] }],
      collateral: [{ prompt: "matte retail box", versions: [] }],
    });
    const digest = await focusedDigest({ query: "sports equipment shift metric" });
    expect(digest).toContain("Brand L2 state");
  });
});
