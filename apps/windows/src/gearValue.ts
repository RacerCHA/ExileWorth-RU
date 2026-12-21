import { createHash } from 'node:crypto';
import type { EquipmentItem, Modifier } from '@vaaluation/shared-types';
import catalog from './craft-data.json';
import { buildDate, gearDemand, itemSlot, leagueId } from './gearDemand';
import { inspectCraft } from './craft';

export interface GearValue {
  /** Exalted orbs. Only 'listings' is an asking-price interval. */
  low?: number;
  high?: number;
  basis: 'listings' | 'materials' | 'demand';
  score: number;
  confidence: 'low' | 'medium' | 'high' | 'none';
  build?: string;
  share?: number;
  reason: string;
  source: string;
  sample?: number;
}

export interface Comparable {
  profile: GearProfile;
  price: number;
  at: number;
  league: string;
}
export interface GearContext {
  rate: (orb: string) => number | undefined;
  comparables: readonly Comparable[];
  now?: number;
}

// Persist *no* seller, clipboard text, generated rare name, user labels,
// whisper or raw affix text. IDs distinguish stat families, including
// unrecognised ones, without putting the entire pasted item in the cache.
export interface GearProfile {
  v: 1;
  base: string;
  type: string;
  rarity: EquipmentItem['rarity'];
  unique: string;
  flags: number;
  sockets: number;
  level: number;
  totals: number[];
  stats: Roll[];
}
type Roll = [id: string, rolls: number[], kind: RollKind];
const kinds = ['explicit', 'premium', 'implicit', 'resist', 'other'] as const;
type RollKind = (typeof kinds)[number];
function kindOf(mod: Modifier): RollKind {
  if (
    mod.type === 'implicit' &&
    /^\+?\d+% to (?:fire|cold|lightning) resistance$/i.test(mod.text)
  )
    return 'resist';
  if (mod.type !== 'implicit' && mod.type !== 'explicit') return 'other';
  // Don't borrow prices from items with a valuable *additional* stat.
  if (
    /to level of|additional (?:arrows?|projectiles?|bolts?)|to spirit|movement speed|maximum .*resistance/i.test(
      mod.text,
    )
  )
    return mod.type === 'explicit' ? 'premium' : 'other';
  return mod.type;
}

const ratio = (a: number, b: number) =>
  Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1);
const validString = (v: unknown) =>
  typeof v === 'string' && v.length <= 120 && !/[\r\n]/.test(v);
function natural(v: unknown, limit: number) {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= limit;
}
function numbers(v: unknown, length: number): v is number[] {
  return (
    Array.isArray(v) &&
    v.length <= length &&
    v.every((n) => Number.isFinite(n) && Math.abs(n) < 1e8)
  );
}

export function isGearProfile(value: unknown): value is GearProfile {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return false;
  const g = value as GearProfile;
  return (
    g.v === 1 &&
    !!g.base &&
    validString(g.base) &&
    !!g.type &&
    validString(g.type) &&
    ['normal', 'magic', 'rare', 'unique'].includes(g.rarity) &&
    validString(g.unique) &&
    (g.rarity === 'unique' ? g.unique.length > 0 : g.unique === '') &&
    natural(g.flags, 127) &&
    natural(g.level, 150) &&
    natural(g.sockets, 24) &&
    numbers(g.totals, 7) &&
    g.totals.length === 7 &&
    g.totals.every((n) => n >= 0) &&
    Array.isArray(g.stats) &&
    g.stats.length <= 52 &&
    g.stats.every(
      (t) =>
        Array.isArray(t) &&
        t.length === 3 &&
        kinds.includes(t[2]) &&
        typeof t[0] === 'string' &&
        /^[a-f0-9]{16}$/.test(t[0]) &&
        numbers(t[1], 12),
    )
  );
}

