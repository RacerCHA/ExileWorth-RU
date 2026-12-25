import { fingerprint } from './fingerprint';
import type { EquipmentItem, Modifier, ParsedItem } from '@vaaluation/shared-types';
import catalog from './craft-data.json';
import variants from './item-variants.json';
import { gearDemand, itemSlot, leagueId, type GearExplanation } from './gearDemand';
import { inspectCraft } from './craft';
import { gearModel, priceGrade, type ModelAnchor } from './gearModel';
import type { GearCalibration, LearningPeer } from './gearLearning';
import { groupDistance } from './gearGroups';
import type { BuildData } from './dailyData';

export interface GearValue extends GearExplanation {
  /** Exalted orbs. Only 'listings' is an asking-price interval. */
  low?: number;
  high?: number;
  basis: 'listings' | 'model' | 'materials' | 'demand';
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
  /** One vote per anonymous seller. */
  key?: string;
  indexed?: number;
}
export interface GearContext {
  builds?: BuildData;
  rate: (orb: string) => number | undefined;
  comparables: readonly Comparable[];
  /** Offline fallback for the model only. Never used to reprice actual asks. */
  snapshot?: { at: number; chaos: number; divine: number };
  /** Craft forecasts cannot borrow asks for an item missing their target. */
  exactOnly?: boolean;
  /** Optional frozen model for independent offline replays. */
  calibration?: GearCalibration;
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
  occupied?: readonly [number, number];
  quality?: number;
  /** Numeric price grade for model neighbours. Older caches omit this field. */
  grade?: number;
  crit?: number;
  speed?: number;
  level: number;
  totals: number[];
  stats: Roll[];
}
type Roll = [id: string, rolls: number[], kind: RollKind];
const kinds = [
  'explicit',
  'elemental',
  'premium',
  'valuable',
  'implicit',
  'resist',
  'other',
] as const;
type RollKind = (typeof kinds)[number];
function kindOf(mod: Modifier): RollKind {
  if (mod.type !== 'implicit' && mod.type !== 'explicit') return 'other';
  if (/^\+?\d+% to (?:fire|cold|lightning) resistance$/i.test(mod.text))
    return mod.type === 'implicit' ? 'resist' : 'elemental';
  // Don't borrow prices from items with a valuable *additional* stat.
  if (
    /to level of|additional (?:arrows?|projectiles?|bolts?|curses?)|to spirit|movement speed|maximum .*resistance|additional charm slot/i.test(
      mod.text,
    )
  )
    return mod.type === 'explicit' ? 'premium' : 'other';
  if (
    /chaos resistance|all elemental resistances|all attributes|attack speed|cast speed|critical hit|rarity of items|double damage|triple damage|reservation|as extra/i.test(
      mod.text,
    )
  )
    return mod.type === 'explicit' ? 'valuable' : 'other';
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
    (g.occupied === undefined ||
      (Array.isArray(g.occupied) &&
        g.occupied.length === 2 &&
        g.occupied.every((n) => natural(n, g.rarity === 'magic' ? 1 : 3)))) &&
    (g.quality === undefined || natural(g.quality, 100)) &&
    (g.grade === undefined ||
      (Number.isFinite(g.grade) && g.grade >= 0 && g.grade <= 140)) &&
    [g.crit, g.speed].every(
      (n) => n === undefined || (Number.isFinite(n) && n >= 0 && n <= 100),
    ) &&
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

/** Use the copied item identity, never an arbitrary seller's or a generated rare name. */
export function itemIconName(item: ParsedItem): string {
  if (item.kind === 'equipment') {
    if (item.rarity !== 'unique') return canonical(item) ?? item.baseType;
    const key = item.name + '|' + item.baseType;
    if (Object.hasOwn(variants, key)) return variants[key as keyof typeof variants];
  }
  if (item.kind === 'map' && item.rarity !== 'unique') return item.baseType;
  return item.name;
}

export function gearProfile(
  item: EquipmentItem,
  occupied?: readonly [number, number],
  demand?: ReturnType<typeof gearDemand>,
): GearProfile | null {
  if (
    !item.identified ||
    item.veiled ||
    item.influences.length ||
    item.modifiers.length > 52
  )
    return null;
  const base = canonical(item);
  if (!base) return null;
  if (item.rarity !== 'magic' && item.rarity !== 'rare') occupied = undefined;
  else if (!occupied) {
    // Advanced clipboard headings and the craft catalogue can identify
    // multi-line groups even when trade supplies only plain descriptions.
    const craft = inspectCraft(item);
    if (typeof craft !== 'string') occupied = [craft.prefixes, craft.suffixes];
  }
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
    const id = fingerprint(mod.type + '|' + shape, 16);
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
    ...(occupied ? { occupied } : {}),
    quality: item.quality ?? 0,
    crit: p.criticalChance ?? 0,
    speed: p.attacksPerSecond ?? 0,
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
  if (!isGearProfile(profile)) return null;
  if (item.rarity === 'rare' && !profile.flags) {
    profile.grade = priceGrade(profile, demand ?? gearDemand(item, '', 0));
  }
  return profile;
}

function rollGap(a: Roll, b: Roll) {
  const x = a[1],
    y = b[1];
  if (x.length !== y.length) return Infinity;
  let gap = 0;
  for (let k = 0; k < x.length; k++) gap = Math.max(gap, ratio(x[k]!, y[k]!));
  // A single level or additional projectile can completely change a price.
  if (a[2] === 'premium' && gap > 0) return Infinity;
  if ((a[2] === 'valuable' || a[2] === 'other') && gap > 0.12) return Infinity;
  return gap;
}

function intrinsic(r: Roll) {
  return r[2] === 'implicit' || r[2] === 'resist';
}

type MatchKind = 'exact' | 'element' | 'extra' | 'base' | 'partial' | 'neighbour';
type Match = { distance: number; kind: MatchKind; uncertain?: boolean };

// Accept just one kind of difference at a time. Never price a projected
// craft from a cheaper item missing the newly requested stat.
function similarRare(a: GearProfile, b: GearProfile): Match | undefined {
  if (a.rarity !== 'rare' || a.flags || !a.occupied || !b.occupied) return;
  if (a.stats.some((s) => s[2] === 'other') || b.stats.some((s) => s[2] === 'other'))
    return;
  const left = a.stats.filter(intrinsic),
    right = b.stats.filter(intrinsic);
  if (left.length !== right.length) return;
  const same = a.base === b.base;
  if (
    !same &&
    (a.type !== 'ring' ||
      left.length !== 1 ||
      left[0]![2] !== 'resist' ||
      right[0]![2] !== 'resist')
  )
    return;
  for (const [i, roll] of left.entries()) {
    if ((same && roll[0] !== right[i]![0]) || rollGap(roll, right[i]!) > 0.15) return;
  }

  const wanted = a.stats.filter((r) => !intrinsic(r));
  const offered = b.stats.filter((r) => !intrinsic(r));
  const extra = offered.length - wanted.length;
  if (wanted.length < 3 || extra < 0 || extra > 1 || (extra && !same)) return;
  const dp = b.occupied[0] - a.occupied[0],
    ds = b.occupied[1] - a.occupied[1];
  if (dp < 0 || ds < 0 || dp + ds !== extra) return;
  // Do not lose the last open prefix or suffix, even for an ordinary stat.
  if ((dp && b.occupied[0] === 3) || (ds && b.occupied[1] === 3)) return;

  let total = 0;
  let swapped: Roll | undefined;
  for (const target of wanted) {
    const index = offered.findIndex((r) => r[0] === target[0]);
    if (index < 0) {
      if (!same || extra || swapped || target[2] !== 'elemental') return;
      swapped = target;
      continue;
    }
    const gap = rollGap(target, offered.splice(index, 1)[0]!);
    if (gap > 0.2) return;
    total += gap;
  }
  if (swapped) {
    const replacement = offered[0];
    if (replacement?.[2] !== 'elemental' || rollGap(swapped, replacement) > 0.12) return;
    total += rollGap(swapped, replacement);
  } else if (extra && offered[0]?.[2] !== 'explicit') return;
  const distance = total / wanted.length;
  if (distance > 0.12) return;
  return { distance, kind: !same ? 'base' : swapped ? 'element' : 'extra' };
}

// For the model only. Same base, same last open sides and at least three
// common rolls. Differences may only be ordinary, low-impact affixes.
function partialRare(a: GearProfile, b: GearProfile): Match | undefined {
  if (
    a.rarity !== 'rare' ||
    a.flags ||
    a.base !== b.base ||
    !a.occupied ||
    !b.occupied ||
    a.occupied.some(
      (n, i) => (n === 3) !== (b.occupied![i] === 3) || Math.abs(n - b.occupied![i]!) > 1,
    )
  )
    return;
  const remaining = [...b.stats];
  let count = 0,
    distance = 0,
    missing = 0;
  for (const roll of a.stats) {
    const index = remaining.findIndex((r) => r[0] === roll[0]);
    if (index < 0) {
      if (roll[2] !== 'explicit' || ++missing > 2) return;
      continue;
    }
    const gap = rollGap(roll, remaining.splice(index, 1)[0]!);
    if (gap > 0.25) return;
    if (!intrinsic(roll)) {
      count++;
      distance += gap;
    }
  }
  if (count < 3 || remaining.length > 2 || remaining.some((r) => r[2] !== 'explicit'))
    return;
  return { kind: 'partial', distance: distance / count };
}

// Model-only neighbours. Loosen the ordinary affix comparison, but do
// not borrow across different bases, free sides or premium properties.
// Similar grades prevent a match on two incidental stats when most of
// the price comes from a different group of properties.
function neighbour(a: GearProfile, b: GearProfile): Match | undefined {
  if (
    a.rarity !== 'rare' ||
    a.flags ||
    a.base !== b.base ||
    !a.grade ||
    !b.grade ||
    Math.abs(a.grade - b.grade) > 10 ||
    !a.occupied ||
    !b.occupied ||
    a.occupied.some(
      (n, i) => (n === 3) !== (b.occupied![i] === 3) || Math.abs(n - b.occupied![i]!) > 1,
    )
  )
    return;
  const optional = (r: Roll) => r[2] === 'explicit' || r[2] === 'elemental';
  const rest = [...b.stats];
  let count = 0,
    total = 0;
  for (const roll of a.stats) {
    const index = rest.findIndex((r) => r[0] === roll[0]);
    if (index < 0) {
      if (!optional(roll)) return;
      continue;
    }
    const gap = rollGap(roll, rest.splice(index, 1)[0]!);
    if (gap > (optional(roll) ? 0.3 : 0.12)) return;
    if (!intrinsic(roll)) {
      count++;
      total += gap;
    }
  }
  if (count < 2 || rest.some((r) => !optional(r))) return;
  const distance = total / count;
  if (distance > 0.16) return;
  return { kind: 'neighbour', distance: distance + Math.abs(a.grade - b.grade) / 100 };
}

function compare(a: GearProfile, b: GearProfile): Match | undefined {
  if (
    a.type !== b.type ||
    a.rarity !== b.rarity ||
    a.flags !== b.flags ||
    a.sockets !== b.sockets ||
    a.unique !== b.unique
  )
    return;
  const same = a.base === b.base;
  const named = a.rarity === 'unique';
  if (!same && (a.rarity !== 'rare' || a.type !== 'ring')) return;
  const base = a.rarity === 'normal' || a.rarity === 'magic';
  if (!named) {
    if ((!a.level || !b.level) && base) return;
    if (
      a.level &&
      b.level &&
      (Math.abs(a.level - b.level) > (base ? 2 : 12) ||
        (base && a.level !== b.level && Math.max(a.level, b.level) >= 78))
    )
      return;
  }
  if (Math.abs((a.quality ?? 0) - (b.quality ?? 0)) > (base ? 0 : 5)) return;
  let worst = Math.max(
    ratio(a.speed ?? 0, b.speed ?? 0),
    ratio(a.crit ?? 0, b.crit ?? 0),
  );
  if (worst > 0.1) return;
  for (let i = 0; i < a.totals.length; i++) {
    const x = a.totals[i]!,
      y = b.totals[i]!;
    if ((!x || !y) && x !== y) return;
    const gap = ratio(x, y);
    if (gap > (i < 3 ? 0.18 : 0.12)) return;
    worst = Math.max(worst, gap);
  }
  if (
    !same ||
    a.stats.length !== b.stats.length ||
    a.stats.some((s, i) => s[0] !== b.stats[i]?.[0])
  ) {
    const match = similarRare(a, b) ?? partialRare(a, b) ?? neighbour(a, b);
    if (match) match.distance += worst * 0.45;
    return match;
  }
  if (a.rarity !== 'normal' && !a.stats.length) return;
  if (
    a.occupied &&
    b.occupied &&
    (a.occupied[0] !== b.occupied[0] || a.occupied[1] !== b.occupied[1])
  )
    return;
  const uncertain =
    ((a.rarity === 'rare' || a.rarity === 'magic') && (!a.occupied || !b.occupied)) ||
    (!named && (!a.level || !b.level));
  let total = 0;
  for (const [i, s] of a.stats.entries()) {
    const gap = rollGap(s, b.stats[i]!);
    if (gap > (named ? 0.18 : 0.28)) return;
    total += gap;
  }
  const drift = total / Math.max(1, a.stats.length);
  const distance = drift + worst * 0.45;
  if (drift > 0.16 || distance > 0.22) return;
  return { distance, kind: 'exact', uncertain };
}

const DAY = 86400000;
type Candidate = Match & { price: number; age: number; stale: boolean; rank: number };

function median(sorted: number[]) {
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i]! : sorted[i - 1]! / 2 + sorted[i]! / 2;
}

