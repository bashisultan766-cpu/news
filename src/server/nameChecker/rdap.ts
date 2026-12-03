/**
 * RDAP domain availability check.
 *
 * rdap.org resolves the authoritative registry for a TLD and proxies the RDAP
 * response. No key is required. Ambiguous, rate-limited or failed lookups are
 * reported as `unverified`; they are never turned into "available".
 */

import { registrarUrl } from "@/lib/nameChecker/normalize";
import type { CheckTld, CheckedDomain } from "@/lib/nameChecker/types";
import { lookupDns } from "./dns";

/**
 * Authoritative RDAP endpoints for checked TLDs. rdap.org is used only as a
 * last resort: in some environments it answers 403 to everyone, which would
 * otherwise make every domain look unverified.
 *
 * `.pk` / `.com.pk` may lack a working RDAP service — missing or failing
 * endpoints degrade to `unverified` and never throw.
 */
const RDAP_ENDPOINTS: Partial<Record<CheckTld, string[]>> = {
  com: ["https://rdap.verisign.com/com/v1/domain/"],
  net: ["https://rdap.verisign.com/net/v1/domain/"],
  org: ["https://rdap.publicinterestregistry.org/rdap/domain/"],
  io: ["https://rdap.centralnic.com/io/domain/"],
  ai: ["https://rdap.identitydigital.services/rdap/domain/"],
  co: ["https://rdap.identitydigital.services/rdap/domain/"],
  // PKNIC — may be unavailable; callers must treat failure as unverified.
  pk: ["https://rdap.pknic.net.pk/domain/"],
  "com.pk": ["https://rdap.pknic.net.pk/domain/"],
  // .ae has no IANA-listed RDAP server. aeDA runs an unofficial endpoint; when
  // it or the rdap.org bootstrap rate-limits we fall through to authoritative
  // DNS below instead of leaving the domain unverified.
  ae: ["https://rdap.aeda.net.ae/rdap/domain/"],
};

function rdapUrls(domain: string, tld: CheckTld): string[] {
  const encoded = encodeURIComponent(domain);
  const known = RDAP_ENDPOINTS[tld] ?? [];
  // Always include the bootstrap fallback so a missing TLD map never throws.
  return [...known.map((base) => `${base}${encoded}`), `https://rdap.org/domain/${encoded}`];
}

const TIMEOUT_MS = 7_000;

type RecordValue = Record<string, unknown>;

function asRecord(value: unknown): RecordValue | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RecordValue)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseJson(text: string): RecordValue | undefined {
  try {
    return asRecord(JSON.parse(text) as unknown);
  } catch {
    return undefined;
  }
}

function readStatuses(record: RecordValue | undefined): string[] {
  return asArray(record?.["status"]).map((value) => asString(value).toLowerCase());
}

function readRegistrar(record: RecordValue | undefined): string | undefined {
  for (const entity of asArray(record?.["entities"])) {
    const row = asRecord(entity);
    if (!row) continue;
    const roles = asArray(row["roles"]).map((role) => asString(role).toLowerCase());
    if (!roles.includes("registrar")) continue;

    const vcardProps = asArray(asArray(row["vcardArray"])[1]);
    for (const prop of vcardProps) {
      const entry = asArray(prop);
      if (asString(entry[0]).toLowerCase() === "fn") {
        const name = asString(entry[3]);
        if (name) return name;
      }
    }

    const handle = asString(row["handle"]);
    if (handle) return handle;
  }

  const registrar = asRecord(record?.["registrar"]);
  return asString(registrar?.["name"]) || undefined;
}

function readExpiration(record: RecordValue | undefined): string | undefined {
  for (const event of asArray(record?.["events"])) {
    const row = asRecord(event);
    if (!row) continue;
    if (asString(row["eventAction"]).toLowerCase() === "expiration") {
      const date = asString(row["eventDate"]);
      if (date) return date;
    }
  }
  return undefined;
}