const bases: Record<string, string[] | null> = catalog.bases;
function canonical(item: EquipmentItem): string | null {
  if (!validString(item.baseType)) return null;
  if (item.rarity !== 'magic' || Object.hasOwn(bases, item.baseType))
    return item.baseType;
  const words = item.baseType.split(' ');
  for (let n = words.length - 1; n > 0; n--) {
    let match: string | undefined;
    for (let i = 0; i + n <= words.length; i++) {
      const candidate = words.slice(i, i + n).join(' ');
      if (Object.hasOwn(bases, candidate)) {
        if (match && match !== candidate) return null;
        match = candidate;
      }
    }
    if (match) return match;
  }
  return null;
}

export function gearProfile(item: EquipmentItem): GearProfile | null {
  if (
    !item.identified ||
    item.veiled ||
    item.influences.length ||
    item.modifiers.length > 52
  )
    return null;
  const base = canonical(item);
  if (!base) return null;
  const stats: GearProfile['stats'] = item.modifiers.map((mod) => {
    const rolls: number[] = [];
    const shape = mod.text
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\+?\d+(?:\.\d+)?/g, (n) => {
        rolls.push(Number(n));
        return '#';
      });
    const id = createHash('sha256')
      .update(mod.type + '|' + shape)
      .digest('hex')
      .slice(0, 16);
    return [id, rolls, kindOf(mod)];
  });
  stats.sort((a, b) => a[0].localeCompare(b[0]) || (a[1][0] ?? 0) - (b[1][0] ?? 0));
  const p = item.properties;
  const profile: GearProfile = {
    v: 1,
    base,
    type: itemSlot({ ...item, baseType: base }),
    rarity: item.rarity,
    unique: item.rarity === 'unique' ? item.name : '',
    flags: [
      item.corrupted,
      item.twiceCorrupted,
      item.mirrored,
      item.fractured,
      item.sanctified,
      item.desecrated,
    ].reduce<number>((bits, on) => bits * 2 + Number(!!on), 0),
    level: item.itemLevel ?? 0,
    sockets: item.sockets?.total ?? 0,
    totals: [
      p.armour,
      p.evasion,
      p.energyShield,
      p.block,
      p.physicalDps,
      p.totalDps,
      p.spirit,
    ].map((n) => n ?? 0),
    stats,
  };
  return isGearProfile(profile) ? profile : null;
}

function rollGap(a: Roll, b: Roll) {
  const x = a[1],
    y = b[1];
  if (x.length !== y.length) return Infinity;
  let gap = 0;
  for (let k = 0; k < x.length; k++) gap = Math.max(gap, ratio(x[k]!, y[k]!));
  // A single level or additional projectile can completely change a price.
  if (a[2] === 'premium' && x[0] !== y[0]) return Infinity;
  return gap;
}

function intrinsic(r: Roll) {
  return r[2] === 'implicit' || r[2] === 'resist';
}

// The fallback keeps all requested explicit rolls, with tighter tolerances.
// A compatible base may have one comparable elemental resistance instead of
// another, or a basic implicit absent from the user's copy. Never replace
// e.g. a spirit implicit, an extra projectile, a rune or a fractured stat.
function similarRare(a: GearProfile, b: GearProfile) {
  if (a.rarity !== 'rare' || a.flags || a.sockets !== b.sockets) return;
  if (a.stats.some((s) => s[2] === 'other') || b.stats.some((s) => s[2] === 'other'))
    return;
  const left = a.stats.filter(intrinsic),
    right = b.stats.filter(intrinsic);
  if (left.length > 1 || right.length > 1 || left.length > right.length) return;
  if (left[0] && right[0]) {
    const same = left[0][0] === right[0][0];
    if (!same && !(left[0][2] === 'resist' && right[0][2] === 'resist')) return;
    if (rollGap(left[0], right[0]) > 0.3) return;
  }
  const wanted = a.stats.length - left.length;
  const offered = b.stats.length - right.length;
  const extra = offered - wanted;
  if (wanted < 3 || extra < 0 || extra > 3 || offered > 6) return;
  let i = 0,
    matched = 0,
    delta = 0;
  for (const other of b.stats) {
    if (intrinsic(other)) continue;
    while (a.stats[i] && intrinsic(a.stats[i]!)) i++;
    const target = a.stats[i];
    if (target?.[0] !== other[0]) {
      if (other[2] !== 'explicit') return;
      continue;
    }
    const gap = rollGap(target, other);
    if (gap > 0.3) return;
    i++;
    matched++;
    delta += gap;
  }
  if (matched !== wanted || delta / wanted > 0.18) return;
  return (
    delta / wanted +
    extra * 0.08 +
    (a.base !== b.base ? 0.1 : 0) +
    (left[0]?.[0] !== right[0]?.[0] ? 0.06 : 0)
  );
}