// A single seller must agree with the order of magnitude of the prior.
// Independent agreement can move a miss further, especially at the tails.
// An isolated outlier cannot invalidate an otherwise coherent cluster.
function modelHint(
  candidates: Candidate[],
  minimum: number,
  weight: number,
  limit: number,
): { kind?: never; anchor: ModelAnchor } | undefined {
  const prices = candidates
    .filter((r) => !r.stale && !r.uncertain && r.age <= 0.5)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 20)
    .map((r) => r.price)
    .sort((a, b) => a - b);
  if (prices.length < minimum) return;
  const center = median(prices);
  const core = prices.filter((p) => p >= center / 2 && p <= center * 2);
  if (
    core.length < minimum ||
    core.length * 4 < prices.length * 3 ||
    core.at(-1)! > core[0]! * 2
  )
    return;
  return { anchor: { price: median(core), weight, limit } };
}

function observations(
  target: GearProfile,
  league: string,
  history: readonly Comparable[],
  now: number,
  exactOnly: boolean,
  learners: LearningPeer[],
) {
  const leagueKey = leagueId(league);
  if (!leagueKey || leagueKey.includes('ssf')) return;
  const groups = new Map<string, Map<string | number, Candidate>>();
  const peers = new Map<string, Candidate>();
  for (const [i, sample] of history.entries()) {
    if (
      !sample ||
      sample.profile?.type !== target.type ||
      typeof sample.league !== 'string' ||
      leagueId(sample.league) !== leagueKey ||
      !Number.isFinite(sample.at) ||
      sample.at > now ||
      now - sample.at >= DAY ||
      !Number.isFinite(sample.price) ||
      sample.price <= 0 ||
      !isGearProfile(sample.profile)
    )
      continue;
    const age = (now - sample.at) / DAY;
    const stale = sample.indexed !== undefined && now - sample.indexed >= DAY;
    if (
      !exactOnly &&
      !stale &&
      age <= 0.5 &&
      target.grade !== undefined &&
      sample.profile.grade !== undefined &&
      typeof sample.key === 'string' &&
      sample.key &&
      (sample.indexed === undefined ||
        (Number.isFinite(sample.indexed) && sample.indexed <= now))
    )
      learners.push({
        profile: sample.profile,
        key: sample.key,
        price: sample.price,
        age,
      });
    const match = compare(target, sample.profile);
    if (!match) {
      if (!exactOnly && !stale && age <= 0.5 && sample.key) {
        const distance = groupDistance(target, sample.profile);
        if (distance !== undefined) {
          const rank = distance + age * 0.1;
          const prev = peers.get(sample.key);
          if (
            !prev ||
            rank < prev.rank ||
            (rank === prev.rank && sample.price < prev.price)
          )
            peers.set(sample.key, {
              distance,
              rank,
              kind: 'neighbour',
              age,
              stale,
              price: sample.price,
            });
        }
      }
      continue;
    }
    if (
      exactOnly &&
      (match.kind !== 'exact' ||
        match.uncertain ||
        stale ||
        age > 0.5 ||
        match.distance >= 0.16)
    )
      continue;
    const rank =
      match.distance + age * 0.1 + (stale ? 0.12 : 0) + (match.uncertain ? 0.18 : 0);
    // Keep distinct bases and approximation rules separate. The closest
    // item per seller wins, not necessarily their cheapest item in the slot.
    const group = match.kind + '|' + sample.profile.base;
    let sellers = groups.get(group);
    if (!sellers) groups.set(group, (sellers = new Map()));
    const key = sample.key ?? i;
    const prev = sellers.get(key);
    if (!prev || rank < prev.rank || (rank === prev.rank && sample.price < prev.price))
      sellers.set(key, { ...match, age, stale, rank, price: sample.price });
  }
  const exact = groups.get('exact|' + target.base);
  const preference = ['exact', 'element', 'extra', 'base'];
  const candidates = Array.from(groups.values(), (group) => [...group.values()])
    .filter(
      (rows) =>
        preference.includes(rows[0]!.kind) &&
        rows.length >= (rows[0]!.kind === 'exact' ? 3 : 5),
    )
    .sort(
      (a, b) =>
        preference.indexOf(a[0]!.kind) - preference.indexOf(b[0]!.kind) ||
        b.length - a.length,
    )[0];
  if (!candidates) {
    const sparse = [...(exact?.values() ?? [])].filter(
      (r) => !r.stale && !r.uncertain && r.age <= 0.5 && r.distance < 0.12,
    );
    if (sparse.length === 1) return modelHint(sparse, 1, 0.5, 8);
    if (sparse.length === 2) return modelHint(sparse, 2, 0.8, 64);
    const group = (kind: MatchKind, maxDistance: number) =>
      [...(groups.get(kind + '|' + target.base)?.values() ?? [])].filter(
        (r) => r.distance <= maxDistance,
      );
    const close =
      modelHint(group('element', 0.12), 3, 0.65, 12) ??
      modelHint(group('extra', 0.12), 3, 0.55, 8) ??
      modelHint(group('partial', 0.15), 2, 0.5, 6) ??
      modelHint(group('neighbour', 0.2), 4, 0.4, 6);
    if (close || peers.size < 4) return close;
    const magic = target.rarity === 'magic';
    const hint = modelHint(
      [...peers.values()],
      4,
      magic ? 0.95 : 0.8,
      magic ? 10000 : 256,
    );
    if (hint) hint.anchor.label = 'группа · местные цены за 12 ч';
    return hint;
  }
  const kind = candidates[0]!.kind;
  if (kind === 'partial' || kind === 'neighbour') return;
  const min = kind === 'exact' ? 3 : 5;
  let best = candidates;
  for (const select of [
    (r: Candidate) => !r.uncertain,
    (r: Candidate) => !r.stale,
    (r: Candidate) => r.distance < 0.12,
    (r: Candidate) => r.age <= 0.25,
  ]) {
    const subset = best.filter(select);
    if (subset.length >= min) best = subset;
  }
  const prices = best
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 20)
    .map((r) => r.price)
    .sort((a, b) => a - b);
  const n = prices.length;
  const trim = n < 5 ? 0 : Math.floor(n / 4);
  const low = prices[trim]!,
    high = prices[n - 1 - trim]!;
  // With only 3–4 asks the tails are material. Do not mask a split market
  // (or a contradictory exact ask) behind an optimistic-looking interval.
  if (high / low > (kind === 'exact' ? 3 : 2))
    return kind === 'exact'
      ? modelHint(
          best.filter((r) => r.distance < 0.12),
          3,
          0.75,
          32,
        )
      : undefined;
  if (
    kind !== 'exact' &&
    exact &&
    [...exact.values()].some((r) => r.price < low / 2 || r.price > high * 2)
  )
    return;
  const reliable =
    kind === 'exact' &&
    best
      .slice(0, n)
      .every((r) => !r.uncertain && !r.stale && r.age <= 0.5 && r.distance < 0.16);
  const tight =
    high / low < 1.6 && best.slice(0, n).every((r) => r.distance < 0.12 && r.age <= 0.25);
  const confidence: GearValue['confidence'] = !reliable
    ? 'low'
    : tight && n >= 8
      ? 'high'
      : n >= 5 && high / low <= 2
        ? 'medium'
        : 'low';
  return { low, high, suggested: median(prices), confidence, sample: n, kind };
}

