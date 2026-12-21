// node scripts/collect-builds.mjs OUTPUT.json [PUBLIC_SUMMARY.html]
// One public aggregate page. Do not query profile endpoints or run scripts from the page.
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { argv, pid } from 'node:process';
import { URL, pathToFileURL } from 'node:url';
import { log } from 'node:console';

const source = 'https://ninthskygames.com/en/poe2/guides/poe2-build-tier-list';
const limit = 4 * 1024 * 1024;
const bundled = JSON.parse(
  await readFile(
    new URL('../apps/windows/src/poe2-build-meta.json', import.meta.url),
    'utf8',
  ),
);
const profiles = new Map(bundled.builds.map((b) => [b.class, b.skill]));
const minimum = Math.ceil(0.8 * profiles.size);

async function download() {
  const response = await globalThis.fetch(source, {
    headers: {
      'User-Agent': 'CHApoe-Overlay (https://github.com/RacerCHA/ExileWorth-RU)',
    },
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(20000),
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html'))
    throw Error('9SKY unexpected response: HTTP ' + response.status);
  const bytes = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) throw Error('Summary exceeds size limit');
    bytes.push(part);
  }
  return globalThis.Buffer.concat(bytes).toString('utf8');
}

function text(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, n) =>
      String.fromCodePoint(Number(n[0].toLowerCase() === 'x' ? '0' + n : n)),
    )
    .replace(/&nbsp;/g, ' ')
    .replace(/&middot;/g, '·')
    .replace(/&times;/g, '×')
    .replace(/&asymp;/g, '≈')
    .replace(/\s+/g, ' ')
    .trim();
}

function valid(condition, message) {
  if (!condition) throw Error('9SKY: ' + message);
}

// Use the date attached to the ladder counts, never the publication or fetch date.
function header(preamble, today) {
  const matches = [
    ...text(preamble).matchAll(
      /Source: poe\.ninja \(([^()]{1,70})\).{0,80}?Ladder data from (\d{1,2}) ([A-Za-z]+) (\d{4})(?: \(league day \d+\))?, (\d{1,3}(?:,\d{3})+|\d+) characters\b/g,
    ),
  ];
  valid(matches.length === 1, 'missing or ambiguous ladder attribution');
  const [, league, day, month, year, count] = matches[0];
  valid(league === bundled.league, 'league changed, review skill mappings');
  const months =
    'January February March April May June July August September October November December'.split(
      ' ',
    );
  const capturedAt = [
    year,
    String(months.indexOf(month) + 1).padStart(2, '0'),
    day.padStart(2, '0'),
  ].join('-');
  valid(
    Number.isFinite(Date.parse(capturedAt)) &&
      Date.parse(capturedAt) <= today &&
      new Date(capturedAt).toISOString().slice(0, 10) === capturedAt,
    'invalid ladder date',
  );
  const characters = Number(count.replaceAll(',', ''));
  valid(Number.isSafeInteger(characters) && characters >= 1000, 'invalid sample size');
  return { source, capturedAt, league, characters };
}

function pct(value) {
  const n = Number(value);
  valid(n > 0 && n <= 100, 'invalid percentage');
  return n;
}

// The headline skill may differ from the skill used by our rule (e.g. Infiltrator).
function readCards(article, characters) {
  const cards = new Map();
  for (const match of article.matchAll(
    /<span\b[^>]*>([^<>]+)<\/span>\s*<span\b[^>]*>([^<>]+)<\/span>/gi,
  )) {
    const name = text(match[1]).split(' · ')[0];
    if (!profiles.has(name)) continue;
    const values = text(match[2]).match(
      /^≈\s*(\d{1,3}(?:,\d{3})+|\d+) characters · (\d+(?:\.\d+)?)% × (.{1,80}) (\d+(?:\.\d+)?)%$/,
    );
    valid(values && !cards.has(name), 'invalid or duplicate card for ' + name);
    const [, count, ratio, skill, share] = values;
    const classPct = pct(ratio);
    const skillPct = pct(share);
    const estimate = (characters * classPct * skillPct) / 10000;
    // Counts are rounded to hundreds, class shares to tenths and skills to units.
    const tolerance =
      100 + (characters * (0.05 * skillPct + classPct * 0.5 + 0.025)) / 10000;
    valid(
      Math.abs(Number(count.replaceAll(',', '')) - estimate) <= tolerance,
      'inconsistent sample for ' + name,
    );
    cards.set(name, { classPct, skill, skillPct });
  }
  return cards;
}