// Keep the cohorts separate. In particular, a staged crafting projection
// cannot reuse the original asks that lack the new target modifier.
function compare(a: GearProfile, b: GearProfile) {
  if (
    a.type !== b.type ||
    a.rarity !== b.rarity ||
    a.flags !== b.flags ||
    a.unique !== b.unique
  )
    return;
  const same = a.base === b.base;
  const named = a.rarity === 'unique';
  if (
    !same &&
    (a.rarity !== 'rare' ||
      !['ring', 'belt', 'amulet', 'boots', 'gloves', 'helmet'].includes(a.type))
  )
    return;
  if ((named || a.rarity === 'normal') && a.sockets !== b.sockets) return;
  if (!named) {
    const base = a.rarity === 'normal' || a.rarity === 'magic';
    if ((!a.level || !b.level) && base) return;
    if (
      a.level &&
      b.level &&
      (Math.abs(a.level - b.level) > (base ? 2 : 12) ||
        (base && a.level !== b.level && Math.max(a.level, b.level) >= 78))
    )
      return;
  }
  let worst = 0;
  for (let i = 0; i < a.totals.length; i++) {
    const x = a.totals[i]!,
      y = b.totals[i]!;
    if (!x || !y) {
      // Changing the defence type (e.g. ES to armour) is not comparable.
      if (!same && x !== y) return;
      continue;
    }
    worst = Math.max(worst, ratio(x, y));
  }
  if (worst > 0.24) return;
  if (
    !same ||
    a.stats.length !== b.stats.length ||
    a.stats.some((s, i) => s[0] !== b.stats[i]?.[0])
  ) {
    const distance = similarRare(a, b);
    return distance === undefined
      ? undefined
      : { distance: distance + worst * 0.45, approximate: true };
  }
  if (a.rarity !== 'normal' && !a.stats.length) return;
  let total = 0;
  for (const [i, s] of a.stats.entries()) {
    const gap = rollGap(s, b.stats[i]!);
    if (gap > (named ? 0.18 : 0.4)) return;
    total += gap;
  }
  const drift = total / Math.max(1, a.stats.length);
  const distance = drift + worst * 0.45 + Math.abs(a.sockets - b.sockets) * 0.04;
  if (drift > 0.21 || distance > 0.37) return;
  return { distance, approximate: false };
}

const DAY = 86400000;
function observations(
  target: GearProfile,
  league: string,
  history: readonly Comparable[],
  now: number,
) {
  const leagueKey = leagueId(league);
  if (!leagueKey || leagueKey.includes('ssf')) return;
  const rows: { price: number; distance: number; age: number; approximate: boolean }[] =
    [];
  for (const sample of history) {
    if (
      !sample ||
      typeof sample.league !== 'string' ||
      leagueId(sample.league) !== leagueKey ||
      !Number.isFinite(sample.at) ||
      sample.at > now ||
      now - sample.at >= DAY ||
      !Number.isFinite(sample.price) ||
      sample.price <= 0
    )
      continue;
    if (sample.profile?.type !== target.type || !isGearProfile(sample.profile)) continue;
    const result = compare(target, sample.profile);
    if (result)
      rows.push({ price: sample.price, ...result, age: (now - sample.at) / DAY });
  }
  if (rows.length < 3) return;
  // Discard weaker neighbours when a complete same-base cohort is available.
  const exact = rows.filter((r) => !r.approximate);
  const close = exact.filter((r) => r.distance < 0.145);
  const approximate = exact.length < 3;
  const best = (approximate ? rows : close.length >= 3 ? close : exact)
    .sort(
      (a, b) =>
        Number(a.approximate) - Number(b.approximate) ||
        a.distance + a.age * 0.055 - b.distance - b.age * 0.055,
    )
    .slice(0, 20);
  const prices = best.map((r) => r.price).sort((a, b) => a - b);
  const n = prices.length;
  const low = prices[Math.floor(n * 0.25)]!;
  const high = prices[n - 1 - Math.floor(n * 0.25)]!;
  // A tiny contradictory sample does not imply a credible market interval.
  if (high / low > 6) return;
  const tight = high / low < 1.6 && best.every((r) => r.distance < 0.145 && r.age < 1);
  const confidence: GearValue['confidence'] = approximate
    ? 'low'
    : tight && n >= 8
      ? 'high'
      : n >= 5 && high / low <= 2.5 && best.every((r) => r.distance < 0.21)
        ? 'medium'
        : 'low';
  return { low, high, confidence, sample: n, approximate };
}