// Cold start: compare actual reagent costs for one fresh attempt, excluding
// the base. These are deliberately *not* asking prices or success-adjusted
// profits. A rare can be made from four random rolls with alchemy, or from
// two magic affixes via regal. Only compare complete routes.
function materials(item: EquipmentItem, rate: GearContext['rate'], profile: GearProfile) {
  if (item.fractured || (item.rarity !== 'rare' && item.rarity !== 'magic')) return;
  // Use the same affix grouping and safety checks as the craft tab.
  // Ambiguous hybrids in a basic (non-advanced) copy are not priced.
  if (!profile.occupied) return;
  const count = profile.occupied[0] + profile.occupied[1];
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

export function gearScore(
  item: EquipmentItem,
  league: string,
  now = Date.now(),
  builds?: BuildData,
): number {
  return gearDemand(item, league, now, builds).score;
}

export function gearValue(
  item: EquipmentItem,
  league: string,
  context: GearContext,
): GearValue {
  const now = context.now ?? Date.now();
  const demand = gearDemand(item, league, now, context.builds);
  const profile = gearProfile(item, undefined, demand);
  const learners: LearningPeer[] = [];
  const asks =
    profile &&
    observations(
      profile,
      league,
      context.comparables,
      now,
      !!context.exactOnly,
      learners,
    );
  const unique = item.rarity === 'unique';
  const base = {
    score: demand.score,
    ...(demand.factors.length ? { factors: demand.factors } : {}),
    ...(demand.build
      ? {
          build: demand.build,
          share: demand.share!,
          buildFit: demand.buildFit!,
          buildDate: demand.buildDate!,
        }
      : {}),
    reason: !item.identified
      ? 'Сначала опознайте вещь.'
      : unique
        ? asks?.kind
          ? 'Тот же уникальный предмет и вариант.'
          : 'Нужно совпадение названия и варианта.'
        : demand.reasons || 'Недостаточно распознанных свойств.',
  };
  if (asks?.kind) {
    const { kind, ...market } = asks;
    const label = {
      exact: 'Та же база',
      extra: 'Похожие · доп. свойство',
      element: 'Похожие · другая стихия сопротивления',
      base: 'Похожие · другая база кольца',
    }[kind];
    return {
      ...base,
      ...market,
      basis: 'listings',
      source: label + ' · за 24 ч · ' + asks.sample,
    };
  }
  if (
    !context.exactOnly &&
    profile &&
    Object.hasOwn(bases, profile.base) &&
    bases[profile.base]?.length &&
    leagueId(league) &&
    !leagueId(league).includes('ssf')
  ) {
    const model = gearModel(
      item,
      profile,
      demand,
      context,
      league,
      asks?.anchor,
      learners,
    );
    if (model)
      return {
        ...base,
        ...model,
        ...(item.rarity === 'normal'
          ? {
              reason:
                'База · ур. ' +
                profile.level +
                ' · качество ' +
                (profile.quality ?? 0) +
                '% · гнёзд ' +
                profile.sockets,
            }
          : {}),
      };
  }
  const source = demand.build
    ? 'Билд по 9SKY · ' + demand.buildDate
    : 'Эвристика свойств';
  const cost = profile && materials(item, context.rate, profile);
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
