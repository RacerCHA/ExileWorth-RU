import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { UpdateFetch } from '@vaaluation/updates';
import { checkUpdate } from '../src/update';
import releases from '../../../packages/updates/test/fixtures/releases.json';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

async function cacheFile() {
  const folder = await mkdtemp(join(tmpdir(), 'exileworth-update-'));
  folders.push(folder);
  return join(folder, 'nested', 'update-check.json');
}

describe('Windows update check', () => {
  it('offers the newest Windows ZIP and saves the cache for the next launch', async () => {
    const path = await cacheFile();
    let requests = 0;
    const fetch: UpdateFetch = async () => {
      requests++;
      return {
        status: 200,
        headers: { get: (name) => (name === 'etag' ? '"v1"' : null) },
        json: async () => releases,
      };
    };
    const now = Date.UTC(2026, 11, 11);
    const status = await checkUpdate('0.1.26.0', path, false, fetch, now);
    expect(status).toMatchObject({
      updateAvailable: true,
      latest: {
        version: '0.1.28',
        download: { name: 'ExileWorth-0.1.28-Windows-x64.zip' },
      },
    });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      platform: 'windows',
      etag: '"v1"',
    });

    // The next launch, an hour later, answers from the saved file.
    const again = await checkUpdate('0.1.26', path, false, fetch, now + 3_600_000);
    expect(requests).toBe(1);
    expect(again).toMatchObject({ updateAvailable: true, fromCache: true });
  });

  it('revalidates a recent no-update result without bypassing the one-minute limit', async () => {
    const path = await cacheFile();
    let calls = 0;
    const fetch: UpdateFetch = async () => {
      calls++;
      return {
        status: 200,
        headers: { get: () => null },
        json: async () => (calls === 1 ? releases.slice(1) : releases),
      };
    };
    const now = Date.now();
    expect((await checkUpdate('0.1.27', path, true, fetch, now)).updateAvailable).toBe(
      false,
    );
    expect((await checkUpdate('0.1.27', path, true, fetch, now + 30000)).fromCache).toBe(
      true,
    );
    expect(
      await checkUpdate('0.1.27', path, true, fetch, now + 15 * 60000),
    ).toMatchObject({
      updateAvailable: true,
      latest: { version: '0.1.28' },
    });
    expect(calls).toBe(2);
  });

  it('answers offline without an error', async () => {
    const status = await checkUpdate('0.1.28', await cacheFile(), true, async () => {
      throw new TypeError('fetch failed');
    });
    expect(status).toMatchObject({
      problem: 'offline',
      updateAvailable: false,
      latest: null,
    });
  });

  it('refuses a request without a version or cache file', async () => {
    const fetch: UpdateFetch = async () => {
      throw new Error('not called');
    };
    await expect(checkUpdate(undefined, await cacheFile(), false, fetch)).rejects.toThrow(
      'Unknown app version.',
    );
    await expect(
      checkUpdate('0.1.28', 'C:\\Windows\\win.ini', false, fetch),
    ).rejects.toThrow('Unsupported update cache.');
  });
});
