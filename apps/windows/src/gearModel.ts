import type { EquipmentItem } from '@vaaluation/shared-types';
import type { gearDemand } from './gearDemand';
import type { GearContext, GearProfile } from './gearValue';

type Demand = ReturnType<typeof gearDemand>;
const usable = (n: number | undefined): n is number =>
  n !== undefined && Number.isFinite(n) && n > 0;

// Heuristic scale, not a regression on sales. A useful combination with
// room for improvement should outscore isolated low tiers. Do not assign
// open slots from line counts when a hybrid might occupy two lines.
function strength(item: EquipmentItem, profile: GearProfile, demand: Demand) {
  const { level, sockets, occupied, quality = 0 } = profile;
  const levelBonus = Math.min(10, Math.max(0, level - 75));
  const socketsBonus = Math.min(3, sockets) * 2;
  if (item.rarity === 'normal')
    return (
      3 +
      levelBonus +
      socketsBonus +
      Math.min(quality, 20) / 5 +
      Math.min(5, demand.score / 3)
    );

  let score = demand.score;
  const strong = new Set(
    demand.features
      .filter((f) => f.strength >= 0.65 && f.tier > 0 && f.tier <= 2)
      .map((f) => f.group),
  );
  score += Math.min(strong.size, 3) * 2;
  const good = demand.features.filter((f) => f.strength >= 0.45);
  const resists = good.filter((f) => f.key === 'res' || f.key === 'chaosRes');
  // Surplus resistances matter most on a defensive piece that still
  // leaves a suffix for a build's missing stat. Keep the bonus modest.
  const defensive = good.some((f) => f.key === 'life' || f.key === 'shield');
  if (
    demand.slot === 'boots' &&
    good.some((f) => f.key === 'speed') &&
    (defensive || resists.length)
  )
    score += 4;
  if (occupied && !profile.flags && demand.score >= 22) {
    const [prefixes, suffixes] = occupied;
    if (item.rarity === 'rare') {
      if (prefixes < 3) score += 3;
      if (suffixes < 3) score += 3;
      if (suffixes < 3 && defensive && resists.length >= 2) score += 6;
    } else score += levelBonus * 0.5;
  }
  if (item.rarity === 'magic') score *= 0.85;
  if (level && level < 65) score *= 0.55 + 0.45 * (level / 65);
  return Math.min(100, score + socketsBonus);
}

function interpolate(a: number, b: number, t: number) {
  return a * (b / a) ** t;
}

/** A deliberately broad, low-confidence guide. Currency rates only set
 * the scale in this league. No listing count or probability is implied. */
export function gearModel(
  item: EquipmentItem,
  profile: GearProfile,
  demand: Demand,
  context: GearContext,
  anchor?: number,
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

  const score = strength(item, profile, demand);
  // Continuous scale. The points are policy choices for a first estimate,
  // not observed quantiles or a claim that a crafted item will sell.
  const basic = Math.min(1, chaos);
  let center =
    score < 15
      ? interpolate(basic / 4, basic, score / 15)
      : score < 42
        ? interpolate(basic, chaos, (score - 15) / 27)
        : score < 80
          ? interpolate(chaos, divine, (score - 42) / 38)
          : interpolate(divine, divine * 8, (score - 80) / 20);
  const anchored = usable(anchor) && anchor >= center / 6 && anchor <= center * 6;
  if (anchored) center = interpolate(center, anchor, 0.5);
  // Round the endpoints to two significant digits, avoiding spurious
  // hundredths on an estimate based on a handful of item attributes.
  const spread = anchored ? 2 : 3;
  const low = Number((center / spread).toPrecision(2));
  const high = Number((center * spread).toPrecision(2));
  if (!usable(low) || !usable(high) || high <= low) return;
  const label =
    item.rarity === 'normal'
      ? 'уровень и качество базы'
      : anchored
        ? 'свойства и близкие цены'
        : 'свойства и спрос';
  return {
    basis: 'model' as const,
    confidence: 'low' as const,
    low,
    high,
    source: 'Модель · ' + label + date,
  };
}
