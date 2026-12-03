/**
 * Developer-registry and social-handle checks.
 *
 * GitHub, npm and PyPI expose public read endpoints, so those are checked live.
 * Social platforms do not expose a keyless handle-availability API, so every
 * social row is a manual verification link — never a "free" or "taken" claim.
 */

import { env } from "@/server/env";
import { mapBoundedSettled } from "@/server/research/concurrency";
import { webSearch } from "@/server/research/agentReach";
import type { RegistryCheck } from "@/lib/nameChecker/types";

const TIMEOUT_MS = 6_000;

export type SocialSearchFn = (
  query: string,
  opts: { signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  results: { title: string; url: string; snippet: string }[];
}>;

export type RegistryDeps = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Injected by tests; production uses the local FastAPI research engine. */
  socialSearch?: SocialSearchFn;
};

function nowIso(): string {
  return new Date().toISOString();
}

function signalFor(deps: RegistryDeps): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  return deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
}

async function requestStatus(
  url: string,
  deps: RegistryDeps,
  headers: Record<string, string> = {},
): Promise<{ status: number | null; error: boolean }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "application/json", ...headers },
      signal: signalFor(deps),
    });
    return { status: response.status, error: false };
  } catch {
    return { status: null, error: true };
  }
}

function base(
  id: string,
  label: string,
  url: string,
  kind: RegistryCheck["kind"],
): RegistryCheck {
  return {
    id,
    label,
    kind,
    status: kind === "social" ? "manual" : "unknown",
    automated: kind === "registry",
    url,
    checkedAt: nowIso(),
  };
}

async function checkGithub(slug: string, deps: RegistryDeps): Promise<RegistryCheck> {
  const url = `https://github.com/${encodeURIComponent(slug)}`;
  const check = base("github", "GitHub account", url, "registry");
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "brand-forge-name-checker",
  };
  const token = env("GITHUB_TOKEN");
  if (token) headers.authorization = `Bearer ${token}`;

  const user = await requestStatus(
    `https://api.github.com/users/${encodeURIComponent(slug)}`,
    deps,
    headers,
  );

  if (user.error) {
    return { ...check, status: "error", detail: "GitHub could not be reached." };
  }
  if (user.status === 200) {
    return { ...check, status: "taken", detail: `github.com/${slug} exists.` };
  }
  if (user.status === 403 || user.status === 429) {
    return {
      ...check,
      status: "unknown",
      detail: "GitHub rate limit reached. Open the profile to verify manually.",
    };
  }
  if (user.status !== 404) {
    return {
      ...check,
      status: "unknown",
      detail: `GitHub returned HTTP ${user.status ?? "unknown"}.`,
    };
  }

  // A GitHub organisation can exist even when no user has the name.
  const org = await requestStatus(
    `https://api.github.com/orgs/${encodeURIComponent(slug)}`,
    deps,
    headers,
  );

  if (org.error) {
    return { ...check, status: "error", detail: "GitHub could not be reached." };
  }
  if (org.status === 200) {
    return { ...check, status: "taken", detail: `github.com/${slug} exists as an organisation.` };
  }
  if (org.status === 404) {
    return { ...check, status: "clear", detail: "No GitHub user or organisation with this slug." };
  }
  if (org.status === 403 || org.status === 429) {
    return {
      ...check,
      status: "unknown",
      detail: "GitHub rate limit reached. Open the profile to verify manually.",
    };
  }
  return {
    ...check,
    status: "unknown",
    detail: `GitHub returned HTTP ${org.status ?? "unknown"}.`,
  };
}

async function checkPackageRegistry(
  id: "npm" | "pypi",
  label: string,
  packageName: string,
  packageUrl: string,
  profileUrl: string,
  deps: RegistryDeps,
): Promise<RegistryCheck> {
  const check = base(id, label, profileUrl, "registry");
  const response = await requestStatus(packageUrl, deps);

  if (response.error) {
    return { ...check, status: "error", detail: `${label} could not be reached.` };
  }
  if (response.status === 200) {
    return { ...check, status: "taken", detail: `The package name “${packageName}” is already registered.` };
  }
  if (response.status === 404) {
    return { ...check, status: "clear", detail: "No package with this exact name." };
  }
  if (response.status === 403 || response.status === 429) {
    return {
      ...check,
      status: "unknown",
      detail: `${label} rate limit reached. Verify manually.`,
    };
  }
  return {
    ...check,
    status: "unknown",
    detail: `${label} returned HTTP ${response.status ?? "unknown"}.`,
  };
}

