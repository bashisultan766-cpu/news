/**
 * Safety checks for links that come back from external search providers.
 *
 * These URLs are rendered as clickable hrefs in the UI and copied into the
 * legacy wizard report, so only ordinary public http(s) links are accepted.
 * Loopback, private, link-local and other non-public hosts are rejected; this
 * is a defence against a compromised or malicious upstream provider, not a
 * replacement for a sandbox.
 */

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

export function isSafeExternalUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.includes(":") // IPv6, including ::1
  ) {
    return false;
  }
  if (PRIVATE_V4.some((pattern) => pattern.test(host))) return false;

  return true;
}