// Cold start: compare actual reagent costs for one fresh attempt, excluding
// the base. These are deliberately *not* asking prices or success-adjusted
// profits. A rare can be made from four random rolls with alchemy, or from
// two magic affixes via regal. Only compare complete routes.
function materials(item: EquipmentItem, rate: GearContext['rate']) {
  if (item.fractured || (item.rarity !== 'rare' && item.rarity !== 'magic')) return;
  // Use the same affix grouping and safety checks as the craft tab.
  // Ambiguous hybrids in a basic (non-advanced) copy are not priced.
  const craft = inspectCraft(item);
  if (typeof craft === 'string') return;
  const count = craft.affixes.length;
  if (
    !count ||
    count > (item.rarity === 'magic' ? 2 : 6) ||
    (item.rarity === 'rare' && count < 3)
  )
    return;
  const paths: string[][] = [];
  if (item.rarity === 'magic')
    paths.push(count === 1 ? ['transmute'] : ['transmute', 'aug']);
  else {
    if (count >= 4) paths.push(['alch', ...Array<string>(count - 4).fill('exalted')]);
    paths.push([
      'transmute',
      'aug',
      'regal',
      ...Array<string>(count - 3).fill('exalted'),
    ]);
  }
  const totals = paths
    .map((path) =>
      path.reduce((sum, c) => {
        const value = c === 'exalted' ? 1 : rate(c);
        return value && value > 0 ? sum + value : NaN;
      }, 0),
    )
    .filter((n) => Number.isFinite(n) && n > 0);
  if (!totals.length) return;
  return { low: Math.min(...totals), high: Math.max(...totals) };
}

export function gearScore(item: EquipmentItem, league: string): number {
  return gearDemand(item, league).score;
}

export function gearValue(
  item: EquipmentItem,
  league: string,
  context: GearContext,
): GearValue {
  const now = context.now ?? Date.now();
  const demand = gearDemand(item, league, now);
  const profile = gearProfile(item);
  const asks = profile && observations(profile, league, context.comparables, now);
  const unique = item.rarity === 'unique';
  const base = {
    score: demand.score,
    ...(demand.build ? { build: demand.build, share: demand.share! } : {}),
    reason: !item.identified
      ? 'Сначала опознайте вещь.'
      : unique
        ? asks
          ? 'Тот же уникальный предмет и вариант.'
          : 'Нужно совпадение названия и варианта.'
        : demand.reasons || 'Недостаточно распознанных свойств.',
  };
  if (asks) {
    const { approximate, ...market } = asks;
    return {
      ...base,
      ...market,
      basis: 'listings',
      source: approximate
        ? 'Похожие за 24 ч · ' + asks.sample + ' · иная база или доп. свойства'
        : 'Объявления за 24 ч · близких вещей ' + asks.sample,
    };
  }
  const source = demand.build ? 'Билд по 9SKY · ' + buildDate : 'Эвристика свойств';
  const cost = profile && materials(item, context.rate);
  if (cost)
    return {
      ...base,
      ...cost,
      basis: 'materials',
      confidence: 'low',
      source: 'Сферы на одну попытку · ' + source,
    };
  return {
    ...base,
    basis: 'demand',
    confidence: 'none',
    source: unique || !profile ? 'Мало аналогов' : source,
  };
}
