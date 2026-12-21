// Original UI symbols. Regenerate only when changing the artwork or the
// translation catalogue: npm install --no-save --package-lock=false @resvg/resvg-js@2.6.2
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
const { Resvg } = createRequire(import.meta.url)('@resvg/resvg-js');
const folder = 'apps/windows/src/';
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const items = (await json(folder + 'quick-data.json')).items;
const ru = new Map(
  (await json('packages/item-parser/src/data/ru-items.json')).map(([name, en]) => [
    en,
    name,
  ]),
);
// Shapes stay legible in 16–22 px columns. A unique silhouette or center mark
// distinguishes common currencies even with saturation turned down.
const star = 'M32 10 L37 25 52 32 37 37 32 53 27 37 12 32 27 25 Z';
const crystal = 'M32 6 50 21 45 45 32 58 16 43 14 21 Z';
const disk = 'M32 3 A29 29 0 1 1 31.99 3 Z';
const cut = 'M22 4H42L58 21V42L42 59H22L5 42V21Z';
const gem = 'M5 24 17 9H47L59 24 32 57Z';
const hex = 'M32 2 58 17V47L32 62 6 47V17Z';
const diamond = 'M32 2 60 32 32 62 4 32Z';
const symbols = {
  exalted: [
    'ffca68',
    '9c5315',
    disk,
    'M32 10 51 35 41 32 41 46 32 52 23 46 23 32 13 35Z M32 22 28 31 32 39 36 31Z',
  ],
  divine: ['fff2c5', 'b48052', hex, star],
  chaos: [
    'f6a96a',
    '793825',
    cut,
    'M16 19Q39 4 49 24L40 28Q33 17 24 22L30 28 12 32Z M48 45Q25 60 15 40L24 36Q31 47 40 42L34 36 52 32Z',
  ],
  regal: [
    'a7bffc',
    '4752ab',
    disk,
    'M12 19 24 28 32 13 40 28 52 19 46 42H18Z M20 45H44V50H20Z',
  ],
  aug: ['8eeaff', '286c96', hex, 'M27 13H37V27H51V37H37V51H27V37H13V27H27Z'],
  transmute: [
    '8cfcd6',
    '137a83',
    disk,
    'M31 11 50 24 41 29 30 22 22 29 27 33 12 36 14 21 18 24Z M33 53 14 40 23 35 34 42 42 35 37 31 52 28 50 43 46 40Z',
  ],
  alch: ['fff187', '916416', cut, 'M32 10 53 46H11Z M32 25 23 40H41Z'],
  vaal: [
    'ff7965',
    '8b102e',
    disk,
    'M12 17 24 21 32 38 40 21 52 17 42 43 32 52 22 43Z M32 12 36 19 32 26 28 19Z',
  ],
  chance: [
    'b6dfcf',
    '386766',
    disk,
    'M32 11 50 32 32 53 14 32Z M32 23 25 32 32 41 39 32Z',
  ],
  annul: [
    '9ce1ff',
    '255280',
    disk,
    'M32 12A20 20 0 1 1 31.99 12 M32 21A11 11 0 1 1 31.99 21',
  ],
  mirror: ['c2ffff', '41728b', diamond, 'M32 9 49 32 32 55 15 32Z M32 19 22 32 32 45Z'],
  gcp: ['8ffdda', '308178', gem, 'M14 24 22 15H42L50 24 32 46Z M25 26 32 38 39 26Z'],
  gem: ['ffb6ec', '78478a', gem, 'M14 24 32 15 50 24 32 28Z M23 29 32 34 41 29 32 46Z'],
  shard: ['80c3ff', '375c9f', crystal, 'M32 13 44 24 32 49Z'],
  essence: [
    'c78eff',
    '623991',
    crystal,
    'M32 12 Q31 28 43 30 Q47 45 32 50 Q14 39 25 27L27 36Z',
  ],
  rune: [
    '85eef4',
    '236873',
    hex,
    'M19 18 32 11 45 18V46L38 50V25L32 22 26 25V50L19 46Z M29 29H35V40H29Z',
  ],
  omen: [
    'd99cf5',
    '692985',
    diamond,
    'M11 32Q32 6 53 32Q32 58 11 32 M32 24A8 8 0 1 1 31.99 24',
  ],
  flask: [
    '84fcd1',
    '106867',
    'M22 4H42V14H39V20Q65 52 44 58H20Q0 52 25 20V14H22Z',
    'M18 37 Q28 32 35 37 T47 37L43 50 32 53 20 50Z',
  ],
  scroll: [
    'ffe4ac',
    '98603a',
    'M11 5H55L49 48 53 58H8L15 17Z',
    'M20 17H45V23H20Z M19 29H43V34H19Z M18 40H36V46H18Z',
  ],
  artificers: [
    'ffd398',
    '86603d',
    cut,
    'M32 11 50 21V43L32 53 14 43V21Z M32 20 22 26V38L32 44 42 38V26Z',
  ],
  chisel: [
    'd5e0f0',
    '526879',
    cut,
    'M15 38 38 13 51 25 27 50 12 53Z M23 39 38 22 42 26 27 43Z',
  ],
  jeweller: [
    'fd95ab',
    '9f4069',
    disk,
    'M32 11 50 21V43L32 53 14 43V21Z M32 19 21 26V38L32 45 43 38V26Z M32 26 38 32 32 38 26 32Z',
  ],
  tablet: ['c7daff', '4c5c8c', cut, 'M18 13H46V50H18Z M24 19H40V43H24Z M28 24H36V36H28Z'],
  orb: [
    'a2bcdf',
    '49577d',
    disk,
    'M32 13 49 24V40L32 51 15 40V24Z M32 23 23 28V36L32 41 41 36V28Z',
  ],
  coin: ['f3c25d', '8c5520', disk, 'M32 12 49 32 32 52 15 32Z M32 22 24 32 32 42 40 32Z'],
  lock: [
    'ffcf9c',
    '95562a',
    hex,
    'M17 27H22V22A10 10 0 0 1 42 22V27H47V46H17Z M28 27H36V22A4 4 0 0 0 28 22Z M29 32H35V40H29Z',
  ],
};
function render([tint, shadow, shape, mark], tier = 0) {
  const ticks = Array.from(
    { length: tier },
    (_, i) =>
      '<path d="M' +
      (30 + (i - (tier - 1) / 2) * 10) +
      ' 49l5 4v7h-10v-7z" fill="#fff5ce" stroke="#382012" stroke-width="1.5"/>',
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">
    <defs>
      <linearGradient id="frame" x2="0.35" y2="1"><stop stop-color="#fffdec"/><stop offset=".24" stop-color="#${tint}"/><stop offset=".55" stop-color="#${shadow}"/><stop offset=".85" stop-color="#${tint}"/><stop offset="1" stop-color="#${shadow}"/></linearGradient>
      <radialGradient id="core" cx=".35" cy=".29" r=".72"><stop stop-color="#${tint}"/><stop offset=".4" stop-color="#${shadow}"/><stop offset="1" stop-color="#101525"/></radialGradient>
      <linearGradient id="foil" x2=".18" y2="1"><stop stop-color="#ffffff"/><stop offset=".67" stop-color="#${tint}"/><stop offset="1" stop-color="#fff2bf"/></linearGradient>
    </defs>
    <path d="${shape}" fill="url(#frame)" stroke="#0a1120" stroke-width="1.8"/>
    <path d="${shape}" transform="translate(4 4) scale(.875)" fill="url(#core)" stroke="#2b2737" stroke-width="2"/>
    <path d="${mark}" fill-rule="evenodd" transform="translate(0 1)" stroke-width="3.2" stroke-linejoin="round" fill="#110d1b" stroke="#120e18"/>
    <path d="${mark}" fill-rule="evenodd" fill="url(#foil)"/>${ticks}</svg>`;
  return new Resvg(svg).render().asPng().toString('base64');
}
const png = Object.fromEntries(Object.entries(symbols).map(([id, s]) => [id, render(s)]));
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
function art(id, path, en) {
  if (Object.hasOwn(symbols, id)) return id;
  for (const [part, glyph] of [
    ['chaos', 'chaos'],
    ['exalted', 'exalted'],
    ['regal', 'regal'],
    ['transmutation', 'transmute'],
    ['augmentation', 'aug'],
    ['jeweller', 'jeweller'],
  ]) {
    if (id.includes(part) && id.split('-').includes('orb')) {
      const tier = id.startsWith('perfect') ? 3 : id.startsWith('greater') ? 2 : 1;
      const g = glyph + '-' + tier;
      png[g] ??= render(symbols[glyph], tier);
      return g;
    }
  }
  const s = (en + ' ' + path).toLowerCase();
  for (const [rx, key] of [
    [/shard|splinter|fragment/, 'shard'],
    [/rune|soulcore|talisman/, 'rune'],
    [/essence|catalyst/, 'essence'],
    [/omen/, 'omen'],
    [/wisdom|scroll/, 'scroll'],
    [/mirror/, 'mirror'],
    [/tablet|waystone|map/, 'tablet'],
    [/whetstone|scrap|etcher/, 'chisel'],
    [/lock/, 'lock'],
    [/gem|prism/, 'gem'],
    [/coin/, 'coin'],
    [/liquid|bauble|oil|infuser/, 'flask'],
  ])
    if (rx.test(s)) return key;
  return 'orb';
}
const rows = [];
for (const [path, [en, id]] of Object.entries(items)) {
  const name = ru.get(en);
  if (!name || !/\p{Script=Cyrillic}/u.test(name)) continue;
  rows.push([
    name,
    short[id] ?? name,
    art(id, path, en),
    en,
    path,
    id,
    ...(alt[id] ?? []),
  ]);
}
for (const [id, en, name, abbr, icon] of [
  ['alt', 'Orb of Alteration', 'Сфера перемен', 'перемен', 'transmute'],
  ['scour', 'Orb of Scouring', 'Сфера очищения', 'очищ.', 'annul'],
  ['fusing', 'Orb of Fusing', 'Сфера соединения', 'соед.', 'jeweller'],
  ['jewellers', 'Jeweller’s Orb', 'Сфера златокузнеца', 'златок.', 'jeweller'],
  ['chrom', 'Chromatic Orb', 'Цветная сфера', 'цветн.', 'essence'],
  ['regret', 'Orb of Regret', 'Сфера раскаяния', 'раск.', 'orb'],
  ['blessed', 'Blessed Orb', 'Благодатная сфера', 'благ.', 'divine'],
  ['chisel', "Cartographer's Chisel", 'Резец картографа', 'резец', 'chisel'],
  ['ancient', 'Ancient Orb', 'Древняя сфера', 'древн.', 'orb'],
  ['horizon', 'Orb of Horizons', 'Сфера горизонтов', 'гориз.', 'orb'],
  ['perandus', 'Perandus Coin', 'Монета Перандуса', 'монета', 'coin'],
  ['gold', 'Gold', 'Золото', 'зол.', 'coin'],
])
  if (!rows.some((row) => row[5] === id)) rows.push([name, abbr, icon, en, '', id]);
for (const [en, name] of ru)
  if (en.startsWith('Uncut ') && !en.includes('(')) rows.push([name, name, 'gem', en]);
await writeFile(
  folder + 'currency-names.json',
  '[\n' + rows.map((row) => JSON.stringify(row)).join(',\n') + '\n]\n',
);
await writeFile(folder + 'currency-png.json', JSON.stringify(png) + '\n');
