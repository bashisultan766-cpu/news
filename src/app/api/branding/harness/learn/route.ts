import { NextResponse } from "next/server";
import {
  learningStatus,
  promoteLessonsToSkills,
} from "@/server/brandingStudio/harness/learningStore";
import { continualStatus } from "@/server/brandingStudio/harness/continualHarness";
import { brandingError } from "@/server/brandingStudio/http";
import { requireMutationAuth } from "@/server/auth";
import { envFlag } from "@/server/env";
import { clientKey, rateLimit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read-only learning status: counts and timestamps, never prompt secrets. */
export async function GET(request: Request) {
  const guard = rateLimit(`branding-learn-read:${clientKey(request)}`, 40, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }
  const [learning, continual] = await Promise.all([learningStatus(), continualStatus()]);
  return NextResponse.json({ ...learning, continual });
}

/** Controlled skill promotion with versioned backups and cache invalidation. */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  if (!envFlag("BRANDING_ENABLE_SKILL_PROMOTION", false)) {
    return NextResponse.json(
      { error: "Skill promotion is disabled. Set BRANDING_ENABLE_SKILL_PROMOTION=true to allow it." },
      { status: 403 },
    );
  }
  const guard = rateLimit(`branding-learn-promote:${clientKey(request)}`, 3, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many promotion requests. Wait a moment." }, { status: 429 });
  }
  try {
    const result = await promoteLessonsToSkills();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return brandingError(error);
  }
}
