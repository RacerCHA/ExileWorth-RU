// Snapshot only the public modifier catalogue. No cached prices or listings.
import { readFile, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { URL } from 'node:url';
import assert from 'node:assert/strict';

async function download() {
  const response = await globalThis.fetch(
    'https://www.pathofexile.com/api/trade2/data/stats',
    {
      headers: {
        'User-Agent': 'ExileWorth-RU/0.2.2 (https://github.com/RacerCHA/ExileWorth-RU)',
      },
    },
  );
  assert(response.ok, 'Trade catalogue HTTP ' + response.status);
  return response.json();
}
const { result } = argv[2]
  ? JSON.parse(await readFile(argv[2], 'utf8'))
  : await download();
const groups = result.map(({ label, entries }) => ({
  label,
  entries: entries.map(({ id, text, type }) => {
    assert([label, id, text, type].every((v) => typeof v === 'string' && v));
    return { id, text, type };
  }),
}));
assert(groups.some((group) => group.label === 'Explicit' && group.entries.length > 1500));
await writeFile(
  new URL('../apps/windows/src/poe2-preview.json', import.meta.url),
  JSON.stringify(groups) + '\n',
);
