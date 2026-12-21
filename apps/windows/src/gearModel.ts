import type { EquipmentItem } from '@vaaluation/shared-types';
import type { gearDemand } from './gearDemand';
import type { GearContext, GearProfile } from './gearValue';

type Demand = ReturnType<typeof gearDemand>;
const usable = (n: number | undefined): n is number =>
  n !== undefined && Number.isFinite(n) && n > 0;

// Future craft opportunities concern price, not how helpful the item is
// to the build right now. Unlock them using only the neutral item score.
function potential(item: EquipmentItem, profile: GearProfile, demand: Demand) {
  if (!profile.occupied || profile.flags || demand.baseScore < 22) return 0;
  if (item.rarity === 'magic') return Math.min(5, Math.max(0, profile.level - 75) / 2);
  if (item.rarity !== 'rare') return 0;
  const [prefixes, suffixes] = profile.occupied;
  const strong = demand.features.filter((f) => f.strength >= 0.45);
  const defences = strong.some((f) => f.key === 'life' || f.key === 'shield');
  const resists = new Set(
    strong.filter((f) => f.key === 'res' || f.key === 'chaosRes').map((f) => f.group),
  );
  return (
    (prefixes < 3 ? 3 : 0) +
    (suffixes < 3 ? 3 : 0) +
    (suffixes < 3 && defences && resists.size >= 2 ? 6 : 0)
  );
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

  // Hold the neutral scale and the decision about sparse asks constant
  // when measuring the effect of this league's archetype.
  const room = potential(item, profile, demand);
  const basic = Math.min(1, chaos);
  const midpoint = (value: number) => {
    const score = Math.min(100, value + room);
    return score < 15
      ? interpolate(basic / 4, basic, score / 15)
      : score < 42
        ? interpolate(basic, chaos, (score - 15) / 27)
        : score < 80
          ? interpolate(chaos, divine, (score - 42) / 38)
          : interpolate(divine, divine * 8, (score - 80) / 20);
  };
  let neutral = midpoint(demand.baseScore);
  let center = midpoint(demand.score);
  const anchored = usable(anchor) && anchor >= neutral / 6 && anchor <= neutral * 6;
  if (anchored) {
    neutral = interpolate(neutral, anchor, 0.5);
    center = interpolate(center, anchor, 0.5);
  }
  const buildBonusPct = Math.round(100 * (center / neutral - 1));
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
    ...(buildBonusPct > 0 ? { buildBonusPct } : {}),
  };
}
