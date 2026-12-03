/**
 * DNS fallback for RDAP failures.
 *
 * DNS is a supporting signal, never proof of availability. If records exist the
 * domain is in use; if no records exist we still report the check as unverified
 * because only the registry can confirm availability.
 */

import { resolve4, resolve6, resolveNs } from "node:dns/promises";

const TIMEOUT_MS = 4_000;

export type DnsSignal = {
  hasRecords: boolean;
  records: string[];
  note: string;
};

/**
 * Resolve a promise against a timeout and/or caller abort. `AbortSignal.timeout`
 * owns its timer, so no timer is left running after the lookup settles.
 */
function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T | null> {
  const combined = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(ms)])
    : AbortSignal.timeout(ms);
  if (combined.aborted) return Promise.resolve(null);

  return new Promise<T | null>((resolve) => {
    const onAbort = (): void => resolve(null);
    combined.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        combined.removeEventListener("abort", onAbort);
        resolve(value);
      },
      () => {
        combined.removeEventListener("abort", onAbort);
        resolve(null);
      },
    );
  });
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : "";
  }
  return "";
}

export type DnsOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

export async function lookupDns(
  domain: string,
  options: DnsOptions = {},
): Promise<DnsSignal> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  const signal = options.signal;
  if (signal?.aborted) {
    return { hasRecords: false, records: [], note: "The check was cancelled." };
  }
  let nsError = "";

  const nameservers = await withTimeout(
    resolveNs(domain).catch((error: unknown) => {
      nsError = errorCode(error);
      return [] as string[];
    }),
    timeoutMs,
    signal,
  );

  if (nameservers === null) {
    return {
      hasRecords: false,
      records: [],
      note: "RDAP and DNS both timed out. Availability is unverified.",
    };
  }

  if (nameservers.length > 0) {
    return {
      hasRecords: true,
      records: nameservers.slice(0, 3),
      note: "RDAP was unavailable; DNS nameservers exist, so the domain is in use.",
    };
  }

  const addresses = await withTimeout(
    Promise.allSettled([resolve4(domain), resolve6(domain)]).then((results) => {
      const found: string[] = [];
      for (const result of results) {
        if (result.status === "fulfilled") found.push(...result.value);
      }
      return found;
    }),
    timeoutMs,
    signal,
  );

  if (addresses === null) {
    return {
      hasRecords: false,
      records: [],
      note: "RDAP and DNS both timed out. Availability is unverified.",
    };
  }

  if (addresses.length > 0) {
    return {
      hasRecords: true,
      records: addresses.slice(0, 3),
      note: "RDAP was unavailable; DNS address records exist, so the domain is in use.",
    };
  }

  return {
    hasRecords: false,
    records: [],
    note:
      nsError === "ENOTFOUND" || nsError === "ENODATA"
        ? "RDAP was unavailable and DNS returned no records. Availability is unverified."
        : "RDAP and DNS could not be reached. Availability is unverified.",
  };
}
