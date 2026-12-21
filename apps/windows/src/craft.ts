import type { EquipmentItem, ParsedItem } from '@vaaluation/shared-types';
import data from './craft-data.json';
import type { PriceOptions } from './preferences';

interface Mod {
  groups: string[];
  prefix: boolean;
  level: number;
  weights: Record<string, number>;
  tags: string[];
  text: string;
}

const catalogue: { bases: Record<string, string[] | null>; mods: Mod[] } = data;
export const orbs = {
  transmute: 'Сфера превращения',
  aug: 'Сфера усиления',
  regal: 'Сфера царей',
  exalted: 'Сфера возвышения',
};
export type Orb = keyof typeof orbs;
const goals = [
  ['speed', 'MovementVelocity', 'Скорость передвижения', /increased Movement Speed$/i],
  [
    'damage',
    'LocalPhysicalDamagePercent',
    'Физический урон',
    /increased Physical Damage$/i,
  ],
  [
    'damage',
    'WeaponCasterDamagePrefix',
    'Урон чарами',
    /(?:more|increased) Spell Damage$/i,
  ],
  ['attack', 'IncreasedAttackSpeed', 'Скорость атаки', /increased Attack Speed$/i],
  ['life', 'IncreasedLife', 'Максимум здоровья', /to maximum Life$/i],
  ['shield', 'DefencesPercent', 'Энергетический щит', /increased Energy Shield$/i],
  [
    'shield',
    'BaseLocalDefences',
    'Максимум энергетического щита',
    /to maximum Energy Shield$/i,
  ],
  [
    'shield',
    'EnergyShieldPercent',
    'Энергетический щит',
    /increased maximum Energy Shield$/i,
  ],
  ['resist', 'ChaosResistance', 'Сопротивление хаосу', /to Chaos Resistance$/i],
  ['resist', 'AllResistances', 'Сопротивление стихиям', /to all Elemental Resistances$/i],
  ['resist', 'FireResistance', 'Сопротивление огню', /to Fire Resistance$/i],
  ['resist', 'ColdResistance', 'Сопротивление холоду', /to Cold Resistance$/i],
  ['resist', 'LightningResistance', 'Сопротивление молнии', /to Lightning Resistance$/i],
  [
    'rarity',
    'ItemFoundRarityIncrease',
    'Редкость предметов',
    /increased Rarity of Items found$/i,
  ],
  [
    'rarity',
    'ItemFoundRarityIncreasePrefix',
    'Редкость предметов',
    /increased Rarity of Items found$/i,
  ],
  ['mana', 'IncreasedMana', 'Максимум маны', /to maximum Mana$/i],
  ['damage', 'FireDamagePercentage', 'Урон огнём', /increased Fire Damage$/i],
  ['damage', 'ColdDamagePercentage', 'Урон холодом', /increased Cold Damage$/i],
  ['damage', 'LightningDamagePercentage', 'Урон молнией', /increased Lightning Damage$/i],
] as const;

