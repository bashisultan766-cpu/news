import { NextResponse } from "next/server";
import { suggestNames } from "@/server/brandingStudio/nameSuggestions";
import { brandingError } from "@/server/brandingStudio/http";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { requireMutationAuth } from "@/server/auth";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ten original, niche-tailored names with one-line rationales. */
export async function POST(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const guard = rateLimit(`branding-names-suggest:${clientKey(request)}`, 6, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many naming requests. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const input = {
    description: text(root.description, "", 2000),
    industry: text(root.industry, "", 120),
    audience: text(root.audience, "", 200),
  };
  if (!input.description && !input.industry && !input.audience) {
    return NextResponse.json({ error: "Describe the brand, industry or audience first." }, { status: 400 });
  }

  try {
    const { names, model } = await suggestNames(input, { signal: request.signal });
    return NextResponse.json({ names, model });
  } catch (error) {
    return brandingError(error);
  }
}
