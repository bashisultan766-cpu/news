import { NextResponse } from "next/server";
import {
  authStatus,
  clearSessionCookie,
  loginConfigured,
  requireMutationAuth,
  sessionCookie,
  verifyLoginToken,
} from "@/server/auth";
import { clientKey, rateLimit } from "@/server/rateLimit";
import { isRecord, text } from "@/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/branding/auth — session state only, never a token. */
export async function GET(request: Request) {
  return NextResponse.json({ auth: authStatus(request) });
}

/** POST /api/branding/auth — exchange the server token for a signed cookie. */
export async function POST(request: Request) {
  const guard = rateLimit(`branding-auth-login:${clientKey(request)}`, 10, 60_000);
  if (!guard.allowed) {
    return NextResponse.json(
      { error: "Too many unlock attempts. Wait a moment." },
      { status: 429, headers: { "retry-after": String(guard.retryAfter) } },
    );
  }

  if (!loginConfigured()) {
    return NextResponse.json(
      {
        error: "No unlock token is configured. Loopback requests do not need one; non-loopback requests are blocked until BRANDING_AUTH_TOKEN is set on the server.",
        auth: authStatus(request),
      },
      { status: 409 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const root = isRecord(body) ? body : {};
  const supplied = text(root.token, "", 512);
  if (!verifyLoginToken(supplied)) {
    return NextResponse.json({ error: "That unlock token is not valid." }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true, auth: { ...authStatus(request), authenticated: true } });
  response.headers.set("set-cookie", sessionCookie(request));
  return response;
}

/** DELETE /api/branding/auth — clear the session cookie. */
export async function DELETE(request: Request) {
  const denied = requireMutationAuth(request);
  if (denied) return denied;
  const response = NextResponse.json({ ok: true, auth: { ...authStatus(request), authenticated: false } });
  response.headers.set("set-cookie", clearSessionCookie());
  return response;
}
