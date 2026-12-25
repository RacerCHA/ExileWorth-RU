import { fingerprint } from './fingerprint';
import { leagueId } from './gearDemand';
import type { ModelAnchor } from './gearModel';
import type { GearProfile } from './gearValue';
import survey from './gear-groups.json';

// Profiles store a stat's anonymous shape ID and numeric rolls. Reuse those
// instead of persisting names, original mod text or a user's search filters.
const id = (shape: string) => fingerprint('explicit|' + shape, 16);
const spirit = id('# to spirit');
const movement = id('#% increased movement speed');
type Roll = GearProfile['stats'][number];
const affix = (r: Roll) => !['implicit', 'resist', 'other'].includes(r[2]);
const rolls = (p: GearProfile) => p.stats.filter(affix);
const potential = (p: GearProfile) =>
  !p.flags && p.level && (p.rarity === 'rare' || p.rarity === 'magic');
const important = (r: Roll) => r[2] === 'premium' || r[2] === 'valuable';

function close(a: number, b: number, tolerance: number) {
  return Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));
}

// Cross-base estimates are for the low-confidence model only. Skill family,
// extra projectiles, movement speed and other scarce properties must agree.
// A spirit roll may vary within a narrow band. A partial match in resistances
// must not stand in for the defining property a buyer is looking for.
function similar(a: Roll, b: Roll) {
  if (a[0] !== b[0] && (a[2] !== 'elemental' || b[2] !== 'elemental')) return false;
  const tolerance =
    a[0] === spirit ? 0.25 : a[2] === 'premium' ? 0 : a[2] === 'valuable' ? 0.2 : 0.3;
  return (
    a[1].length > 0 &&
    a[1].length === b[1].length &&
    a[1].every((v, i) => close(v, b[1][i]!, tolerance))
  );
}

// All recognised slots can learn a local neighbourhood without changing the
// bundled observations. Magic crafting bases have a separate, narrower rule.
export function groupDistance(target: GearProfile, peer: GearProfile) {
  if (
    !potential(target) ||
    !potential(peer) ||
    target.type !== peer.type ||
    target.rarity !== peer.rarity ||
    target.sockets !== peer.sockets ||
    Math.abs(target.level - peer.level) > 10 ||
    Math.abs((target.quality ?? 0) - (peer.quality ?? 0)) > 5
  )
    return;
  const magic = target.rarity === 'magic';
  if (magic && (target.base !== peer.base || target.level !== peer.level)) return;
  if (
    target.totals.some((v, i) => !close(v, peer.totals[i]!, i < 3 ? 0.45 : 0.15)) ||
    !close(target.crit ?? 0, peer.crit ?? 0, 0.12) ||
    !close(target.speed ?? 0, peer.speed ?? 0, 0.12)
  )
    return;
  if (
    target.grade !== undefined &&
    peer.grade !== undefined &&
    Math.abs(target.grade - peer.grade) > 15
  )
    return;
  const source = rolls(target);
  const remaining = rolls(peer);
  let count = 0,
    premium = 0;
  let gap = 0;
  for (const a of source) {
    // When multiple elemental resistance rolls are available prefer the
    // closest amount rather than whichever elemental type sorts first.
    let index = -1;
    let difference = Infinity;
    for (const [j, b] of remaining.entries()) {
      if (!similar(a, b)) continue;
      const delta = Math.abs(a[1][0]! - b[1][0]!) / Math.max(1, a[1][0]!, b[1][0]!);
      if (delta < difference) {
        index = j;
        difference = delta;
      }
    }
    if (index < 0) {
      if (important(a)) return;
      continue;
    }
    remaining.splice(index, 1);
    count++;
    if (a[2] === 'premium' && a[0] !== spirit && a[0] !== movement) premium++;
    gap += difference;
  }
  if (remaining.some(important)) return;
  if (magic ? !premium : count < 3 || source.length - count > 3 || remaining.length > 3)
    return;
  return (
    gap / count +
    (source.length - count + remaining.length) * 0.025 +
    (target.base === peer.base ? 0 : 0.04)
  );
}

const presets = survey.groups.map((group) => ({
  ...group,
  ranges: group.ranges.map(([shape, min, max]) => ({
    key: shape === 'elemental' ? shape : id(String(shape)),
    skill: /^# to level of all .+ skills$/.test(String(shape)),
    min: Number(min),
    max: Number(max),
  })),
}));

// These aggregates are asking prices for observed combinations. They never
// qualify as strict listings. For a T1 crafting amulet with a different
// skill family, only use the matching roll as a discounted, labelled prior.
export function groupPrior(
  profile: GearProfile,
  league: string,
  now: number,
  divine: number,
  topSkillBase: boolean,
): ModelAnchor | undefined {
  if (!potential(profile) || leagueId(league) !== leagueId(survey.league)) return;
  let fallback: ModelAnchor | undefined;
  for (const group of presets) {
    const age = now - Date.parse(group.observed);
    const skillGroup =
      topSkillBase && group.ranges.length === 1 && group.ranges[0]!.skill;
    const differentBase = !!group.base && profile.base !== group.base;
    if (
      age < 0 ||
      age > 7 * 86400000 ||
      profile.type !== group.slot ||
      profile.rarity !== group.rarity ||
      (differentBase && !skillGroup) ||
      profile.level < group.level[0]! ||
      profile.level > group.level[1]! ||
      profile.sockets > group.sockets
    )
      continue;
    const remaining = rolls(profile);
    let differentSkill = false;
    const matches = group.ranges.every(({ key, min, max }) => {
      const index = remaining.findIndex(
        ([shape, values, kind]) =>
          (key === 'elemental'
            ? kind === key
            : shape === key || (skillGroup && kind === 'premium')) &&
          values.length === 1 &&
          values[0]! >= min &&
          values[0]! <= max,
      );
      if (index < 0) return false;
      if (skillGroup && remaining[index]![0] !== key) differentSkill = true;
      remaining.splice(index, 1);
      return true;
    });
    if (!matches || remaining.some(important)) continue;
    // Never suggest a bargain price for a substantially better item.
    if (group.maxGrade && (!profile.grade || profile.grade > group.maxGrade)) continue;
    const conversion =
      group.currency === 'exalted' ? 1 : group.currency === 'divine' ? divine : undefined;
    if (!conversion || !Number.isFinite(conversion) || conversion <= 0) return;
    const magic = group.rarity === 'magic';
    const date = group.observed.slice(0, 10).split('-').reverse().join('.');
    if (differentBase || differentSkill) {
      // An implicit can strongly affect the crafting value. Discount an
      // unfamiliar base more than a change of skill on the same base.
      const weight = differentBase ? (differentSkill ? 0.4 : 0.55) : 0.8;
      if (!fallback || weight > fallback.weight)
        fallback = {
          price: group.median * conversion,
          weight,
          limit: 256,
          label: 'похожие основы T1 · ' + date,
          extrapolated: true,
        };
      continue;
    }
    return {
      price: group.median * conversion,
      weight: magic ? 0.95 : 0.85,
      limit: magic ? 10000 : 256,
      label: 'группа · ' + group.count + ' цен · ' + date,
    };
  }
  return fallback;
}
