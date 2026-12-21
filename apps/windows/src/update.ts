import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  checkForUpdate,
  isNewer,
  parseVersion,
  type AvailableRelease,
  type GitHubRelease,
  type ReleaseDownload,
  type UpdateCache,
  type UpdateFetch,
  type UpdateStatus,
} from '@vaaluation/updates';

const repository = 'RacerCHA/ExileWorth-RU';
const page = 'https://github.com/' + repository + '/releases';
const USER_AGENT = 'CHApoe-Overlay (+' + page + ')';
const versionTag = /^v((?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2})$/;
const maxBytes = 512 * 1024 * 1024;

const realFetch: UpdateFetch = (url, init) =>
  fetch(url, {
    headers: init.headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });

function asset(release: GitHubRelease, name: string): ReleaseDownload | undefined {
  if (!Array.isArray(release.assets)) return;
  const matches = release.assets.filter((a) => a?.name === name);
  if (matches.length !== 1) return;
  const file = matches[0]!;
  const url = page + '/download/' + release.tag_name + '/' + name;
  if (
    file.browser_download_url !== url ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    file.size > maxBytes ||
    typeof file.digest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/i.test(file.digest)
  )
    return;
  return { name, url, size: file.size, sha256: file.digest.slice(7).toLowerCase() };
}

export function selectOverlayRelease(
  releases: readonly GitHubRelease[],
): AvailableRelease | null {
  let latest: AvailableRelease | null = null;
  for (const release of releases) {
    if (release.draft !== false || release.prerelease !== false) continue;
    const version = versionTag.exec(release.tag_name)?.[1];
    if (!version || (latest && !isNewer(version, latest.version))) continue;
    const pageUrl = page + '/tag/' + release.tag_name;
    if (release.html_url !== pageUrl) continue;
    const download = asset(release, 'CHApoe-Overlay-' + version + '-Windows-x64.zip');
    const setup = asset(release, 'CHApoe-Overlay-' + version + '-Setup.exe');
    if (!download || !setup) continue;
    latest = {
      platform: 'windows',
      version,
      tag: release.tag_name,
      pageUrl,
      download,
      setup,
      name: 'CHApoe Overlay ' + version,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
      notes: typeof release.body === 'string' ? release.body.slice(0, 4000) : '',
    };
  }
  return latest;
}

async function readCache(
  path: string,
  currentVersion: string,
): Promise<UpdateCache | null> {
  try {
    const saved = JSON.parse(await readFile(path, 'utf8'));
    if (saved?.repository !== repository || saved.platform !== 'windows') return null;
    // Keep throttling, but never trust a URL or digest from disk for installation.
    // Revalidate an available update with a fresh 200 before offering it.
    if (
      saved.latest &&
      (typeof saved.latest.version !== 'string' ||
        isNewer(saved.latest.version, currentVersion) ||
        !parseVersion(saved.latest.version))
    ) {
      delete saved.latest;
      delete saved.etag;
      delete saved.checkedAt;
    }
    return saved;
  } catch {
    return null;
  }
}

async function writeCache(path: string, cache: UpdateCache) {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify({ ...cache, repository }));
    await rename(`${path}.tmp`, path);
  } catch {
    // Not being able to save only means the next launch asks GitHub again.
  }
}

export async function checkUpdate(
  currentVersion: unknown,
  cachePath: unknown,
  refresh: boolean,
  fetch: UpdateFetch = realFetch,
  now?: number,
): Promise<UpdateStatus> {
  if (typeof currentVersion !== 'string' || !parseVersion(currentVersion))
    throw new Error('Unknown app version.');
  if (typeof cachePath !== 'string' || !cachePath.endsWith('.json'))
    throw new Error('Unsupported update cache.');
  const { status, cache } = await checkForUpdate({
    platform: 'windows',
    currentVersion,
    feed: {
      url: 'https://api.github.com/repos/' + repository + '/releases?per_page=30',
      select: selectOverlayRelease,
    },
    fetch,
    userAgent: USER_AGENT,
    cache: await readCache(cachePath, currentVersion),
    manual: refresh,
    ...(now === undefined ? {} : { now }),
  });
  await writeCache(cachePath, cache);
  return status;
}
