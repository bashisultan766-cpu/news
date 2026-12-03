/**
 * Shared, key-free error contract for every Branding Studio provider.
 *
 * Gemini (text + prompt engineering) and Cloudflare Workers AI (images) both
 * map their failures onto these kinds so routes can answer with an honest
 * status. Messages never contain a credential, account id or raw SDK payload.
 */

export type BrandingErrorKind =
  | "unconfigured"
  | "quota"
  | "auth"
  | "timeout"
  | "billing-unavailable"
  | "invalid-request"
  | "unsupported-reference"
  | "network"
  | "invalid-response"
  | "asset-storage"
  | "error";

export class BrandingError extends Error {
  readonly kind: BrandingErrorKind;
  readonly status?: number;

  constructor(kind: BrandingErrorKind, message: string, status?: number) {
    super(message);
    this.name = "BrandingError";
    this.kind = kind;
    if (status !== undefined) this.status = status;
  }
}

export function isBrandingError(error: unknown): error is BrandingError {
  return error instanceof BrandingError;
}

/**
 * The single terminal `quota` message. It is thrown only after EVERY
 * configured Gemini key (all 15 slots) AND every configured Cloudflare
 * account (all 15 slots) has been tried and exhausted — never earlier, and
 * no placeholder image is ever fabricated.
 */
export const ALL_IMAGE_QUOTA_EXHAUSTED_MESSAGE =
  "All Gemini keys and all configured Cloudflare accounts are exhausted";

/** Last-resort mapping for anything that escaped a provider adapter. */
export function toBrandingError(error: unknown): BrandingError {
  if (isBrandingError(error)) return error;
  return new BrandingError(
    "error",
    "The generation failed. No placeholder result was created.",
    502,
  );
}
