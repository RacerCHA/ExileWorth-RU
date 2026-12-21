// Rebuild the link index, never mirror game artwork. Optional first argument:
// a folder with www-static.json, ee-items.ndjson, repoe/base_items.min.json,
// and ninja03/Unique*.json. Generated files contain names and GGG CDN URLs only.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { log } from 'node:console';
import assert from 'node:assert/strict';
const folder = 'apps/windows/src/';
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const { items, league } = await json(folder + 'quick-data.json');
const ru = new Map(
  (await json('packages/item-parser/src/data/ru-items.json')).map(([name, en]) => [
    en,
    name,
  ]),
);
async function source(file, url) {
  if (argv[2]) return readFile(join(argv[2], file), 'utf8');
  await delay(1550);
  const response = await globalThis.fetch(url, {
    signal: globalThis.AbortSignal.timeout(30000),
    headers: {
      'User-Agent': 'CHApoe-Overlay/0.4.3 (+https://github.com/RacerCHA/ExileWorth-RU)',
    },
  });
  if (!response.ok) throw new Error(file + ' returned ' + response.status);
  return response.text();
}
const relative = '/gen/image/';
const origin = 'https://web.poecdn.com';
const urls = Object.create(null);
const direct = new Map(),
  visuals = new Map(),
  byName = new Map();
