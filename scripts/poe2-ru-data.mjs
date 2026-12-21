// Rebuild the offline Russian catalogue. No item or clipboard data leaves the app.
// Accept an optional cache directory with previously downloaded snapshots.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';

const output = new URL('../packages/item-parser/src/data/', import.meta.url);
const ee =
  'https://raw.githubusercontent.com/Kvan7/Exiled-Exchange-2/a025aebee21c7cda8076186806df482bba791204/renderer/public/data/ru/items.ndjson';
async function source(file, url) {
  if (argv[2]) return readFile(join(argv[2], file), 'utf8');
  await delay(1500);
  const response = await globalThis.fetch(url, {
    headers: { 'User-Agent': 'ExileWorth-RU/0.1.46 (developer, data localization)' },
  });
  if (!response.ok) throw new Error(url + ' returned ' + response.status);
  return response.text();
}

async function trade(dataset, locale) {
  const json = await source(
    locale + '-' + dataset + '.json',
    'https://' + locale + '.pathofexile.com/api/trade2/data/' + dataset,
  );
  return JSON.parse(json).result.flatMap((group) => group.entries);
}
async function pairs(dataset) {
  const ru = await trade(dataset, 'ru');
  const en = new Map((await trade(dataset, 'www')).map((row) => [row.id, row.text]));
  return ru.flatMap(({ id, text }) =>
    id && id !== 'sep' && text && en.get(id) ? [[text, en.get(id)]] : [],
  );
}

// Trade /items has no language-independent key. Do not zip arrays by position.
// Use paired game data and explicitly reviewed additions/renames from trade.
const english = await trade('items', 'www');
const names = new Set(english.flatMap((row) => [row.type, row.name]).filter(Boolean));
const items = new Map();
const bases = new Set(['Runeforged Array Buckler']);
const add = (ru, en) => {
  if (!ru || !en) return;
  if (!items.has(ru)) items.set(ru, en);
  if (items.get(ru) !== en) items.set(ru, null);
};
const data = await source('ee-items.ndjson', ee);
for (const line of data.trim().split(/\r?\n/)) {
  const { name, refName, craftable } = JSON.parse(line);
  if (
    craftable &&
    /^(?:Amulet|Belt|Ring|Jewel|Body Armour|Boots|Gloves|Helmet|Shield|Buckler|Targe|CrestShield|Focus|Quiver|Flask|Charm|Dagger|Sceptre|Staff|Warstaff|Bow|Crossbow|Spear|Wand|Talisman|TrapTool|Flail|(?:One|Two) Hand (?:Sword|Mace|Axe)|Map|TowerAugment|Relic)$/.test(
      craftable.category,
    )
  )
    bases.add(refName);
  if (names.has(refName)) add(name, refName);
}
for (const pair of await pairs('static')) add(...pair);
for (const [ru, en] of Object.entries({
  'Руннокованый колющий баклер': 'Runeforged Array Buckler',
  Барнабас: 'Byrnabas',
  'Воин дорог': 'The Road Warrior',
  'Осколок Лоратты': 'Splinter of Lorrata',
  'Литой догмат': 'Molten Tenet',
  'Путь Эштеры': "Eshtera's Path",
  'Решимость Сафрина': "Safrin's Resolve",
  'Долгожительство Заиды': "Zaida's Longevity",
  'Обет прощения': 'Pledge of Absolution',
  'Рога Бриндена': 'Horns of Brynden',
  Грёза: 'Reverie',
  'Кусачий шквал': 'The Biting Gale',
  'Клятва Наомы': 'Vow of Naoma',
}))
  if (names.has(en)) add(ru, en);

const stats = new Map();
for (const [ru, en] of await pairs('stats')) {
  // Local/global selection is handled by StatIndex using the equipment slot.
  const key = ru.replace(/ \(На предмете\)$/i, '').trim();
  const value = en.replace(/ \(Local\)$/i, '').trim();
  if (!key || !value || key.split('#').length !== value.split('#').length) continue;
  if (!stats.has(key)) stats.set(key, value);
  if (stats.get(key)?.toLowerCase() !== value.toLowerCase()) stats.set(key, null);
}
assert.equal(items.get('Сфера возвышения'), 'Exalted Orb');
assert.equal(items.get('Охотник за головами'), 'Headhunter');
assert.equal(stats.get('# к максимуму здоровья'), '# to maximum Life');
for (const [name, dict] of [
  ['items', items],
  ['stats', stats],
]) {
  const rows = [...dict]
    .filter(([, en]) => en)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (name === 'items') {
    // Limit magic-affix removal to gear bases, never a currency or unique
    // whose translated name happens to be part of a longer phrase.
    for (const row of rows) if (bases.has(row[1])) row.push(true);
  }
  assert(rows.length > 4000, 'Incomplete ' + name);
  await writeFile(
    new URL('ru-' + name + '.json', output),
    '[\n' + rows.map((row) => JSON.stringify(row)).join(',\n') + '\n]\n',
  );
  globalThis.console.log(name, rows.length);
}
