import { NextResponse } from "next/server";
import { generateBrandKit } from "@/server/brandingStudio/brandKit";
import { saveKit } from "@/server/brandingStudio/assetStorage";
import { brandingError } from "@/server/brandingStudio/http";
import { parseProfile, validProfile } from "@/server/brandingStudio/request";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-kit:${clientKey(request)}`, 8, 60_000);
  if (!guard.allowed) {
    return NextResponse.json({ error: "Too many kit requests. Wait a moment." }, { status: 429, headers: { "retry-after": String(guard.retryAfter) } });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const profile = parseProfile(root.profile ?? root);
  if (!validProfile(profile)) {
    return NextResponse.json({ error: "Enter a brand name and a description of at least 10 characters." }, { status: 400 });
  }

  try {
    const kit = await generateBrandKit(profile, { signal: request.signal });
    await saveKit(kit);
    return NextResponse.json(kit);
  } catch (error) {
    return brandingError(error);
  }
}
