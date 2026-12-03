import { NextResponse } from "next/server";
import { getProject, saveProject, safeProjectId } from "@/server/brandingStudio/projectStore";
import { parseProject } from "@/server/brandingStudio/request";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_CHARS = 500_000;

/** GET /api/branding/project?id=proj_… */
export async function GET(request: Request) {
  const guard = rateLimit(`branding-project-read:${clientKey(request)}`, 60, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many project requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }
  const id = text(new URL(request.url).searchParams.get("id"), "", 100);
  if (!safeProjectId(id)) {
    return NextResponse.json({ error: "A valid project id is required." }, { status: 400 });
  }
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  return NextResponse.json(project);
}

/** PUT /api/branding/project — whitelisted, server-owned timestamps and schema. */
export async function PUT(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-project-write:${clientKey(request)}`, 20, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many project writes. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return NextResponse.json({ error: "The request body could not be read." }, { status: 400 });
  }
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json({ error: "The project is too large to save." }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const project = parseProject(body);
  if (!project) return NextResponse.json({ error: "A valid schema-3 project is required." }, { status: 400 });

  try {
    const saved = await saveProject(project);
    return NextResponse.json({ ok: true, updatedAt: saved.updatedAt });
  } catch {
    return NextResponse.json({ error: "The project could not be saved. No temporary file was kept." }, { status: 503 });
  }
}
