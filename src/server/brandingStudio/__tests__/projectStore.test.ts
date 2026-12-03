import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@/lib/brandingStudio/types";
import {
  getProject,
  listProjects,
  projectFile,
  projectStorageStatus,
  resetProjectStore,
  safeProjectId,
  saveProject,
} from "../projectStore";

let dir = "";

function makeProject(index: number): Project {
  return {
    id: `proj_test${String(index).padStart(3, "0")}`,
    schema: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    // A client-controlled timestamp must never be persisted verbatim.
    updatedAt: "1999-01-01T00:00:00.000Z",
    step: "intake",
    lockedName: null,
    mode: "",
    description: "Project fixture",
    profile: {
      name: "Aurora Field",
      industry: "Outdoor apparel",
      audience: "Hikers",
      vibe: "Bold Tech",
      colors: "#101820",
      description: "Technical outerwear for city-to-trail commutes.",
    },
    logos: [],
    packaging: [],
    posts: [],
  };
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "brandforge-projects-"));
  process.env.BRANDING_DATA_DIR = dir;
  resetProjectStore();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  delete process.env.BRANDING_DATA_DIR;
  resetProjectStore();
});

describe("project store", () => {
  it("allow-lists project ids and never derives a path from them", () => {
    expect(safeProjectId("proj_abc123")).toBe(true);
    expect(safeProjectId("../../projects")).toBe(false);
    expect(safeProjectId("asset_abc")).toBe(false);
    expect(projectFile()).toBe(path.join(dir, "projects.json"));
  });

  it("writes atomically, caps at 20 and owns the schema/updatedAt", async () => {
    const saved = await saveProject(makeProject(1));
    expect(saved.schema).toBe(3);
    expect(saved.updatedAt).not.toBe("1999-01-01T00:00:00.000Z");

    for (let index = 2; index <= 25; index += 1) await saveProject(makeProject(index));

    const raw = await readFile(projectFile(), "utf8");
    const parsed = JSON.parse(raw) as { schema: number; projects: Project[] };
    expect(parsed.schema).toBe(3);
    expect(parsed.projects).toHaveLength(20);
    expect(parsed.projects[0]?.id).toBe("proj_test025");
    expect(parsed.projects.every((project) => project.schema === 3)).toBe(true);

    const leftovers = (await readdir(dir)).filter((file) => file.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
    expect(projectStorageStatus().persistent).toBe(true);
  });

  it("survives concurrent writes without losing the newest project", async () => {
    await Promise.all(Array.from({ length: 12 }, (_, index) => saveProject(makeProject(index + 1))));
    expect(await listProjects(50)).toHaveLength(12);
    expect((await getProject("proj_test012"))?.id).toBe("proj_test012");
    expect(await getProject("../etc/passwd")).toBeNull();
  });

  it("replaces an existing id instead of duplicating it", async () => {
    const first = makeProject(1);
    await saveProject(first);
    await saveProject({ ...first, description: "Updated" });
    const projects = await listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.description).toBe("Updated");
  });
});
