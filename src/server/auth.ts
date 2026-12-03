/**
 * Authentication boundary for every mutating Branding / News route.
 *
 * Modes:
 *  - `token`:    BRANDING_AUTH_TOKEN is set. Accept a bearer token or an
 *                HMAC-signed, HttpOnly, SameSite=Strict session cookie.
 *  - `local`:    no token, non-production, loopback request. Developer bypass.
 *  - `locked`:   no token in production (or a non-loopback dev request). Fail
 *                closed; mutations are refused.
 *
 * The cookie is stateless: `v1.<expires>.<hmac>`. The HMAC key is derived from
 * the configured token, so no extra secret is required and the token itself is
 * never written to the browser. Cookies are CSRF-checked with same-origin
 * evidence; bearer requests are not CSRF-prone.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/server/env";

export const AUTH_COOKIE = "brandforge_session";
const COOKIE_VERSION = "v1";
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_TOKEN_CHARS = 512;

export type AuthMode = "token" | "local" | "locked";

export type AuthStatus = {
  required: boolean;
  configured: boolean;
  authenticated: boolean;
  mode: AuthMode;
};

function configuredToken(): string | undefined {
  const value = env("BRANDING_AUTH_TOKEN");
  if (!value || value.length > MAX_TOKEN_CHARS) return undefined;
  return value;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function signingKey(token: string): Buffer {
  return createHmac("sha256", token).update("brandforge-cookie-v1").digest();
}

function sign(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Extract one cookie value without a framework dependency. */
function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    return part.slice(index + 1).trim();
  }
  return undefined;
}

function bearerToken(request: Request): string | undefined {
  const header = request.headers.get("authorization");
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || undefined;
}

function validBearer(request: Request, token: string): boolean {
  const supplied = bearerToken(request);
  return Boolean(supplied) && constantTimeEqual(supplied!, token);
}

function validCookie(request: Request, token: string): boolean {
  const raw = readCookie(request, AUTH_COOKIE);
  if (!raw) return false;
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== COOKIE_VERSION) return false;
  const expires = Number(parts[1]);
  if (!Number.isFinite(expires) || expires <= Math.floor(Date.now() / 1000)) return false;
  const expected = sign(`${COOKIE_VERSION}.${expires}`, signingKey(token));
  return constantTimeEqual(parts[2]!, expected);
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Accept host[:port], bracketed IPv6, bare IPv6 and IPv4-mapped IPv6 forms. */
function normalizeHost(raw: string): string {
  const value = raw.trim().replace(/\.$/, "").toLowerCase();
  if (!value) return "";
  let hostname = value;
  try {
    hostname = new URL(`http://${value}`).hostname.toLowerCase();
  } catch {
    // Bare IPv6 (e.g. "::1") needs brackets for URL parsing.
    hostname = value.replace(/^\[|\]$/g, "");
  }
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(hostname);
  if (mapped) return mapped[1]!;
  return hostname.replace(/^\[|\]$/g, "");
}

/**
 * True when the request originates from the local machine.
 *
 * Next.js dev adds `x-forwarded-host` and `x-forwarded-for` to every request,
 * so those headers cannot be treated as proof of a remote client. They are
 * used as supplementary signals: when present they must ALSO be loopback,
 * otherwise the request is not eligible for the local-only bypass.
 */
export function isLoopbackRequest(request: Request): boolean {
  const candidates: string[] = [];
  try {
    candidates.push(normalizeHost(new URL(request.url).hostname));
  } catch {
    return false;
  }
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost) candidates.push(normalizeHost(forwardedHost));
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwardedFor) candidates.push(normalizeHost(forwardedFor));
  return candidates.length > 0 && candidates.every((host) => LOOPBACK_HOSTS.has(host));
}

/** Same-origin evidence for cookie-authenticated mutations. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === new URL(request.url).origin;
    } catch {
      return false;
    }
  }
  const site = request.headers.get("sec-fetch-site")?.toLowerCase();
  if (site && site !== "same-origin" && site !== "same-site" && site !== "none") return false;
  return true;
}

export function authStatus(request: Request): AuthStatus {
  const token = configuredToken();
  if (token) {
    return {
      required: true,
      configured: true,
      authenticated: validBearer(request, token) || validCookie(request, token),
      mode: "token",
    };
  }
  if (!isProduction() && isLoopbackRequest(request)) {
    return { required: false, configured: false, authenticated: true, mode: "local" };
  }
  return { required: true, configured: false, authenticated: false, mode: "locked" };
}

/**
 * Returns `null` when a mutation is allowed, otherwise a fixed, key-free
 * response. Call this before reading the body in every mutating route.
 */
export function requireMutationAuth(request: Request): NextResponse | null {
  const token = configuredToken();
  if (!token) {
    if (!isProduction() && isLoopbackRequest(request)) return null;
    return NextResponse.json(
      {
        error: isProduction()
          ? "The studio is locked. Set BRANDING_AUTH_TOKEN on the server, then unlock with it."
          : "This studio only accepts local requests until BRANDING_AUTH_TOKEN is configured.",
        authRequired: true,
      },
      { status: isProduction() ? 503 : 403 },
    );
  }

  if (validBearer(request, token)) return null;
  if (validCookie(request, token)) {
    if (!isSameOrigin(request)) {
      return NextResponse.json(
        { error: "Cross-origin request rejected.", authRequired: true },
        { status: 403 },
      );
    }
    return null;
  }
  return NextResponse.json(
    { error: "Unlock the studio to make changes.", authRequired: true },
    { status: 401 },
  );
}

/** Constant-time login check. Returns false when no token is configured. */
export function verifyLoginToken(supplied: unknown): boolean {
  const token = configuredToken();
  if (!token || typeof supplied !== "string") return false;
  const candidate = supplied.trim();
  if (!candidate || candidate.length > MAX_TOKEN_CHARS) return false;
  return constantTimeEqual(candidate, token);
}

export function loginConfigured(): boolean {
  return Boolean(configuredToken());
}

export function sessionCookie(request: Request): string {
  const token = configuredToken();
  if (!token) throw new Error("Authentication is not configured.");
  const expires = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `${COOKIE_VERSION}.${expires}`;
  const value = `${payload}.${sign(payload, signingKey(token))}`;
  const secure = isProduction() || new URL(request.url).protocol === "https:";
  return `${AUTH_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${
    secure ? "; Secure" : ""
  }`;
}

export function clearSessionCookie(): string {
  return `${AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

/** Test helper: never used by application code. */
export function _authInternalsForTests() {
  return { sign, signingKey, SESSION_TTL_SECONDS, COOKIE_VERSION };
}