function readSkills(cell) {
  const skills = new Map();
  // Split after the percentage. Some companion names contain commas.
  for (const part of cell.split(/(?<=%),\s*/)) {
    const match = part.match(/^(.{1,100}) (\d+(?:\.\d+)?)%$/);
    valid(match && !skills.has(match[1]), 'malformed skill column');
    skills.set(match[1], pct(match[2]));
  }
  return skills;
}

function readTables(article) {
  const tables = new Map();
  for (const [, table] of article.matchAll(/<table\b[^>]*>(.*?)<\/table>/gis)) {
    const [heads, ...rows] = [...table.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/gis)].map(
      ([, row]) =>
        [...row.matchAll(/<t[hd]\b[^>]*>(.*?)<\/t[hd]>/gis)].map(([, html]) =>
          text(html),
        ),
    );
    if (!heads?.includes('Build')) continue;
    const cols = ['Build', 'Top skills', 'Spirit'].map((h) => heads.indexOf(h));
    valid(
      cols.every((c) => c >= 0),
      'skill table headers changed',
    );
    for (const row of rows) {
      const [name, top, spirit] = cols.map((i) => row[i]);
      if (!profiles.has(name)) continue;
      valid(!tables.has(name) && top && spirit, 'invalid or duplicate row for ' + name);
      const primary = readSkills(top);
      const buffs = readSkills(spirit);
      tables.set(name, (key) => primary.get(key) ?? buffs.get(key));
    }
  }
  return tables;
}

export function parseSummary(html, today = Date.now()) {
  valid(html.length <= limit, 'summary too large');
  const visible = html.replace(/<script\b[^>]*>.*?<\/script>|<!--.*?-->/gis, '');
  const article = /<article\b[^>]*>(.*?)<\/article>/is.exec(visible);
  valid(article, 'missing article');
  const info = header(visible.slice(0, article.index), today);
  const cards = readCards(article[1], info.characters);
  const tables = readTables(article[1]);
  const builds = [];
  for (const [name, skill] of profiles) {
    const card = cards.get(name);
    const lookup = tables.get(name);
    if (!card && !lookup) continue;
    valid(
      card && lookup && lookup(card.skill) === card.skillPct,
      'card and table disagree for ' + name,
    );
    const skillPct = lookup(skill);
    // Drop a displaced skill rather than carrying an older share into a new date.
    if (skillPct) builds.push({ class: name, skill, classPct: card.classPct, skillPct });
  }
  valid(builds.length >= minimum, 'insufficient reviewed class/skill pairs');
  valid(
    [...cards.values()].reduce((s, b) => s + b.classPct, 0) <= 101,
    'class shares exceed 100%',
  );
  return { ...info, builds };
}

export async function collect(output, fixture) {
  valid(output, 'provide a destination JSON path');
  const next = parseSummary(fixture ? await readFile(fixture, 'utf8') : await download());
  const previous = await readFile(output, 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e;
  });
  for (const reference of [bundled, previous].filter(Boolean)) {
    valid(
      reference.league === next.league && next.capturedAt >= reference.capturedAt,
      'older or unrelated snapshot',
    );
    if (next.capturedAt !== reference.capturedAt) continue;
    // Allow additional reviewed profiles, but do not silently revise old measurements.
    valid(
      next.characters === reference.characters &&
        reference.builds.every((b) =>
          next.builds.some(
            (r) =>
              r.class === b.class &&
              r.skill === b.skill &&
              r.classPct === b.classPct &&
              r.skillPct === b.skillPct,
          ),
        ),
      'conflicting data for the same ladder date',
    );
  }
  if (
    previous?.capturedAt !== next.capturedAt ||
    previous.builds.length !== next.builds.length
  ) {
    const temporary = output + '.' + pid + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
      await rename(temporary, output);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  return next;
}

if (argv[1] && pathToFileURL(argv[1]).href === import.meta.url) {
  const data = await collect(argv[2], argv[3]);
  log(
    '9SKY',
    data.capturedAt,
    data.league,
    data.characters,
    'characters',
    data.builds.length,
    'profiles',
  );
}
