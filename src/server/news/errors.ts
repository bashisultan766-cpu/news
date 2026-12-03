/** Client-safe error text for news routes and SSE frames. */

import { BrandingError } from "@/server/brandingStudio/errors";

const INTERNAL_TERMS =
  /gemini|cloudflare|harness|payload|flux|neuron|account id|api[ _-]?key|token|prompt master|agentmsg|subagent/i;

export function newsErrorMessage(error: unknown): string {
  if (error instanceof BrandingError) {
    if (INTERNAL_TERMS.test(error.message)) {
      switch (error.kind) {
        case "unconfigured":
        case "auth":
          return "A required provider key is not configured. No result was fabricated.";
        case "quota":
          return "The image pool is at capacity right now. Nothing was fabricated — please retry shortly.";
        case "timeout":
          return "That request took too long. Nothing was saved — please retry.";
        default:
          return "We couldn't complete that request. Nothing was fabricated — please retry.";
      }
    }
    return error.message;
  }
  return "We couldn't complete that request. Nothing was fabricated — please retry.";
}

export function newsErrorStatus(error: unknown): number {
  if (error instanceof BrandingError) {
    if (error.status && error.status >= 400 && error.status <= 599) return error.status;
    switch (error.kind) {
      case "unconfigured":
        return 503;
      case "quota":
        return 429;
      case "auth":
        return 502;
      case "timeout":
        return 504;
      default:
        return 502;
    }
  }
  return 500;
}
