import {
  RELEASES_API,
  selectLatestRelease,
  type AvailableRelease,
  type GitHubRelease,
  type UpdatePlatform,
} from './releases';
import { isNewer } from './version';

/**
 * Unauthenticated GitHub API calls are limited to 60 an hour per IP address,
 * shared by everything on that network. A check therefore runs at most every
 * few hours, sends the last ETag (a 304 reply does not count against the
 * limit), and backs off after errors or a rate-limit reply. Being offline is
 * not an error the user needs to see: the last known result is kept.
 */
export const AUTOMATIC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const MANUAL_INTERVAL_MS = 60 * 1000;
const FIRST_BACKOFF_MS = 15 * 60 * 1000;
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;

export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}
export type UpdateFetch = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<FetchResponse>;

/** Saved between launches. Every field is optional so an old or damaged file still loads. */
export interface UpdateCache {
  platform?: UpdatePlatform;
  etag?: string;
  checkedAt?: number;
  latest?: AvailableRelease | null;
  /** No request before this time (epoch ms), after an error or rate limit. */
  retryAt?: number;
  failures?: number;
}

export type UpdateProblem = 'offline' | 'rate-limited' | 'unavailable';

export interface UpdateStatus {
  currentVersion: string;
  latest: AvailableRelease | null;
  updateAvailable: boolean;
  /** When GitHub last answered (epoch ms), or null if it never has. */
  checkedAt: number | null;
  /** Why this check could not reach GitHub; the cached result is still returned. */
  problem: UpdateProblem | null;
  /** True when no request was made because the last answer is recent enough. */
  fromCache: boolean;
}

export interface CheckOptions {
  /** A product-specific feed may override the upstream repository and asset convention. */
  feed?: {
    url: string;
    select(releases: readonly GitHubRelease[]): AvailableRelease | null;
  };
  platform: UpdatePlatform;
  currentVersion: string;
  fetch: UpdateFetch;
  userAgent: string;
  cache?: UpdateCache | null;
  /** A user's "Check now": asks GitHub even if the last answer is recent, but not during a back-off. */
  manual?: boolean;
  now?: number;
}

function backoff(failures: number): number {
  return Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * 2 ** Math.max(0, failures - 1));
}

/** GitHub's Retry-After (seconds) or X-RateLimit-Reset (epoch seconds), as epoch ms. */
function rateLimitedUntil(
  response: FetchResponse,
  now: number,
  failures: number,
): number {
  const retryAfter = Number(response.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return now + retryAfter * 1000;
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset * 1000 > now)
    return Math.min(reset * 1000, now + MAX_BACKOFF_MS);
  return now + backoff(failures);
}

function isRateLimited(response: FetchResponse): boolean {
  return (
    response.status === 429 ||
    (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
  );
}

/** Returns the update status and the cache to save for next time. */
export async function checkForUpdate(
  options: CheckOptions,
): Promise<{ status: UpdateStatus; cache: UpdateCache }> {
  const now = options.now ?? Date.now();
  // A cache from the other platform (or none) is started afresh.
  const saved: UpdateCache =
    options.cache?.platform === options.platform ? options.cache : {};
  let cache: UpdateCache = { ...saved, platform: options.platform };

  const status = (problem: UpdateProblem | null, fromCache: boolean): UpdateStatus => {
    const latest = cache.latest ?? null;
    return {
      currentVersion: options.currentVersion,
      latest,
      updateAvailable: latest !== null && isNewer(latest.version, options.currentVersion),
      checkedAt: cache.checkedAt ?? null,
      problem,
      fromCache,
    };
  };

  if (cache.retryAt && now < cache.retryAt) {
    const problem = (cache.failures ?? 0) > 0 ? 'unavailable' : 'rate-limited';
    return { status: status(problem, true), cache };
  }
  const interval = options.manual ? MANUAL_INTERVAL_MS : AUTOMATIC_INTERVAL_MS;
  if (cache.checkedAt && now - cache.checkedAt >= 0 && now - cache.checkedAt < interval)
    return { status: status(null, true), cache };

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': options.userAgent,
  };
  if (cache.etag && cache.latest !== undefined) headers['If-None-Match'] = cache.etag;

  let response: FetchResponse;
  try {
    response = await options.fetch(options.feed?.url ?? RELEASES_API, { headers });
  } catch {
    const failures = (cache.failures ?? 0) + 1;
    cache = { ...cache, failures, retryAt: now + backoff(failures) };
    return { status: status('offline', false), cache };
  }

  if (response.status === 304) {
    cache = { ...cache, checkedAt: now, failures: 0 };
    delete cache.retryAt;
    return { status: status(null, false), cache };
  }
  if (isRateLimited(response)) {
    // A shared network can use up the hourly limit; that is not this app failing.
    cache = { ...cache, failures: 0, retryAt: rateLimitedUntil(response, now, 1) };
    return { status: status('rate-limited', false), cache };
  }
  if (response.status !== 200) {
    const failures = (cache.failures ?? 0) + 1;
    cache = { ...cache, failures, retryAt: now + backoff(failures) };
    return { status: status('unavailable', false), cache };
  }

  let releases: unknown;
  try {
    releases = await response.json();
  } catch {
    releases = null;
  }
  if (!Array.isArray(releases)) {
    const failures = (cache.failures ?? 0) + 1;
    cache = { ...cache, failures, retryAt: now + backoff(failures) };
    return { status: status('unavailable', false), cache };
  }

  const valid = releases.filter(
    (release): release is GitHubRelease =>
      typeof release === 'object' &&
      release !== null &&
      typeof (release as GitHubRelease).tag_name === 'string' &&
      typeof (release as GitHubRelease).html_url === 'string',
  );
  cache = {
    platform: options.platform,
    checkedAt: now,
    latest: options.feed
      ? options.feed.select(valid)
      : selectLatestRelease(valid, options.platform),
    failures: 0,
  };
  const etag = response.headers.get('etag');
  if (etag) cache.etag = etag;
  return { status: status(null, false), cache };
}
