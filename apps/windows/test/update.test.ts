import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateFetch } from '@vaaluation/updates';
import { checkUpdate, selectOverlayRelease } from '../src/update';
import upstream from '../../../packages/updates/test/fixtures/releases.json';

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

async function cacheFile() {
  const folder = await mkdtemp(join(tmpdir(), 'chapoe-update-'));
  folders.push(folder);
  return join(folder, 'update-check.json');
}

const page = 'https://github.com/RacerCHA/ExileWorth-RU/releases';
function release(version: string) {
  return {
    tag_name: 'v' + version,
    html_url: page + '/tag/v' + version,
    draft: false,
    prerelease: false,
    assets: ['Windows-x64.zip', 'Setup.exe'].map((suffix, i) => {
      const name = 'CHApoe-Overlay-' + version + '-' + suffix;
      return {
        name,
        browser_download_url: page + '/download/v' + version + '/' + name,
        size: 345 + i,
        digest: 'sha256:' + (i ? 'a' : 'b').repeat(64),
      };
    }),
  };
}
function response(data: unknown, status = 200) {
  return {
    status,
    headers: { get: (name: string) => (name === 'etag' ? '"v1"' : null) },
    json: async () => data,
  };
}
describe('Windows CHApoe Overlay update check', () => {
  it('only considers complete, stable releases from the project itself', async () => {
    const r = release('0.4.0');
    const invalid = [
      { ...r, prerelease: true },
      { ...r, draft: true },
      release('0.4.0-beta.1'),
      release('0.4.0.0'),
      release('00.4.0'),
      { ...r, html_url: 'https://example.org' },
      { ...r, assets: r.assets.slice(0, 1) },
      { ...r, assets: [...r.assets, r.assets[0]!] },
      ...[
        { size: 0 },
        { size: 1.5 },
        { size: 1024 ** 3 },
        { digest: 'sha256:777' },
        { browser_download_url: 'https://example.org/setup.exe' },
        { browser_download_url: r.assets[1]!.browser_download_url + '?bad' },
        { browser_download_url: release('0.3.8').assets[1]!.browser_download_url },
      ].map((patch) => ({ ...r, assets: [r.assets[0]!, { ...r.assets[1]!, ...patch }] })),
    ];
    expect(selectOverlayRelease([...invalid, ...upstream])).toBeNull();
    const fetch = vi.fn<UpdateFetch>(async () =>
      response([...invalid, release('0.3.1'), release('0.3.10'), release('0.3.9')]),
    );
    const path = await cacheFile();
    const status = await checkUpdate('0.3.1.0', path, true, fetch);
    expect(fetch.mock.calls[0]![0]).toBe(
      'https://api.github.com/repos/RacerCHA/ExileWorth-RU/releases?per_page=30',
    );
    expect(status).toMatchObject({
      updateAvailable: true,
      latest: {
        version: '0.3.10',
        download: {
          name: 'CHApoe-Overlay-0.3.10-Windows-x64.zip',
          sha256: 'b'.repeat(64),
        },
        setup: { name: 'CHApoe-Overlay-0.3.10-Setup.exe', sha256: 'a'.repeat(64) },
      },
    });
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
      repository: 'RacerCHA/ExileWorth-RU',
      etag: '"v1"',
    });
  });
  it('revalidates cached upgrades and never installs stale metadata offline', async () => {
    const path = await cacheFile();
    const fetch = vi.fn<UpdateFetch>(async () => response([release('0.3.2')]));
    await writeFile(
      path,
      JSON.stringify({
        platform: 'windows',
        checkedAt: Date.now(),
        latest: { version: '9.9.9' },
      }),
    );
    const status = await checkUpdate('0.3.1', path, true, fetch);
    expect(status.latest?.version).toBe('0.3.2');
    const next = await checkUpdate('0.3.1', path, true, async () => {
      throw Error('offline');
    });
    expect(next).toMatchObject({
      updateAvailable: false,
      latest: null,
      problem: 'offline',
    });
    const again = await checkUpdate('0.3.1', path, true, fetch);
    expect(again.updateAvailable).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('revalidates using ETag, respects retry-after and never downgrades', async () => {
    const path = await cacheFile(),
      now = Date.now();
    const fetch = vi
      .fn<UpdateFetch>()
      .mockResolvedValueOnce(response([release('0.3.0')]))
      .mockResolvedValueOnce(response(null, 304))
      .mockResolvedValueOnce({
        ...response(null, 429),
        headers: { get: (k) => (k === 'retry-after' ? '1800' : null) },
      });
    for (const t of [0, 30000, 90000, 180000, 1200000]) {
      const status = await checkUpdate('0.3.1', path, true, fetch, now + t);
      expect(status.updateAvailable).toBe(false);
      if (t >= 180000) expect(status.problem).toBe('rate-limited');
    }
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1]![1].headers['If-None-Match']).toBe('"v1"');
  });
  it('refuses a request without a version or cache file', async () => {
    const fetch: UpdateFetch = async () => {
      throw new Error('not called');
    };
    await expect(checkUpdate(undefined, await cacheFile(), false, fetch)).rejects.toThrow(
      'Unknown app version.',
    );
    await expect(
      checkUpdate('0.3.1', 'C:\\Windows\\win.ini', false, fetch),
    ).rejects.toThrow('Unsupported update cache.');
  });
});
