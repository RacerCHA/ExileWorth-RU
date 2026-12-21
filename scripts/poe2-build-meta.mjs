// Offline validator/import for manually reviewed public aggregates.
// No scraping or calls to profile, character or build APIs.
import { readFile, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { log } from 'node:console';
import { format } from 'prettier';

const target = new URL('../apps/windows/src/poe2-build-meta.json', import.meta.url);
const { source, capturedAt, characters, league, builds } = JSON.parse(
  await readFile(argv[2] ?? target, 'utf8'),
);
const valid = (value) =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z '’-]{0,60}$/.test(value);
const percent = (p) => Number.isFinite(p) && p > 0 && p <= 100;
if (
  !valid(league) ||
  !Number.isSafeInteger(characters) ||
  characters < 1000 ||
  !/^\d{4}-\d{2}-\d{2}$/.test(capturedAt) ||
  new Date(capturedAt).toISOString().slice(0, 10) !== capturedAt ||
  Date.parse(capturedAt) > Date.now() ||
  !/^https:\/\/ninthskygames\.com\/en\/poe2\/guides\/[a-z0-9-]+$/.test(source) ||
  !Array.isArray(builds) ||
  builds.length < 5
)
  throw new Error('Review league, publication, date and sample size.');
const classes = new Set();
const rows = builds.map(({ class: name, skill, classPct, skillPct }) => {
  if (
    !valid(name) ||
    !valid(skill) ||
    classes.has(name) ||
    !percent(classPct) ||
    !percent(skillPct)
  )
    throw new Error('Review build ' + name);
  classes.add(name);
  return { class: name, skill, classPct, skillPct };
});
const coverage = rows.reduce((a, b) => a + (b.classPct * b.skillPct) / 100, 0);
if (rows.reduce((a, b) => a + b.classPct, 0) > 101)
  throw new Error('Invalid class shares');
if (argv[2])
  await writeFile(
    target,
    await format(
      JSON.stringify({ source, capturedAt, league, characters, builds: rows }),
      { parser: 'json', printWidth: 88 },
    ),
  );
log(
  capturedAt,
  league,
  characters,
  rows.length + ' archetypes',
  coverage.toFixed(1) + '% ladder coverage (approx.)',
);
