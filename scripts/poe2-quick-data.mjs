/* global fetch, AbortSignal, console, process */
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
const [baseFile, staticFile, digestFile] = process.argv.slice(2);
const league = process.env.CHA_LEAGUE || 'Conquerors of Wraeclast';
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
async function download(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'CHApoe-Overlay/0.4.2 (https://github.com/RacerCHA/ExileWorth-RU)',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw Error(url + ' HTTP ' + res.status);
  return res.json();
}
const base = baseFile
  ? await json(baseFile)
  : await download('https://repoe-fork.github.io/poe2/base_items.min.json');
const catalog = staticFile
  ? await json(staticFile)
  : await download('https://www.pathofexile.com/api/trade2/data/static');
const trade = new Map(
  catalog.result.flatMap((group) =>
    group.entries
      .filter((e) => e.id && e.id !== 'sep' && e.text)
      .map((e) => [e.text, e.id]),
  ),
);
const end = Math.floor(Date.now() / sheet.HOUR) * 3600;
const digest = digestFile
  ? await json(digestFile)
  : await download('https://web.poecdn.com/api/currency-exchange/poe2/' + (end - 3600));
if (!digest.markets?.length) throw Error('No completed hour');
const exchange = sheet.makeDigest(digest, (digest.next_change_id - 3600) * 1000);
for (const id of Object.keys(exchange.leagues))
  if (
    ![
      league,
      'HC ' + league,
      'Standard',
      'Hardcore',
      'Early Access',
      'HC Early Access',
    ].includes(id)
  )
    delete exchange.leagues[id];
if (!exchange.leagues[league]) throw Error('League not in digest');
const classes = new Set(
  digest.markets.flatMap((m) =>
    m.market_pair.map((id) => base[id]?.item_class).filter(Boolean),
  ),
);
const items = Object.fromEntries(
  Object.entries(base)
    .filter(([, b]) => b.name && (classes.has(b.item_class) || trade.has(b.name)))
    .map(([id, b]) => [id, [b.name, trade.get(b.name) || '']]),
);
const uniques = {};
for (const category of sheet.uniqueCategories) {
  const source = process.env.CHA_SNAPSHOTS;
  const body = source
    ? await json(join(source, category + '.json'))
    : await download(sheet.uniqueURL(league, category));
  uniques[category] = sheet.parseUniques(body, league, Date.now());
  console.log(category, Object.keys(uniques[category].lines).length);
}
console.log('Exchange', league, Object.keys(exchange.leagues[league]).length);
await writeFile(
  'apps/windows/src/quick-data.json',
  JSON.stringify({ league, items, exchange, uniques }) + '\n',
);
