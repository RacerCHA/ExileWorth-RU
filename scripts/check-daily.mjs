import { build } from 'esbuild';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { argv } from 'node:process';
import { join } from 'node:path';
import { log } from 'node:console';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Buffer } from 'node:buffer';

const root = argv[2];
if (!root) throw Error('Provide the folder with builds.json and market.json');
async function validators() {
  const folder = await mkdtemp(join(tmpdir(), 'cha-daily-'));
  try {
    const outfile = join(folder, 'validate.cjs');
    await build({
      entryPoints: ['apps/windows/src/dailyData.ts'],
      bundle: true,
      platform: 'node',
      outfile,
    });
    return (await import(pathToFileURL(outfile).href)).default;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
const { validBuilds, validMarket } = await validators();
async function input(name, cap, valid) {
  const text = await readFile(join(root, name + '.json'), 'utf8');
  if (Buffer.byteLength(text) > cap) throw Error('Oversize ' + name);
  const object = JSON.parse(text);
  if (!valid(object, Date.now())) throw Error('Rejected by overlay: ' + name);
  return object;
}
const builds = await input('builds', 64 * 1024, validBuilds);
const market = await input('market', 2 * 1024 * 1024, validMarket);
const pairs = new Set(
  [market.exchange, ...market.history].flatMap((h) =>
    Object.keys(h.leagues[market.league]),
  ),
);
log('League', market.league);
log(
  'Ladder sample',
  builds.capturedAt,
  builds.characters,
  'characters',
  builds.builds.length,
  'profiles',
);
log(
  'Latest completed hour',
  new Date(market.exchange.at).toISOString(),
  pairs.size,
  'exchange rates across',
  1 + market.history.length,
  'hours',
);
log(
  'Unique variants',
  Object.values(market.uniques).reduce(
    (sum, page) => sum + Object.keys(page.lines).length,
    0,
  ),
);
