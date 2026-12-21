// Populate only the Windows FormsCheck fixture cache. No PNG is added to any
// distribution. The offline checks must also pass when the CDN is unavailable.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { env } from 'node:process';
import { log } from 'node:console';
import assert from 'node:assert/strict';
const read = async (file) =>
  JSON.parse(await readFile('apps/windows/src/' + file, 'utf8'));
const urls = await read('item-icons.json');
const rows = await read('currency-names.json');
const folder = join(env.LOCALAPPDATA, 'Vaaluation', 'Catalogs', 'ItemIcons');
await mkdir(folder, { recursive: true });
const wanted = [
  'exalted',
  'divine',
  'chaos',
  'aug',
  'regal',
  'alch',
  'vaal',
  'transmute',
  'perfect-chaos-orb',
  'Greater Resolve Rune',
  'Amethyst Ring',
  'Crude Bow',
  "Thief's Torment",
];
const pending = [
  ...new Set(
    wanted.map((item) => {
      const url = urls[item] ?? urls[rows.find((r) => r[3] === item)?.[2]];
      assert.match(
        url,
        /^https:\/\/web\.poecdn\.com\/gen\/image\/[\w-]+\/[a-f0-9]+\/[\w%-]+\.png$/,
      );
      return url;
    }),
  ),
];
const count = pending.length;
let loaded = 0;
const deadline = globalThis.AbortSignal.timeout(18000);
async function worker() {
  while (pending.length) {
    const url = pending.pop();
    try {
      const response = await globalThis.fetch(url, {
        redirect: 'error',
        signal: deadline,
        headers: {
          'User-Agent':
            'CHApoe-Overlay/UI-test (+https://github.com/RacerCHA/ExileWorth-RU)',
        },
      });
      if (!response.ok || +response.headers.get('content-length') > 1048576) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 1048576 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a')
        continue;
      const key = createHash('sha256').update(url).digest('hex');
      await writeFile(join(folder, key + '.png'), bytes);
      loaded++;
    } catch {
      /* Network-dependent screenshots, network-independent tests. */
    }
  }
}
await Promise.all([worker(), worker()]);
log('Windows original art cache:', loaded, 'of', count);
