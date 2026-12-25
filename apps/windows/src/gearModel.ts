import type { EquipmentItem } from '@vaaluation/shared-types';
import type { gearDemand } from './gearDemand';
import type { GearContext, GearProfile } from './gearValue';
import { adjustment, type LearningPeer } from './gearLearning';
import { bowCombination, groupPrior } from './gearGroups';

type Demand = ReturnType<typeof gearDemand>;
const usable = (n: number | undefined): n is number =>
  n !== undefined && Number.isFinite(n) && n > 0;
const unit = (value: number) => Math.max(0, Math.min(1, value));
const topSkillBase = (profile: GearProfile, demand: Demand) =>
  profile.rarity === 'magic' &&
  !profile.flags &&
  demand.slot === 'amulet' &&
  demand.features.some(
    (f) => f.explicit && f.key === 'skill' && f.tier === 1 && f.quality >= 0.9,
  );

// Utility is a percentage, but item prices are not capped at 100 usefulness
// points. Keep a second, build-independent scale for price and for comparing
// cached items. All thresholds below are priors, never evidence of a sale.
export function priceGrade(profile: GearProfile, demand: Demand) {
  const { baseScore, slot } = demand;
  if (profile.rarity === 'normal') return baseScore;
  // gearDemand has already collapsed multi-line groups. A rune or an
  // implicit is useful, but it does not fill a prefix or suffix.
  const rolls = demand.features.filter((f) => f.explicit);
  const accessory = ['ring', 'amulet', 'belt'].includes(slot);
  const boots = slot === 'boots';
  const jewelleryDefence = (key: string) =>
    accessory && (key === 'armour' || key === 'evasion');
  let score = baseScore;
  let elite = 0;
  let strong = 0;
  let core = 0;
  let movement = 0,
    health = 0;
  const resistances: number[] = [];
  for (const f of rolls) {
    // Weak affixes can add up to lots of utility points without making an
    // item competitive. Avoid pricing a supporting stat as a defining roll.
    const strength = Math.min(f.strength, 1);
    const relevance = jewelleryDefence(f.key) ? 0.4 : 1;
    const quality = Math.min(f.quality, strength) * relevance;
    score -= 13 * strength * (1 - relevance * (0.45 + 0.55 * unit(quality / 0.85)));
    if (boots && f.key === 'speed') {
      // This roll is already a defining part of a boot's utility, both
      // directly and in combination with defence. Do not reward it again.
      movement = quality;
      continue;
    }
    if (f.key === 'life' || f.key === 'shield') health = Math.max(health, quality);
    if (f.key === 'res' || f.key === 'chaosRes') resistances.push(quality);
    const top = unit((quality - 0.75) / 0.25);
    elite += top;
    strong += unit((quality - 0.45) / 0.4);
    if (
      f.key === 'skill' ||
      f.key === 'spirit' ||
      (f.key === 'projectile' && f.strength > 1)
    )
      core = Math.max(core, top);
  }

  // Distinguish a single top roll from several independent high rolls.
  // Keep the opportunity premium for open sides small and only unlock it
  // when the usable rolls make this a plausible crafting base.
  score += 5 * Math.max(0, elite - (boots ? 3 : 1)) + core * (3 + 6 * unit(strong - 1));
  if (profile.occupied && !profile.flags) {
    const cap = profile.rarity === 'magic' ? 1 : 3;
    const open = profile.occupied.filter((count) => count < cap).length;
    score += open * 3 * unit(strong - 0.5);
  }

  // On an attack weapon the final damage matters more than a flattering
  // percentage on a weak base. Never interpret missing DPS as zero DPS.
  const physical = profile.totals[4]!,
    total = profile.totals[5]!;
  if (physical || total) {
    const output = Math.max(physical / 600, total / 800);
    const damage = 14 * Math.max(-1, Math.min(1.5, (output - 0.65) / 0.65));
    // Fast bows with skill levels can scale damage outside the weapon.
    // Soften the low-DPS penalty only with all three affixes present.
    const blend = bowCombination(profile);
    score += damage - Math.min(0, damage) * blend * 0.6;
    score += blend * 16 * unit((95 - score) / 25);
  }
  if (boots) {
    // Neither speed on its own nor weak movement with otherwise decent
    // rolls qualifies a pair for the premium end of this slot. A craftable
    // open prefix has some value when speed has not yet been rolled.
    const open =
      !movement && !profile.flags && profile.occupied && profile.occupied[0] < 3;
    const mobility = open ? 0.5 : unit((movement - 0.45) / 0.55);
    const ready = mobility * unit((strong - 0.5) / 2);
    score -= (1 - ready) * Math.min(24, Math.max(0, score - 15) * 0.9);
  }
  // Life, a single elemental resistance and ordinary movement speed
  // are common entry-level defences. Several weak utility rolls do not
  // make this a premium item. Leave genuinely strong packages alone.
  if (
    (boots || slot === 'ring') &&
    profile.rarity === 'rare' &&
    !profile.flags &&
    resistances.length === 1 &&
    profile.stats.some((s) => s[2] === 'elemental') &&
    rolls.some((f) => f.key === 'life') &&
    !demand.features.some((f) => f.key === 'chaosRes') &&
    profile.stats.filter((s) => s[2] === 'premium').length <= (movement ? 1 : 0)
  ) {
    let support = 0;
    for (const f of rolls) {
      if (f.key === 'life' || f.key === 'res') continue;
      if (f.key === 'speed') {
        support += unit((movement - 0.87) / 0.13);
        continue;
      }
      if (f.key === 'skill' || f.key === 'spirit' || f.tier === 1) support++;
      else support += unit((f.quality - 0.7) / 0.3);
    }
    const discount = (boots ? 0.65 : 0.45) * (1 - unit(support));
    score -= discount * Math.max(0, score - 15);
  }
  if (slot === 'gloves') {
    // Attack speed and attributes can occur together on inexpensive
    // gloves. What makes them stand out is additional damage or utility.
    const attack = rolls.find((f) => f.key === 'attack');
    if (attack) {
      const support = rolls
        .filter((f) => !['attribute', 'life', 'attack'].includes(f.key))
        .reduce((sum, f) => sum + unit((f.quality - 0.45) / 0.4), 0);
      const ready = Math.max(unit((elite - 2) / 2), unit(support / 2));
      score -= (1 - ready) * Math.min(20, Math.max(0, score - 15) * 0.75);
    }
  }
  const skill = rolls.find((f) => f.key === 'skill');
  if (skill && accessory) {
    // Levels on an amulet can carry most of the price even when there
    // are few other rolls. Count only the best level/spirit pair.
    const spirit = rolls.find((f) => f.key === 'spirit');
    if (spirit)
      score += 24 * Math.min(1, skill.quality, spirit.quality) * unit((100 - score) / 20);
    if (profile.rarity === 'magic' && skill.tier === 1 && !profile.flags) {
      const maturity = unit((profile.level - 70) / 12);
      score += 36 * maturity * unit(skill.quality);
      // A high-level T1 skill amulet can be valuable for crafting with
      // just one suffix, even when no recent survey covers its skill.
      if (topSkillBase(profile, demand)) score = Math.max(score, 80 * maturity);
    }
  }
  if (accessory && resistances.length >= 2) {
    // Top life/ES and two high resistances consume independent affixes.
    // Price this defensive package once, tapering to zero as the overall
    // upper-tail bonus becomes dominant. No specific element is required.
    const [first, second] = resistances.sort((a, b) => b - a);
    const synergy = unit((health - 0.8) / 0.2) * unit((first! + second! - 1.4) / 0.5);
    score += 18 * synergy * unit((100 - score) / 20);
  }
  return Math.round(Math.max(0, Math.min(140, score)) * 100) / 100;
}

