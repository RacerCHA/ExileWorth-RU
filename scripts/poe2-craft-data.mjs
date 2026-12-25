// Inputs: https://repoe-fork.github.io/poe2/ (see apps/windows/REPOE-LICENSE.txt).
import { readFile, writeFile } from 'node:fs/promises';
import { argv } from 'node:process';
import { URL } from 'node:url';
import { log } from 'node:console';
import { join } from 'node:path';

async function source(file) {
  if (argv[2]) return JSON.parse(await readFile(join(argv[2], file), 'utf8'));
  const r = await globalThis.fetch('https://repoe-fork.github.io/poe2/' + file);
  if (!r.ok) throw new Error(file + ' ' + r.status);
  return r.json();
}
const allBases = Object.values(await source('base_items.min.json'));
const footprints = new Map();
for (const b of allBases) {
  const size = [b.inventory_width, b.inventory_height];
  if (
    !b.name ||
    b.release_state !== 'released' ||
    !size.every((n) => Number.isInteger(n) && n > 0 && n <= 5)
  )
    continue;
  const previous = footprints.get(b.name);
  footprints.set(
    b.name,
    previous === undefined || String(previous) === String(size) ? size : null,
  );
}
if (String(footprints.get('Iron Ring')) !== '1,1')
  throw new Error('Missing inventory sizes');
await writeFile(
  new URL('../apps/windows/src/inventory-sizes.json', import.meta.url),
  JSON.stringify(
    Object.fromEntries([...footprints].filter(([, size]) => size !== null)),
  ) + '\n',
);
const raw = allBases.filter(
  (b) =>
    b.domain === 'item' &&
    b.release_state === 'released' &&
    b.name &&
    b.item_class !== 'HiddenItem',
);
const relevant = new Set(raw.flatMap((b) => b.tags));
const candidates = Object.values(await source('mods.min.json')).filter(
  (m) => m.domain === 'item' && ['prefix', 'suffix'].includes(m.generation_type),
);
for (const m of candidates) for (const tag of m.adds_tags) relevant.add(tag);
const mods = candidates
  .filter((m) => m.spawn_weights.some((w) => w.weight > 0 && relevant.has(w.tag)))
  .map((m) => {
    if (m.generation_weights.length || !m.groups.length || !m.text)
      throw new Error('Review ' + m.name);
    return {
      groups: m.groups,
      prefix: m.generation_type === 'prefix',
      level: m.required_level,
      weights: Object.fromEntries(
        m.spawn_weights.filter((w) => relevant.has(w.tag)).map((w) => [w.tag, w.weight]),
      ),
      tags: m.adds_tags,
      text: m.text.replace(/\[(?:[^\]|]+\|)?([^\]]+)\]/g, '$1').trim(),
    };
  });
const weightTags = new Set(mods.flatMap((m) => Object.keys(m.weights)));
const bases = {};
for (const b of raw) {
  const tags = b.tags.filter((t) => weightTags.has(t));
  if (b.name in bases && JSON.stringify(bases[b.name]) !== JSON.stringify(tags))
    bases[b.name] = null;
  else bases[b.name] = tags;
}
if (mods.length < 500 || !bases['Iron Ring']) throw new Error('Incomplete RePoE data');
await writeFile(
  new URL('../apps/windows/src/craft-data.json', import.meta.url),
  JSON.stringify({ bases, mods }) + '\n',
);
log(Object.keys(bases).length, 'bases,', mods.length, 'modifiers');

// A shared heading covers every line of a hybrid affix. Keep only the
// supported combinations in the parser, not the Windows crafting catalogue.
const hybrids = new Set(
  mods
    .filter((m) => m.text.includes('\n'))
    .map(
      (m) =>
        (m.prefix ? 'prefix' : 'suffix') +
        '\n' +
        m.text
          .toLowerCase()
          .replace(/\+?(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?)/g, '#'),
    ),
);
await writeFile(
  new URL('../packages/item-parser/src/data/poe2-hybrids.json', import.meta.url),
  JSON.stringify([...hybrids].sort(), null, 2) + '\n',
);