const SOCIALS: {
  id: string;
  label: string;
  host: string;
  url: (handle: string) => string;
  query: (handle: string) => string;
}[] = [
  {
    id: "instagram", label: "Instagram", host: "instagram.com",
    url: (handle) => `https://www.instagram.com/${encodeURIComponent(handle)}/`,
    query: (handle) => `site:instagram.com "${handle}"`,
  },
  {
    id: "x", label: "X", host: "x.com",
    url: (handle) => `https://x.com/${encodeURIComponent(handle)}`,
    query: (handle) => `site:x.com "${handle}"`,
  },
  {
    id: "linkedin", label: "LinkedIn", host: "linkedin.com",
    url: (handle) => `https://www.linkedin.com/company/${encodeURIComponent(handle)}`,
    query: (handle) => `site:linkedin.com/company "${handle}"`,
  },
  {
    id: "tiktok", label: "TikTok", host: "tiktok.com",
    url: (handle) => `https://www.tiktok.com/@${encodeURIComponent(handle)}`,
    query: (handle) => `site:tiktok.com "@${handle}"`,
  },
  {
    id: "youtube", label: "YouTube", host: "youtube.com",
    url: (handle) => `https://www.youtube.com/@${encodeURIComponent(handle)}`,
    query: (handle) => `site:youtube.com "@${handle}"`,
  },
];

/** Manual rows remain the honest fallback when the research engine is down. */
export function socialChecks(slug: string): RegistryCheck[] {
  return SOCIALS.map((platform) => ({
    ...base(platform.id, platform.label, platform.url(slug), "social"),
    status: "manual",
    detail: "Needs Manual Check — live search was unavailable; open the profile to verify.",
  }));
}

function isExactHandleHit(url: string, host: string, slug: string): boolean {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname !== host && !hostname.endsWith(`.${host}`)) return false;
    const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Profile paths are /handle, /company/handle and /@handle. A deeper path
    // (/@handle/video/…) is content, not proof that the profile itself exists.
    return new RegExp(`^/(?:company/|@)?${escaped}/?$`, "i").test(parsed.pathname);
  } catch {
    return false;
  }
}

async function checkSocialHandle(
  platform: (typeof SOCIALS)[number],
  slug: string,
  deps: RegistryDeps,
): Promise<RegistryCheck> {
  const check = base(platform.id, platform.label, platform.url(slug), "social");
  const search: SocialSearchFn = deps.socialSearch ?? ((query, opts) =>
    webSearch(query, { ...opts, limit: 5 }));
  try {
    const result = await search(platform.query(slug), { signal: deps.signal });
    if (!result.ok) return { ...check, status: "manual", detail: "Needs Manual Check — live search was unavailable." };
    const hit = result.results.find((item) => isExactHandleHit(item.url, platform.host, slug));
    if (hit) {
      return {
        ...check,
        status: "taken",
        url: hit.url,
        detail: `Taken — live profile found: ${hit.url}`,
      };
    }
    return {
      ...check,
      status: "manual",
      detail: "Needs Manual Check — no exact live profile was found in search. Open the profile to verify; absence from search is not proof the handle is free.",
    };
  } catch {
    return { ...check, status: "manual", detail: "Needs Manual Check — the search request failed." };
  }
}

export async function checkRegistries(
  slug: string,
  options: { includeSocial?: boolean } = {},
  deps: RegistryDeps = {},
): Promise<RegistryCheck[]> {
  const automated = await Promise.all([
    checkGithub(slug, deps),
    checkPackageRegistry(
      "npm",
      "npm package",
      slug,
      `https://registry.npmjs.org/${encodeURIComponent(slug)}`,
      `https://www.npmjs.com/package/${encodeURIComponent(slug)}`,
      deps,
    ),
    checkPackageRegistry(
      "pypi",
      "PyPI package",
      slug,
      `https://pypi.org/pypi/${encodeURIComponent(slug)}/json`,
      `https://pypi.org/project/${encodeURIComponent(slug)}/`,
      deps,
    ),
  ]);

  if (options.includeSocial === false) return automated;

  const manualFallback = new Map(socialChecks(slug).map((item) => [item.id, item]));
  const settled = await mapBoundedSettled(SOCIALS, 5, (platform) =>
    checkSocialHandle(platform, slug, deps));
  const social = settled.map((outcome, index) =>
    outcome.status === "fulfilled" ? outcome.value : manualFallback.get(SOCIALS[index]!.id)!,
  );
  return [...automated, ...social];
}