function inspect(url) {
  if (
    typeof url !== 'string' ||
    !/^https:\/\/web\.poecdn\.com\/gen\/image\/[\w-]+\/[a-f0-9]+\/[\w.%+-]+\.png$/.test(
      url,
    )
  )
    return;
  try {
    const encoded = url.slice((origin + relative).length).split('/')[0];
    const [, , art] = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (art.realm === 'poe2' && art.f?.startsWith('2DItems/')) return art.f;
  } catch {
    /* Missing or new art format: don't substitute another item. */
  }
}
function remember(name, url) {
  const visual = inspect(url);
  if (!visual || !name || name === 'INCOMPLETE' || name.startsWith('[DNT]')) return;
  if (!visuals.has(visual)) visuals.set(visual, url);
  if (!byName.has(name)) byName.set(name, new Map());
  byName.get(name).set(visual, url);
}
const official = JSON.parse(
  await source('www-static.json', 'https://www.pathofexile.com/api/trade2/data/static'),
);
for (const { id, text, image } of official.result.flatMap((group) => group.entries)) {
  if (!image || !id || id === 'sep') continue;
  const url = image.startsWith(relative) ? origin + image : image;
  assert.ok(inspect(url) && /^[a-z0-9-]{1,64}$/.test(id), id);
  urls[id] = url;
  direct.set(text, id);
  remember(text, url);
}
// Pick up GGG links for equipment, originals from actual unique listings,
// gems and other items that are not in the currency exchange catalogue.
const ee = await source(
  'ee-items.ndjson',
  'https://raw.githubusercontent.com/Kvan7/Exiled-Exchange-2/66029a3d5accfd4a10b0a90f1fb0bc01cfc1c1d0/renderer/public/data/ru/items.ndjson',
);
for (const line of ee.trim().split(/\r?\n/)) {
  const { refName, icon } = JSON.parse(line);
  remember(refName, icon);
}
const variants = new Map();
for (const category of [
  'UniqueWeapons',
  'UniqueArmours',
  'UniqueAccessories',
  'UniqueFlasks',
  'UniqueCharms',
  'UniqueJewels',
  'UniqueSanctumRelics',
  'UniqueTablets',
]) {
  const page = JSON.parse(
    await source(
      'ninja03/' + category + '.json',
      'https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=' +
        encodeURIComponent(league) +
        '&type=' +
        category,
    ),
  );
  for (const { name, baseType, icon } of page.lines) {
    remember(name, icon);
    if (!name || !baseType || !inspect(icon)) continue;
    const variant = name + '|' + baseType;
    if (!variants.has(variant)) variants.set(variant, new Map());
    variants.get(variant).set(inspect(icon), icon);
  }
}
// Multiple bases can use exactly the same inventory file. Use the complete
// file identity (not a basename, fuzzy search, item class, colour or silhouette).
const bases = JSON.parse(
  await source(
    'repoe/base_items.min.json',
    'https://repoe-fork.github.io/poe2/base_items.min.json',
  ),
);
for (const { name, visual_identity: visual, release_state: state } of Object.values(
  bases,
)) {
  if (!name || !visual?.dds_file || state !== 'released') continue;
  const asset = visual.dds_file.replace(/^Art\//, '').replace(/\.dds$/i, '');
  remember(name, visuals.get(asset));
}
function art(id, en) {
  if (id && urls[id]) return id;
  if (direct.has(en)) return direct.get(en);
  const candidates = byName.get(en);
  if (candidates?.size !== 1) return '';
  return link(candidates.values().next().value);
}
function link(url) {
  const key = 'ggg-' + createHash('sha256').update(url).digest('hex').slice(0, 20);
  urls[key] = url;
  return key;
}
// Shared names such as Grand Spectrum have different inventory art per base.
// Unambiguous names can continue using the main lookup.
const overrides = {};
for (const [variant, images] of variants) {
  const name = variant.split('|')[0];
  if (images.size === 1 && byName.get(name)?.size > 1)
    overrides[variant] = link(images.values().next().value);
}
await writeFile(folder + 'item-variants.json', JSON.stringify(overrides, null, 2) + '\n');
const short = {
  exalted: 'возв.',
  divine: 'бож.',
  chaos: 'хаос',
  regal: 'царей',
  aug: 'усил.',
  transmute: 'превр.',
  alch: 'алх.',
  vaal: 'ваал',
  chance: 'удачи',
  gcp: 'призма',
  annul: 'отмены',
  mirror: 'зеркало',
  artificers: 'астром.',
};
const alt = {
  exalted: ['ex', 'exa', 'возв.', 'экз'],
  divine: ['div', 'бож.', 'див'],
  chaos: ['c', 'хаос'],
  regal: ['царей'],
  alch: ['alchemy', 'алх.'],
  aug: ['augmentation', 'усил.'],
  transmute: ['transmutation', 'превр.'],
  vaal: ['ваал'],
  chance: ['удачи'],
  annul: ['отмены'],
};
const rows = [];
for (const [path, [en, id]] of Object.entries(items)) {
  const name = ru.get(en);
  if (!name || !/\p{Script=Cyrillic}/u.test(name)) continue;
  rows.push([name, short[id] ?? name, art(id, en), en, path, id, ...(alt[id] ?? [])]);
}
// Keep legacy PoE 1 text aliases separate from the PoE 2 artwork.
for (const [id, en, name, abbr] of [
  ['alt', 'Orb of Alteration', 'Сфера перемен', 'перемен'],
  ['scour', 'Orb of Scouring', 'Сфера очищения', 'очищ.'],
  ['fusing', 'Orb of Fusing', 'Сфера соединения', 'соед.'],
  ['jewellers', 'Jeweller’s Orb', 'Сфера златокузнеца', 'златок.'],
  ['chrom', 'Chromatic Orb', 'Цветная сфера', 'цветн.'],
  ['regret', 'Orb of Regret', 'Сфера раскаяния', 'раск.'],
  ['blessed', 'Blessed Orb', 'Благодатная сфера', 'благ.'],
  ['chisel', "Cartographer's Chisel", 'Резец картографа', 'резец'],
  ['ancient', 'Ancient Orb', 'Древняя сфера', 'древн.'],
  ['horizon', 'Orb of Horizons', 'Сфера горизонтов', 'гориз.'],
  ['perandus', 'Perandus Coin', 'Монета Перандуса', 'монета'],
  ['gold', 'Gold', 'Золото', 'зол.'],
])
  if (!rows.some((row) => row[5] === id)) rows.push([name, abbr, '', en, '', id]);
const used = new Set(rows.map((r) => r[3]));
for (const [en, id] of direct)
  if (!used.has(en)) {
    const name = ru.get(en) ?? en;
    rows.push([name, short[id] ?? name, id, en, '', id, ...(alt[id] ?? [])]);
    used.add(en);
  }
for (const [en, name] of ru) {
  if (used.has(en)) continue;
  const icon = art('', en);
  if (icon || en.startsWith('Uncut ')) rows.push([name, name, icon, en]);
}
assert.ok(urls.exalted && urls.divine && urls.chaos && direct.size >= 600);
const write = (file, values, left, right) =>
  writeFile(folder + file, left + '\n' + values.join(',\n') + '\n' + right + '\n');
await write(
  'currency-names.json',
  rows.map((r) => JSON.stringify(r)),
  '[',
  ']',
);
await write(
  'item-icons.json',
  Object.keys(urls)
    .sort()
    .map((key) => JSON.stringify(key) + ':' + JSON.stringify(urls[key])),
  '{',
  '}',
);
log({
  exchange: direct.size,
  names: rows.filter((r) => r[2]).length,
  pngLinks: new Set(Object.values(urls)).size,
});
