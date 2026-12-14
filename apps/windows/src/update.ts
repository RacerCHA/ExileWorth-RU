import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  checkForUpdate,
  parseVersion,
  type UpdateCache,
  type UpdateFetch,
  type UpdateStatus,
} from '@vaaluation/updates';

const USER_AGENT = 'ExileWorth-Windows (+https://github.com/wild-butterfly/ExileWorth)';

const realFetch: UpdateFetch = (url, init) =>
  fetch(url, { headers: init.headers, signal: AbortSignal.timeout(15_000) });

async function readCache(path: string): Promise<UpdateCache | null> {
  try {
    const saved: unknown = JSON.parse(await readFile(path, 'utf8'));
    return typeof saved === 'object' && saved !== null ? (saved as UpdateCache) : null;
  } catch {
    return null; // First run, or a damaged file: start afresh.
  }
}

async function writeCache(path: string, cache: UpdateCache) {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, JSON.stringify(cache));
    await rename(`${path}.tmp`, path);
  } catch {
    // Not being able to save only means the next launch asks GitHub again.
  }
}

/**
 * The Windows app's update check: the newest Windows release on GitHub,
 * compared with the running version. The cache file is the app's own
 * (under %LOCALAPPDATA%\Vaaluation), so the interval and back-off hold
 * across restarts.
 */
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
    fetch,
    userAgent: USER_AGENT,
    cache: await readCache(cachePath),
    manual: refresh,
    ...(now === undefined ? {} : { now }),
  });
  await writeCache(cachePath, cache);
  return status;
}
