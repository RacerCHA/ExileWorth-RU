import type { EquipmentItem, Modifier } from '@vaaluation/shared-types';
import data from './craft-data.json';

type Side = 'prefix' | 'suffix' | 'unknown';
export interface AffixTier {
  side: Side;
  tier: number | undefined;
  inferred: boolean;
}

interface Rule {
  level: number;
  side: Side;
  tier: number;
  lines: Pattern[];
}
interface Pattern {
  signature: string;
  bounds: { min: number; max: number }[];
}

const bases: Record<string, string[] | null> = data.bases;
const mods: {
  groups: string[];
  prefix: boolean;
  level: number;
  weights: Record<string, number>;
  text: string;
}[] = data.mods;
const pools = new Map<string, Map<string, Rule[]>>();

function baseTags(item: EquipmentItem) {
  if (Object.hasOwn(bases, item.baseType)) return bases[item.baseType];
  if (item.rarity !== 'magic') return null;
  // English magic names include their affixes. A tie between two possible
  // bases is not enough evidence to choose either modifier ladder.
  const words = item.baseType.split(' ');
  for (let n = words.length - 1; n > 0; n--) {
    const matches = new Set<string>();
    for (let i = 0; i + n <= words.length; i++) {
      const base = words.slice(i, i + n).join(' ');
      if (Object.hasOwn(bases, base)) matches.add(base);
    }
    if (matches.size > 1) return null;
    for (const match of matches) return bases[match];
  }
  return null;
}

function pattern(text: string): Pattern {
  const bounds: Pattern['bounds'] = [];
  const signature = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /\+?(?:\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?))/g,
      (_, low, high, fixed) => {
        bounds.push({ min: Number(low ?? fixed), max: Number(high ?? fixed) });
        return '#';
      },
    );
  return { signature, bounds };
}

function pool(tags: string[]) {
  const key = tags.join('|');
  const existing = pools.get(key);
  if (existing) return existing;
  const families = new Map<string, Rule[]>();
  for (const mod of mods) {
    // RePoE weights use the first matching tag, including zero exclusions.
    const tag = Object.keys(mod.weights).find((candidate) => tags.includes(candidate));
    if (!tag || !mod.weights[tag]) continue;
    const side = mod.prefix ? 'prefix' : 'suffix';
    const lines = mod.text.split('\n').map(pattern);
    const family = [side, ...mod.groups, ...lines.map((line) => line.signature)].join(
      '|',
    );
    const rules = families.get(family) ?? [];
    rules.push({ side, level: mod.level, lines, tier: 0 });
    families.set(family, rules);
  }
  const index = new Map<string, Rule[]>();
  for (const rules of families.values()) {
    // T1 is the strongest tier for the base, even on a low-ilvl item which
    // can't roll it. Filtering by item level before ranking would renumber it.
    rules.sort((a, b) => b.level - a.level);
    if (new Set(rules.map((rule) => rule.level)).size !== rules.length) continue;
    for (const [i, rule] of rules.entries()) {
      rule.tier = i + 1;
      for (const line of rule.lines) {
        const entries = index.get(line.signature) ?? [];
        entries.push(rule);
        index.set(line.signature, entries);
      }
    }
  }
  pools.set(key, index);
  return index;
}

function matches(rule: Pattern, line: Pattern, range: Modifier['range']) {
  if (rule.signature !== line.signature || !line.bounds.length) return false;
  if (range) {
    const variable = rule.bounds.find((b) => b.min !== b.max);
    if (!variable || range.min !== variable.min || range.max !== variable.max)
      return false;
  }
  return rule.bounds.every(({ min, max }, i) => {
    const value = line.bounds[i]?.min;
    return value !== undefined && value >= min && value <= max;
  });
}

function eligible(mod: Modifier) {
  return mod.type === 'explicit' || mod.type === 'fractured';
}

/** The copied tier wins. Infer a missing tier only from one compatible
 * standard prefix/suffix on a recognised base, never a unique or implicit. */
export function affixTiers(item: EquipmentItem): (AffixTier | undefined)[] {
  const mods = item.modifiers;
  const result = mods.map((mod): AffixTier | undefined => {
    if (!eligible(mod)) return undefined;
    const tier = mod.annotation?.tier;
    return {
      side: mod.annotation?.affix ?? 'unknown',
      tier: tier && tier > 0 ? tier : undefined,
      inferred: false,
    };
  });
  if (
    !item.identified ||
    !['rare', 'magic'].includes(item.rarity) ||
    item.sanctified ||
    item.influences.length ||
    /^(?:Quality|Качество)\s*\(/im.test(item.rawText) ||
    !result.some((r) => r && (!r.tier || r.side === 'unknown'))
  )
    return result;
  const tags = baseTags(item);
  if (!tags?.length) return result;
  const index = pool(tags);
  const lines = mods.map((m) => pattern(m.text));
  for (const [i, info] of result.entries()) {
    if (!info || (info.tier && info.side !== 'unknown')) continue;
    const mod = mods[i]!;
    const heading = mod.annotation?.affix !== 'unknown' ? mod.annotation : undefined;
    if (heading && heading === mods[i - 1]?.annotation) continue;
    let count = 1;
    if (heading) while (mods[i + count]?.annotation === heading) count++;
    const candidates = index.get(lines[i]!.signature) ?? [];
    const matching = candidates.filter((rule) => {
      if (heading && rule.lines.length !== count) return false;
      if (info.side !== 'unknown' && info.side !== rule.side) return false;
      if (info.tier && info.tier !== rule.tier) return false;
      if (item.itemLevel !== undefined && rule.level > item.itemLevel) return false;
      // Do not match one line of a hybrid in isolation. An advanced heading
      // on a following line starts a different modifier.
      return rule.lines.every((part, offset) => {
        const next = mods[i + offset];
        return (
          next &&
          eligible(next) &&
          !(offset && next.annotation !== heading) &&
          matches(part, lines[i + offset]!, next.range)
        );
      });
    });
    if (matching.length !== 1) continue;
    const match = matching[0]!;
    if (!heading && !mod.range) {
      // A plain copy can merge two rolls into one number. Do not assign
      // e.g. item rarity when it may be both a prefix and a suffix.
      if (candidates.some((r) => r.side !== match.side || r.lines.length > 1)) continue;
    }
    for (let j = 0; j < count; j++)
      result[i + j] = { side: match.side, tier: info.tier ?? match.tier, inferred: true };
  }
  return result;
}