function interpolate(a: number, b: number, t: number) {
  return a * (b / a) ** t;
}

export function priceScale(chaos: number, divine: number) {
  const basic = Math.min(1, chaos);
  return (score: number) =>
    score < 15
      ? interpolate(basic / 4, basic, score / 15)
      : score < 42
        ? interpolate(basic, chaos, (score - 15) / 27)
        : score < 80
          ? interpolate(chaos, divine, (score - 42) / 38)
          : score < 100
            ? interpolate(divine, divine * 8, (score - 80) / 20)
            : divine * 8 * 2 ** ((score - 100) / 10);
}

export type ModelAnchor = {
  price: number;
  weight: number;
  limit: number;
  label?: string;
  extrapolated?: boolean;
};

/** A deliberately broad, low-confidence guide. Currency rates only set
 * the scale in this league. No listing count or probability is implied. */
export function gearModel(
  item: EquipmentItem,
  profile: GearProfile,
  demand: Demand,
  context: GearContext,
  league: string,
  anchor?: ModelAnchor,
  learners: LearningPeer[] = [],
) {
  if (
    item.rarity === 'unique' ||
    item.mirrored ||
    item.sanctified ||
    item.twiceCorrupted ||
    item.desecrated ||
    item.fractured ||
    (item.rarity === 'normal' ? !profile.level : !demand.score || !demand.reasons)
  )
    return;
  let chaos = context.rate('chaos');
  let divine = context.rate('divine');
  let date = '';
  if ((!usable(chaos) || !usable(divine)) && context.snapshot) {
    const { snapshot } = context;
    chaos = snapshot.chaos;
    divine = snapshot.divine;
    date =
      ' · курсы ' +
      new Date(snapshot.at).toISOString().slice(0, 10).split('-').reverse().join('.');
  }
  if (!usable(chaos) || !usable(divine) || divine <= chaos) return;

  // Hold the neutral scale and the decision about sparse asks constant
  // when measuring the effect of this league's archetype.
  const midpoint = priceScale(chaos, divine);
  const grade = profile.grade ?? priceGrade(profile, demand);
  // The preset belongs to the model. At cold start use the same dated
  // rate as the scale above, never reprice a user's listings with it.
  let neutral = midpoint(grade);
  const prior = groupPrior(
    profile,
    league,
    context.now ?? Date.now(),
    divine,
    chaos,
    topSkillBase(profile, demand),
    neutral,
  );
  let center = midpoint(grade + demand.score - demand.baseScore);
  const anchored = [anchor, prior].find(
    (candidate) =>
      candidate &&
      usable(candidate.price) &&
      candidate.price >= neutral / candidate.limit &&
      candidate.price <= neutral * candidate.limit,
  );
  const learned =
    anchored || context.exactOnly
      ? undefined
      : adjustment(
          profile,
          league,
          context.now ?? Date.now(),
          midpoint,
          learners,
          context.calibration,
        );
  if (learned) {
    neutral *= learned.multiplier;
    center *= learned.multiplier;
  }
  if (anchored) {
    neutral = interpolate(neutral, anchored.price, anchored.weight);
    center = interpolate(center, anchored.price, anchored.weight);
  }
  const buildBonusPct = Math.round(100 * (center / neutral - 1));
  // Round the endpoints to two significant digits, avoiding spurious
  // hundredths on an estimate based on a handful of item attributes.
  const spread = anchored && !anchored.extrapolated ? 2 : 3;
  const low = Number((center / spread).toPrecision(2));
  const high = Number((center * spread).toPrecision(2));
  if (!usable(low) || !usable(high) || high <= low) return;
  const label = anchored
    ? (anchored.label ?? 'свойства и близкие цены')
    : (learned?.label ??
      (item.rarity === 'normal' ? 'уровень и качество базы' : 'свойства и спрос'));
  return {
    basis: 'model' as const,
    confidence: 'low' as const,
    low,
    high,
    suggested: Number(center.toPrecision(2)),
    source: 'Модель · ' + label + date,
    ...(buildBonusPct > 0 ? { buildBonusPct } : {}),
  };
}
