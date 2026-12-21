import type { Modifier } from '@vaaluation/shared-types';
import itemRows from './data/ru-items.json';
import statRows from './data/ru-stats.json';

const normalize = (s: string) =>
  s.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

const translated = new Map<string, string>();
const originals = new Map<string, string>();
const bases = new Map<string, string>();
for (const [ru, en, base] of itemRows as [string, string, boolean?][]) {
  if (base) bases.set(normalize(ru), en);
  translated.set(normalize(ru), en);
  originals.set(en, ru);
}

export function russianItemName(name: string): string {
  return originals.get(name) ?? name;
}

/** Never strip words from names of uniques, currencies or tiered league items. */
export function englishItemName(name: string, decorated = false): string {
  const clean = normalize(name).replace(/ высокого качества$/, '');
  const exact = translated.get(clean);
  if (exact) return exact;
  if (decorated) {
    const words = clean.split(' ');
    // Magic items have the affixes and the base on the same line.
    for (let count = Math.min(12, words.length - 1); count > 0; count--) {
      const matches = new Set<string>();
      for (let start = 0; start + count <= words.length; start++) {
        const match = bases.get(words.slice(start, start + count).join(' '));
        if (match && match !== 'Ring') matches.add(match);
      }
      if (matches.size > 1) return name;
      for (const match of matches) return match;
    }
  }
  return name;
}

// Match only complete patterns. Keep literal numbers (e.g. "per 10 Strength")
// separate from rolled values. Trade descriptions omit the leading plus.
const slots = /[+-]?(?:#|\d+(?:\.\d+)?)/g;
const keyOf = (text: string) => normalize(text).replace(slots, '#');
const templates = new Map<string, [string, string][]>();
for (const pair of statRows as [string, string][]) {
  const key = keyOf(pair[0]);
  const bucket = templates.get(key);
  if (bucket) bucket.push(pair);
  else templates.set(key, [pair]);
}

function translateStat(text: string): string {
  const options = templates.get(keyOf(text));
  if (!options) return text;
  const values = text.match(slots) ?? [];
  for (const [ru, en] of options) {
    const tokens = ru.match(slots) ?? [];
    if (
      tokens.length !== values.length ||
      tokens.some((slot, i) => !slot.endsWith('#') && Number(slot) !== Number(values[i]))
    )
      continue;
    const rolls = values.filter((_, i) => tokens[i]!.endsWith('#'));
    let index = 0;
    return en.replace(/[+-]?#/g, (slot) => {
      const value = rolls[index++]!;
      return /^[+-]/.test(value) ? value : slot.slice(0, -1) + value;
    });
  }
  return text;
}

export function russianModifier(modifier: Modifier): Modifier {
  const original = modifier.text;
  const text = translateStat(original);
  return { ...modifier, displayText: original.replace(/(\d)\.(?=\d)/g, '$1,'), text };
}
