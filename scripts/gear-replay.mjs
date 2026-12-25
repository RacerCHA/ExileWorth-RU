import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
// Read the pinned sources from Git without changing the worktree or using a
// new parser on the old algorithm. Only fixed workspace paths are resolved.
export async function bundle(dir, name, revision, extra = '') {
  const outfile = join(dir, name + '.cjs');
  await build({
    stdin: {
      contents:
        `
      export {parseItemText} from '@vaaluation/item-parser';
      export {gearValue} from './apps/windows/src/gearValue';
      export {default as builds} from './apps/windows/src/poe2-build-meta.json';` + extra,
      resolveDir: root,
    },
    platform: 'node',
    bundle: true,
    outfile,
    plugins: revision
      ? [
          {
            name: 'archived-source',
            setup(b) {
              b.onLoad({ filter: /\.(ts|json)$/ }, ({ path }) => {
                const file = relative(root, path).replaceAll('\\', '/');
                if (!/^(apps|packages)\//.test(file)) return;
                const contents = execFileSync('git', ['show', revision + ':' + file], {
                  cwd: root,
                  maxBuffer: 16 * 1024 * 1024,
                });
                return { contents, loader: file.endsWith('.ts') ? 'ts' : 'json' };
              });
            },
          },
        ]
      : [],
  });
  return createRequire(import.meta.url)(outfile);
}

export function parseOffer(engine, item) {
  const {
    slot,
    base,
    level,
    props = [],
    mods,
    rarity = 'rare',
    corrupted,
    sockets,
  } = item;
  assert.ok(['rare', 'magic'].includes(rarity));
  // The game gives runes their own section. Bonded lines would otherwise
  // cause the parser to discard the whole explicit-mod section.
  const runes = mods.filter((line) => line.endsWith(' (rune)'));
  const implicit = mods.filter((line) => line.endsWith(' (implicit)'));
  const other = mods.filter((line) => !runes.includes(line) && !implicit.includes(line));
  const copy = [
    'Item Class: ' + slot,
    'Rarity: ' + (rarity === 'rare' ? 'Rare' : 'Magic'),
    ...(rarity === 'rare' ? ['Observed Item'] : []),
    base,
    '--------',
    ...(props.length ? [...props, '--------'] : []),
    'Item Level: ' + level,
    '--------',
    ...(runes.length ? [...runes, '--------'] : []),
    ...(implicit.length ? [...implicit, '--------'] : []),
    ...other,
    ...(corrupted ? ['--------', 'Corrupted'] : []),
  ].join('\n');
  const parsed = engine.parseItemText(copy);
  assert.ok(parsed.ok && parsed.item.kind === 'equipment', 'Invalid input for ' + base);
  assert.ok(parsed.item.modifiers.length > 0, 'No modifiers parsed for ' + base);
  if (sockets) parsed.item.sockets = { total: sockets, groups: [], maxLinks: 0 };
  return parsed.item;
}
export function estimate(engine, item, context, league) {
  const result = engine.gearValue(parseOffer(engine, item), league, context);
  if (result.basis !== 'model' || !(result.low > 0 && result.high >= result.low))
    return null;
  const center = result.suggested ?? Math.sqrt(result.low * result.high);
  assert.ok(center > 0 && Number.isFinite(center));
  return center;
}

// Log-symmetric errors treat a factor of three equally on either side.
export function median(values) {
  const a = [...values].sort((a, b) => a - b);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
}
export const round = (value) => Number(value.toPrecision(4));
export function metrics(rows, column) {
  const errors = rows
    .filter((r) => r[column] != null)
    .map((r) => Math.log(r[column] / r.ask));
  const counts = { quoted: errors.length, total: rows.length };
  if (!errors.length) return counts;
  const absolute = errors.map(Math.abs);
  return {
    ...counts,
    medianFactor: round(Math.exp(median(absolute))),
    medianRatio: round(Math.exp(median(errors))),
    meanFactor: round(Math.exp(absolute.reduce((a, b) => a + b, 0) / absolute.length)),
    within2x: absolute.filter((x) => x <= Math.log(2)).length,
  };
}

export function signature(item) {
  return JSON.stringify([
    item.slot,
    item.base,
    item.rarity ?? 'rare',
    item.level,
    item.sockets ?? 0,
    !!item.corrupted,
    [...(item.props ?? [])].sort(),
    [...item.mods].sort(),
  ]);
}
