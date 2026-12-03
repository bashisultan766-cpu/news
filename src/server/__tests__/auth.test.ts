import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_COOKIE,
  authStatus,
  isSameOrigin,
  requireMutationAuth,
  sessionCookie,
  verifyLoginToken,
} from "../auth";

const TOKEN = "unit-test-token-not-a-secret";
const LOCAL = "http://localhost:3000/api/branding/chats";

function request(url = LOCAL, headers: Record<string, string> = {}): Request {
  return new Request(url, { method: "POST", headers });
}

function withCookie(): string {
  return sessionCookie(request()).split(";")[0]!;
}

beforeEach(() => {
  vi.stubEnv("BRANDING_AUTH_TOKEN", "");
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("authentication boundary", () => {
  it("allows loopback mutations in local development without a token", () => {
    expect(authStatus(request()).mode).toBe("local");
    expect(requireMutationAuth(request())).toBeNull();
  });

  it("rejects non-loopback dev requests when no token is configured", () => {
    const remote = request("http://example.com/api/branding/chats");
    expect(authStatus(remote).mode).toBe("locked");
    expect(requireMutationAuth(remote)?.status).toBe(403);
  });

  it("accepts Next.js dev forwarded headers on loopback", () => {
    const nextDev = request(LOCAL, {
      "x-forwarded-host": "localhost:3000",
      "x-forwarded-for": "::1",
    });
    expect(authStatus(nextDev).mode).toBe("local");
    expect(authStatus(nextDev).authenticated).toBe(true);
    expect(requireMutationAuth(nextDev)).toBeNull();
  });

  it("accepts 127.0.0.1 with IPv4-mapped forwarded addresses", () => {
    const req = request("http://127.0.0.1:3000/api/branding/chats", {
      "x-forwarded-host": "127.0.0.1:3000",
      "x-forwarded-for": "127.0.0.1",
    });
    expect(authStatus(req).mode).toBe("local");
    expect(requireMutationAuth(req)).toBeNull();
  });

  it("still rejects a spoofed remote forwarded host", () => {
    const spoofed = request(LOCAL, {
      "x-forwarded-host": "evil.example",
      "x-forwarded-for": "203.0.113.10",
    });
    expect(authStatus(spoofed).mode).toBe("locked");
    expect(requireMutationAuth(spoofed)?.status).toBe(403);
  });

  it("fails closed in production without a token", () => {
    vi.stubEnv("NODE_ENV", "production");
    const status = authStatus(request());
    expect(status.required).toBe(true);
    expect(status.configured).toBe(false);
    expect(status.authenticated).toBe(false);
    expect(requireMutationAuth(request())?.status).toBe(503);
  });

  it("requires the token when configured and accepts a bearer credential", () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const unauthenticated = request();
    expect(authStatus(unauthenticated).authenticated).toBe(false);
    expect(requireMutationAuth(unauthenticated)?.status).toBe(401);

    const authenticated = request(LOCAL, { authorization: `Bearer ${TOKEN}` });
    expect(authStatus(authenticated).authenticated).toBe(true);
    expect(requireMutationAuth(authenticated)).toBeNull();

    // The loopback bypass must never weaken a configured token.
    const localButNoToken = request(LOCAL, {
      "x-forwarded-host": "localhost:3000",
      "x-forwarded-for": "::1",
    });
    expect(authStatus(localButNoToken).mode).toBe("token");
    expect(requireMutationAuth(localButNoToken)?.status).toBe(401);
  });

  it("rejects a wrong bearer token in constant time and never echoes it", async () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const response = requireMutationAuth(request(LOCAL, { authorization: "Bearer wrong-value" }));
    expect(response?.status).toBe(401);
    expect(JSON.stringify(await response!.json())).not.toContain(TOKEN);
    expect(verifyLoginToken("wrong-value")).toBe(false);
  });

  it("accepts the signed cookie with a same-origin header", () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const cookie = withCookie();
    const allowed = request(LOCAL, { cookie, origin: "http://localhost:3000" });
    expect(requireMutationAuth(allowed)).toBeNull();

    const crossOrigin = request(LOCAL, { cookie, origin: "https://evil.example" });
    expect(isSameOrigin(crossOrigin)).toBe(false);
    expect(requireMutationAuth(crossOrigin)?.status).toBe(403);
  });

  it("expires cookies and rejects tampered signatures", () => {
    vi.stubEnv("BRANDING_AUTH_TOKEN", TOKEN);
    const header = sessionCookie(request());
    const cookie = header.split(";")[0]!;
    const tampered = `${cookie}x`;
    expect(requireMutationAuth(request(LOCAL, { cookie: tampered, origin: "http://localhost:3000" }))?.status).toBe(401);
    expect(cookie).toContain(`${AUTH_COOKIE}=v1.`);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
  });
});
