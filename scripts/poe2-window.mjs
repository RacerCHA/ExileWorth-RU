/* global console, process */
// Build compact field-only snapshots. Never include player, seller, flavour text or icon data.
import { build } from 'esbuild';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
const folder = await mkdtemp(join(tmpdir(), 'cha-market-'));
let sheet;
try {
  const outfile = join(folder, 'sheet.cjs');
  await build({
    entryPoints: ['apps/windows/src/marketSheet.ts'],
    bundle: true,
    platform: 'node',
    outfile,
  });
  sheet = (await import(pathToFileURL(outfile).href)).default;
} finally {
  await rm(folder, { recursive: true, force: true });
}
// Given public PoE 2 currency-exchange digests named <next_change_id>.json,
// keep only six completed hours in public leagues. Keep unique timestamps intact.
const path = 'apps/windows/src/quick-data.json';
const current = JSON.parse(await readFile(path, 'utf8'));
const root = process.argv[2];
const { readdir } = await import('node:fs/promises');
const files = (await readdir(root))
  .filter((name) => /^\d{10}\.json$/.test(name))
  .sort()
  .reverse()
  .slice(0, 6);
const sheets = [];
for (const name of files) {
  const body = JSON.parse(await readFile(join(root, name), 'utf8'));
  const at = Number(body.next_change_id) * 1000;
  if (
    name !== String(body.next_change_id) + '.json' ||
    at % sheet.HOUR ||
    at > Date.now()
  )
    throw Error('Invalid period ' + name);
  const digest = sheet.makeDigest(body, at - sheet.HOUR);
  for (const league of Object.keys(digest.leagues))
    if (!Object.hasOwn(current.exchange.leagues, league)) delete digest.leagues[league];
  if (
    !digest.leagues[current.league] ||
    (sheets.length && at !== sheets.at(-1).at - sheet.HOUR)
  )
    throw Error('Missing hour ' + name);
  sheets.push(digest);
}
if (sheets.length !== 6 || sheets[0].at < current.exchange.at)
  throw Error('Supply six recent consecutive digests');
[current.exchange, ...current.history] = sheets;
await writeFile(path, JSON.stringify(current) + '\n');
console.log(
  'Pairs in last hour',
  Object.keys(current.exchange.leagues[current.league]).length,
  'six hours',
  new Set(sheets.flatMap((s) => Object.keys(s.leagues[current.league]))).size,
);