function isDomainLike(value: string): boolean {
  if (value.length === 0 || value.length > 253) return false;
  const labels = value.split(".");
  if (labels.length < 2) return false;
  return labels.every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

function baseCheck(domain: string, tld: CheckTld): CheckedDomain {
  return {
    domain,
    tld,
    status: "unverified",
    method: "none",
    confirmed: false,
    registrarUrl: registrarUrl(domain),
    checkedAt: new Date().toISOString(),
  };
}

export type RdapDeps = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export async function checkDomainViaRdap(
  domain: string,
  tld: CheckTld,
  deps: RdapDeps = {},
): Promise<CheckedDomain> {
  const base = baseCheck(domain, tld);

  if (!isDomainLike(domain)) {
    return { ...base, note: "Not a valid domain name." };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const urls = rdapUrls(domain, tld);
  let lastStatus = 0;
  let lastNote = "RDAP lookup did not return a definitive answer. Unverified.";

  for (const url of urls) {
    if (deps.signal?.aborted) break;
    // The unofficial aeDA endpoint is often offline; fail over quickly.
    const timeoutMs = tld === "ae" && url.includes("aeda.net.ae") ? 3_000 : TIMEOUT_MS;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await fetchImpl(url, {
        redirect: "follow",
        headers: { accept: "application/rdap+json, application/json" },
        signal,
      });
    } catch (error) {
      const timedOut =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      lastNote = timedOut ? "RDAP lookup timed out." : "RDAP lookup failed (network error).";
      continue;
    }

    let body = "";
    try {
      body = await response.text();
    } catch {
      body = "";
    }
    lastStatus = response.status;

    if (response.status === 200) {
      const record = parseJson(body);
      const statuses = readStatuses(record);
      const reserved = statuses.some((status) => status.includes("reserved"));
      const registrar = readRegistrar(record);
      const expires = readExpiration(record);

      return {
        ...base,
        status: reserved ? "reserved" : "registered",
        method: "rdap",
        confirmed: true,
        ...(registrar ? { registrar } : {}),
        ...(expires ? { expires } : {}),
        note: reserved
          ? "The registry reports this name as reserved."
          : record
            ? "Registered according to RDAP."
            : "Registered according to RDAP; details could not be parsed.",
      };
    }

    if (response.status === 404) {
      const record = parseJson(body);
      const statuses = readStatuses(record);
      if (statuses.some((status) => status.includes("reserved"))) {
        return {
          ...base,
          status: "reserved",
          method: "rdap",
          confirmed: true,
          note: "The registry reports this name as reserved.",
        };
      }

      return {
        ...base,
        status: "available",
        method: "rdap",
        confirmed: true,
        note: "No RDAP record found. Confirm availability with a registrar before registering.",
      };
    }

    if (response.status === 429) {
      lastNote = "The registry rate limit was hit (HTTP 429). Unverified.";
    } else if (response.status >= 500) {
      lastNote = `The registry is unavailable right now (HTTP ${response.status}). Unverified.`;
    } else {
      lastNote = `Unexpected RDAP response (HTTP ${response.status}). Unverified.`;
    }
  }

  // .ae has no reliable RDAP service. Authoritative DNS can prove a domain is
  // in use, but a clean NXDOMAIN is NOT proof of availability: a registered
  // domain may simply have no address records. Never infer "available" here.
  if (tld === "ae" && !deps.signal?.aborted) {
    const dns = await lookupDns(domain, { signal: deps.signal });
    if (dns.hasRecords) {
      return {
        ...base,
        status: "registered",
        method: "dns",
        confirmed: true,
        note: "RDAP was unavailable; authoritative DNS records show the domain is in use.",
      };
    }
    if (/returned no records/.test(dns.note)) {
      return {
        ...base,
        method: "dns",
        note: "RDAP was unavailable and DNS returned no records. DNS absence is not registry availability for .ae; confirm with an accredited registrar.",
      };
    }
    return { ...base, method: "dns", note: dns.note };
  }

  // PKNIC exposes no public RDAP server. Clean DNS is not proof of
  // availability (and wildcard NS answers can be misleading), so .pk and
  // .com.pk deliberately remain unverified here; see the audit.
  const note = lastStatus ? lastNote : "RDAP lookup failed (network error).";
  const honestNote = tld === "pk" || tld === "com.pk"
    ? `${note} PKNIC RDAP is unsupported; DNS evidence is not used to claim availability.`
    : note;
  return { ...base, method: "rdap", note: honestNote };
}