const range = /\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g;
const signature = (s: string) =>
  s
    .replace(range, '#')
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .replace(/\+#/g, '#')
    .toLowerCase()
    .trim();
const minimum = (m: Mod) => m.text.replace(range, '$1');
const lower = (m: Mod) => Number(minimum(m).match(/\d+(?:\.\d+)?/)?.[0] ?? 0);

function weight(m: Mod, tags: Set<string>): number {
  for (const key in m.weights) if (tags.has(key)) return m.weights[key]!;
  return 0;
}
function conflict(m: Mod, blocked: Set<string>) {
  return m.groups.some((g) => blocked.has(g));
}

function baseName(item: EquipmentItem) {
  const name = item.baseType;
  if (Object.hasOwn(catalogue.bases, name)) return name;
  if (item.rarity !== 'magic') return null;
  const padded = ' ' + name + ' ';
  const base = Object.keys(catalogue.bases)
    .filter((b) => padded.includes(' ' + b + ' '))
    .sort((a, b) => b.length - a.length)[0];
  return base ?? null;
}

export interface CraftBase {
  item: EquipmentItem;
  tags: Set<string>;
  pool: Mod[];
  blocked: Set<string>;
  prefixes: number;
  suffixes: number;
  affixes: {
    groups: string[];
    lines: EquipmentItem['modifiers'];
  }[];
}
export interface CraftPlan extends CraftBase {
  steps: Orb[];
  target: Set<Mod>;
  text: string;
  label: string;
  group: string;
}

// Keep the full set of affixes even on an already completed item. The last
// successful orb often fills the sixth slot and must still count in history.
export function inspectCraft(item: ParsedItem): CraftBase | string {
  if (item.kind !== 'equipment' || item.rarity === 'unique')
    return 'Обычные сферы подходят для обычной, волшебной и редкой экипировки. Для этого предмета маршрут не предусмотрен.';
  if (
    !item.identified ||
    item.corrupted ||
    item.mirrored ||
    item.sanctified ||
    item.veiled ||
    item.desecrated ||
    item.influences.length
  )
    return 'Стоп. Для этого состояния предмета безопасного расчёта нет. Проверьте опознание, осквернение и особые свойства.';
  const base = baseName(item);
  const tags = new Set(base ? catalogue.bases[base] : null);
  if (!base || !tags.size || !item.itemLevel)
    return 'Не удалось определить базу или уровень предмета. Скопируйте полное описание экипировки.';
  let prefixes = 0,
    suffixes = 0;
  const blocked = new Set<string>();
  const affixes: CraftBase['affixes'] = [];
  const possible = catalogue.mods.filter(
    (m) =>
      m.level <= item.itemLevel! &&
      Object.keys(m.weights).some((key) => tags.has(key) && m.weights[key]! > 0),
  );
  const explicit = item.modifiers.filter(
    (m) => !['implicit', 'rune', 'enchant'].includes(m.type),
  );
  // An advanced affix may span several lines. Refuse ambiguous normal copies
  // (notably rarity that can be a prefix or suffix) instead of guessing slots.
  for (let i = 0; i < explicit.length;) {
    const row = explicit[i]!;
    if (!['explicit', 'fractured'].includes(row.type))
      return 'Особая категория свойства. Для неё расчёт временно недоступен.';
    const matches = possible.filter((m) => {
      if (!weight(m, tags) || conflict(m, blocked)) return false;
      const side = row.annotation?.affix;
      if (side && side !== 'unknown' && m.prefix !== (side === 'prefix')) return false;
      const lines = m.text.split('\n');
      return lines.every((line, j) => {
        const mod = explicit[i + j];
        if (!mod || (j > 0 && mod.annotation && mod.annotation !== row.annotation))
          return false;
        return signature(line) === signature(mod.text);
      });
    });
    // A single advanced heading can span multiple stats. Prefer its exact
    // length over a standalone mod whose text equals the first line.
    if (row.annotation && row.annotation.affix !== 'unknown') {
      let count = 1;
      while (explicit[i + count]?.annotation === row.annotation) count++;
      for (let index = matches.length - 1; index >= 0; index--)
        if (matches[index]!.text.split('\n').length !== count) matches.splice(index, 1);
    }
    const first = matches[0];
    if (
      !first ||
      matches.some(
        (m) =>
          m.prefix !== first.prefix ||
          m.groups.join() !== first.groups.join() ||
          m.tags.join() !== first.tags.join() ||
          m.text.split('\n').length !== first.text.split('\n').length,
      )
    )
      return (
        'Не удалось однозначно определить группу «' +
        (row.displayText ?? row.text) +
        '». Скопируйте вещь из инвентаря. Без точного числа занятых мест шанс не рассчитывается.'
      );
    first.groups.forEach((g) => blocked.add(g));
    first.tags.forEach((t) => tags.add(t));
    if (first.prefix) prefixes++;
    else suffixes++;
    const end = i + first.text.split('\n').length;
    affixes.push({ groups: first.groups, lines: explicit.slice(i, end) });
    i = end;
  }
  const used = prefixes + suffixes;
  if (
    prefixes > 3 ||
    suffixes > 3 ||
    (item.rarity === 'rare' && used < 1) ||
    (item.rarity === 'normal' && used) ||
    (item.rarity === 'magic' && (prefixes > 1 || suffixes > 1 || !used))
  )
    return 'Число свойств не соответствует редкости. Проверьте подробное описание предмета.';
  const pool = possible.filter(
    (m) =>
      !conflict(m, blocked) &&
      weight(m, tags) > 0 &&
      (m.prefix ? prefixes : suffixes) < 3,
  );
  return {
    item: { ...item, baseType: base },
    tags,
    pool,
    blocked,
    prefixes,
    suffixes,
    affixes,
  };
}

export function prepareCraft(
  item: ParsedItem,
  options: PriceOptions = {},
): CraftPlan | string {
  const base = inspectCraft(item);
  return typeof base === 'string' ? base : planCraft(base, options);
}

export function projectedItem(plan: CraftPlan, rarity: 'magic' | 'rare'): EquipmentItem {
  const item = plan.item;
  const target = [...plan.target].at(-1)!;
  return {
    ...item,
    rarity,
    modifiers: [
      ...item.modifiers,
      {
        type: 'explicit',
        text: plan.text,
        annotation: { affix: target.prefix ? 'prefix' : 'suffix', name: '', tags: [] },
      },
    ],
  };
}

/** Once a route starts, keep aiming for its original group. Never turn a
 * miss into a success by silently selecting a new target after each orb. */
export function planCraft(
  base: CraftBase,
  options: PriceOptions = {},
  groupLock?: string,
  score?: (item: EquipmentItem) => number,
): CraftPlan | string {
  const { item, pool, prefixes, suffixes } = base;
  const used = prefixes + suffixes;
  if (used === 6)
    return 'Стоп. Уже заняты три префикса и три суффикса. Новое свойство добавить нельзя.';
  const steps: Orb[] = [];
  if (item.rarity === 'normal') steps.push('transmute');
  if (item.rarity !== 'rare') {
    if (used < 2) steps.push('aug');
    steps.push('regal');
  }
  while (used + steps.length < 6) steps.push('exalted');
  steps.length = Math.min(steps.length, Math.max(1, options.maxSteps ?? 3));
  let best: CraftPlan | undefined;
  let bestScore = -Infinity;
  for (const [goal, group, name, pattern] of goals) {
    if (groupLock && group !== groupLock) continue;
    if (options.goal && options.goal !== 'auto' && options.goal !== goal) continue;
    const available = pool
      .filter(
        (m) =>
          m.groups.includes(group) &&
          !m.text.includes('\n') &&
          !/Allies|Minions|Companions|in your Presence/i.test(m.text) &&
          pattern.test(m.text) &&
          (steps.includes('regal') ||
            steps.includes('exalted') ||
            (m.prefix ? prefixes : suffixes) < 1),
      )
      .sort((a, b) => lower(b) - lower(a));
    const top = available.slice(0, Math.max(1, options.topTiers ?? 2));
    const weakest = top.at(-1);
    if (!weakest) continue;
    const candidate: CraftPlan = {
      ...base,
      group,
      steps,
      target: new Set(top),
      text: minimum(weakest),
      label:
        name +
        ' ≥ ' +
        lower(weakest) +
        (weakest.text.includes('%') ? '%' : '') +
        ' · ' +
        (weakest.prefix ? 'префикс' : 'суффикс'),
    };
    if (!score || groupLock) return candidate;
    const rank = score(
      projectedItem(
        candidate,
        steps.includes('regal') || steps.includes('exalted') ? 'rare' : 'magic',
      ),
    );
    if (!best || rank > bestScore) {
      best = candidate;
      bestScore = rank;
    }
  }
  if (best) return best;
  return 'Стоп. Подходящая группа уже занята или недоступна на этой базе при заданных ограничениях. Смените цель в настройках.';
}

/** Weighted draws without replacement by mod group. A low roll of the
 * requested group closes that route too. Use the same seed on re-check. */
export function simulateCraft(plan: CraftPlan, count = 12000) {
  const hits = plan.steps.map(() => 0),
    attempts = plan.steps.map(() => 0);
  let seed = 547813;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const targets = [...plan.target];
  const pool = plan.pool;
  const initialWeights = pool.map((m) => weight(m, plan.tags));
  // Tiers of the same affix leave exactly the same choices for the next
  // roll. Reuse cumulative weights for the first three draws, where a few
  // hundred distinct states cover almost every run. Bound memory per plan.
  const transitions = new Map<string, number>();
  const stateIds = pool.map((mod) => {
    const key = JSON.stringify([mod.prefix, mod.groups, mod.tags]);
    if (!transitions.has(key)) transitions.set(key, transitions.size + 1);
    return transitions.get(key)!;
  });
  const radix = transitions.size + 1;
  const tables = new Map<number, Float64Array>();
  const scratch = new Float64Array(pool.length);
  for (let run = 0; run < count; run++) {
    const blocked = new Set<string>();
    let state = 0;
    let p = plan.prefixes,
      s = plan.suffixes,
      tags: Set<string> | undefined;
    for (const [step, orb] of plan.steps.entries()) {
      const cap = orb === 'transmute' || orb === 'aug' ? 1 : 3;
      let accumulated = tables.get(state);
      if (!accumulated) {
        accumulated = scratch;
        if (step < 3 && tables.size < 512) {
          accumulated = new Float64Array(pool.length);
          tables.set(state, accumulated);
        }
        let sum = 0;
        for (let j = 0; j < pool.length; j++) {
          const m = pool[j]!;
          if ((m.prefix ? p : s) < cap && !conflict(m, blocked))
            sum += tags ? weight(m, tags) : initialWeights[j]!;
          accumulated[j] = sum;
        }
      }
      const total = accumulated[pool.length - 1]!;
      if (!total) break;
      attempts[step]!++;
      // Stratify the initial draw so rare outcomes of that roll are represented.
      const draw = (step === 0 ? (run + random()) / count : random()) * total;
      let index = 0,
        end = pool.length;
      while (index < end) {
        const mid = (index + end) >>> 1;
        if (accumulated[mid]! <= draw) index = mid + 1;
        else end = mid;
      }
      state = step < 2 ? state * radix + stateIds[index]! : -1;
      const next = pool[index]!;
      if (plan.target.has(next)) {
        hits[step]!++;
        break;
      }
      next.groups.forEach((g) => blocked.add(g));
      if (next.prefix) p++;
      else s++;
      if (targets.every((m) => conflict(m, blocked) || (m.prefix ? p : s) >= 3)) break;
      if (next.tags.length) {
        tags ??= new Set(plan.tags);
        for (const tag of next.tags) tags.add(tag);
      }
    }
  }
  let chance = 0;
  return plan.steps.map((orb, i) => ({
    orb,
    attempts: attempts[i]! / count,
    conditional: attempts[i] ? hits[i]! / attempts[i]! : 0,
    chance: (chance += hits[i]! / count),
  }));
}
