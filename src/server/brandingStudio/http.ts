import { NextResponse } from "next/server";
import { BrandingError } from "./errors";

/** Provider / harness terms must never reach a client-facing error banner. */
const INTERNAL_TERMS =
  /gemini|cloudflare|harness|prime[ -]?agent|payload|logo-craft-lane|agentmsg|rlm|subagent|flux|critic|prompt master/i;

function clientMessage(error: BrandingError): string {
  if (!INTERNAL_TERMS.test(error.message)) return error.message;
  switch (error.kind) {
    case "unconfigured":
    case "auth":
      return "The studio isn't ready right now. Please try again shortly.";
    case "quota":
      return "We're at capacity right now. Please try again shortly.";
    case "timeout":
    case "network":
      return "That request took too long or the network failed. Nothing was saved — please try again.";
    case "billing-unavailable":
      return "The provider account has no available billing or quota. Nothing was generated.";
    case "invalid-request":
    case "unsupported-reference":
      return "That request could not be accepted as submitted. Nothing was generated.";
    case "invalid-response":
      return "The provider returned an unusable response. Nothing was fabricated.";
    case "asset-storage":
      return "The generated file could not be saved. Nothing was reported as complete.";
    default:
      return "We couldn't complete that request. Nothing was fabricated — please try again.";
  }
}

/** Map server errors to honest, key-free, client-safe HTTP responses. */
export function brandingError(error: unknown): NextResponse {
  if (error instanceof BrandingError) {
    const status =
      error.kind === "unconfigured" ? 503 :
      error.kind === "quota" ? 429 :
      error.kind === "timeout" ? 504 :
      error.kind === "auth" ? (error.status ?? 401) :
      (error.status ?? 502);
    return NextResponse.json(
      {
        error: clientMessage(error),
        kind: error.kind,
        ...(error.kind === "unconfigured" ? { configured: false } : {}),
        ...(status === 429 ? { retryAfter: 60 } : {}),
      },
      { status },
    );
  }
  // Never echo raw SDK or filesystem errors: they can carry absolute paths or
  // provider diagnostics. Details stay server-side.
  return NextResponse.json({ error: "The request could not be completed. Try again." }, { status: 400 });
}
