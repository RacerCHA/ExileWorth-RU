import { fingerprint } from './fingerprint';
import { leagueId } from './gearDemand';
import type { GearProfile } from './gearValue';
import calibration from './gear-calibration.json';

/** A centroid represents a search cohort, never an individual listing. */
interface Cohort {
  type: string;
  signature: string;
  size: number;
  features: number[];
  grade: number;
  bias: number;
  observed: number;
}
export interface GearCalibration {
  league: string;
  observed: number;
  cohorts: Cohort[];
}
export interface LearningPeer {
  profile: GearProfile;
  price: number;
  key: string;
  age: number;
}

const day = 86400000;
const id = (shape: string) => fingerprint('explicit|' + shape, 16);
const spirit = id('# to spirit');
const life = id('# to maximum life');
const chaos = id('#% to chaos resistance');
const attack = id('#% increased attack speed');
const physical = id('#% increased physical damage');
const attributes = ['strength', 'dexterity', 'intelligence'].map((a) => id('# to ' + a));
const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v));
function median(values: number[]) {
  values.sort((a, b) => a - b);
  return (values[(values.length - 1) >> 1]! + values[values.length >> 1]!) / 2;
}

// Reuse the anonymous, build-independent profile from the 24-hour cache.
// A premium roll is a hard boundary (including skill family AND level).
// Spirit is continuous but must be present on both items.
export function describe(profile: GearProfile) {
  if (
    profile.flags ||
    profile.rarity !== 'rare' ||
    profile.grade === undefined ||
    !profile.level
  )
    return;
  const elemental: number[] = [];
  const premium: string[] = [];
  const rolls = new Map<string, number>();
  for (const [key, values, kind] of profile.stats) {
    if (kind === 'premium')
      premium.push(key === spirit ? key : key + '=' + values.join(','));
    if (values.length !== 1) continue;
    if (kind === 'elemental') elemental.push(values[0]!);
    rolls.set(key, Math.max(rolls.get(key) ?? 0, values[0]!));
  }
  elemental.sort((a, b) => b - a);
  const get = (key: string) => rolls.get(key) ?? 0;
  // Scale by a meaningful change in each feature. No name or seller inputs.
  return {
    type: profile.type,
    signature: premium.sort().join('|'),
    grade: profile.grade,
    features: [
      profile.grade / 20,
      get(life) / 350,
      (elemental[0] ?? 0) / 110,
      (elemental[1] ?? 0) / 45,
      get(chaos) / 33,
      get(spirit) / 25,
      get(attack) / 12,
      get(physical) / 220,
      Math.max(...attributes.map(get)) / 60,
      profile.level / 150,
      profile.totals[4]! / 300,
      profile.totals[5]! / 500,
    ],
  };
}
type Point = NonNullable<ReturnType<typeof describe>>;
function distance(a: Point, b: Point) {
  if (a.type !== b.type || a.signature !== b.signature) return Infinity;
  return a.features.reduce((d, x, i) => d + Math.abs(x - b.features[i]!), 0);
}

/** Partial pooling. A single filter can select a very narrow price band.
 * Each independent cohort has one vote on the direction of the correction.
 * Only nearby cohorts can also pull an individual estimate towards a price.
 */
function offline(
  target: Point,
  league: string,
  now: number,
  midpoint: (grade: number) => number,
  model: GearCalibration,
) {
  if (leagueId(league) !== leagueId(model.league) || now < model.observed) return 0;
  const offsets: number[] = [];
  let total = 0,
    sum = 0,
    closest = Infinity;
  for (const cohort of model.cohorts) {
    const age = (now - cohort.observed) / day;
    if (age < 0 || age > 7 || cohort.size < 3) continue;
    const d = distance(target, cohort);
    if (d > 3.5) continue;
    closest = Math.min(closest, d);
    offsets.push(cohort.bias);
    const weight = Math.exp(-d / 0.8) * Math.min(1, Math.sqrt(cohort.size / 9));
    const gap = Math.log(midpoint(cohort.grade) / midpoint(target.grade));
    total += weight;
    sum += weight * clamp(cohort.bias + gap, 2);
  }
  if (!offsets.length) return 0;
  const bias = median(offsets);
  const prior =
    offsets.length > 1 && offsets.every((x) => x * bias > 0.0625)
      ? Math.sign(bias) * Math.max(0, Math.abs(bias) - 0.2) * 0.75
      : 0;
  // Do not extrapolate far outside the only compatible cohort.
  if (offsets.length === 1 && closest > 1.5) return 0;
  return clamp((sum + prior * 0.4) / (total + 0.4), Math.log(4));
}

// Online non-parametric regression. No write-back or recursive use of model
// outputs. The caller has already checked league, age, index and profile.
function local(
  target: Point,
  peers: LearningPeer[],
  midpoint: (grade: number) => number,
) {
  if (peers.length < 5) return;
  const sellers = new Map<string, { rank: number; log: number }>();
  for (const peer of peers) {
    const point = describe(peer.profile);
    if (!point || Math.abs(target.grade - point.grade) > 18) continue;
    const d = distance(target, point);
    if (d > 2.4) continue;
    const rank = d + peer.age * 0.5;
    const prev = sellers.get(peer.key);
    if (prev && prev.rank <= rank) continue;
    // Keep part of the predicted quality differential between neighbours.
    const delta = Math.log(midpoint(target.grade) / midpoint(point.grade));
    sellers.set(peer.key, { rank, log: Math.log(peer.price) + 0.25 * delta });
  }
  const nearest = [...sellers.values()].sort((a, b) => a.rank - b.rank).slice(0, 15);
  if (nearest.length < 5) return;
  const center = median(nearest.map((x) => x.log));
  const core = nearest.filter((x) => Math.abs(x.log - center) <= Math.log(2));
  if (core.length < 5 || core.length * 4 < nearest.length * 3) return;
  let sum = 0,
    weight = 0;
  for (const x of core) {
    const w = Math.exp(-x.rank);
    weight += w;
    sum += w * x.log;
  }
  if (weight < 1) return;
  return {
    strength: weight / (weight + 1),
    bias: clamp(sum / weight - Math.log(midpoint(target.grade)), Math.log(8)),
  };
}

export function adjustment(
  profile: GearProfile,
  league: string,
  now: number,
  midpoint: (grade: number) => number,
  peers: LearningPeer[],
  model: GearCalibration = calibration,
) {
  const target = describe(profile);
  if (!target) return;
  const prior = offline(target, league, now, midpoint, model);
  const recent = local(target, peers, midpoint);
  const shift = recent
    ? prior * (1 - recent.strength) + recent.bias * recent.strength
    : prior;
  if (!Number.isFinite(shift) || Math.abs(shift) < 0.05) return;
  return {
    multiplier: Math.exp(shift),
    label: recent
      ? 'обучение по ценам за 12 ч'
      : 'калибровка ' +
        new Date(model.observed)
          .toISOString()
          .slice(0, 10)
          .split('-')
          .reverse()
          .join('.'),
  };
}
