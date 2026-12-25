import { projectedItem, type CraftPlan } from './craft';
import type { CraftPricing, CraftView } from './craftMarket';

// This read-only comparison never feeds the recommendation or the next
// committed step. All values use exalted orbs and the remaining plan only.
export interface PriceBand {
  low: number;
  price: number;
  high: number;
}

export interface CraftProjection {
  basis: 'model' | 'similar' | 'history' | 'trade';
  uncertain: boolean;
  before: PriceBand;
  success: PriceBand;
  missChance: number;
  breakEven?: number;
  netLow?: number;
  netHigh?: number;
  paths: {
    step: number;
    orb: string;
    rarity: 'rare' | 'magic';
    probability: number;
    spent: number | null;
    success: PriceBand;
  }[];
}

function band(
  low?: number | null,
  high?: number | null,
  price?: number | null,
): PriceBand | undefined {
  if (low == null || high == null || low <= 0 || high < low || !Number.isFinite(high))
    return;
  if (price == null || !(price >= low && price <= high)) return;
  return { low, high, price };
}

/**
 * Price the item conditional on a successful roll. A magic and a rare
 * outcome may have completely different asking prices. Weigh each by
 * first-hit probability, never by its cumulative chance of success.
 */
export function projectCraft(
  plan: CraftPlan,
  report: CraftView,
  local: boolean,
  preview?: CraftPricing['value'],
): CraftProjection | undefined {
  if (!report.steps?.length || report.reasonCode === 'already_valuable') return;
  const chance = report.chance;
  if (chance == null || !(chance > 0 && chance <= 1)) return;
  const paths: CraftProjection['paths'] = [];
  let previous = 0,
    spent: number | null = 0;
  let model = false;
  const outcomes = new Set<'rare' | 'magic'>();
  const stages = [];
  for (const [i, step] of report.steps.entries()) {
    if (!(step.chance >= previous && step.chance <= 1)) return;
    spent =
      spent == null || !step.cost || step.cost < 0 || !Number.isFinite(step.cost)
        ? null
        : spent + step.cost;
    const probability = step.chance - previous;
    previous = step.chance;
    if (probability <= 0) continue;
    const rarity =
      step.id === 'transmute' || step.id === 'aug'
        ? ('magic' as const)
        : ('rare' as const);
    outcomes.add(rarity);
    stages.push({ step: i + 1, orb: step.id, rarity, probability, spent });
  }
  if (Math.abs(previous - chance) > 1e-8 || !stages.length) return;

  // The strict comparison puts the current item first, then rare and
  // magic hits. A partial set must never be treated as a full comparison.
  const market = report.market;
  const strict =
    market &&
    market.length === outcomes.size + 1 &&
    market.every(
      (row) => (local || row.count >= 3) && band(row.min, row.max, row.median),
    );
  if (!strict && (!local || !preview)) return;
  function quote(index: number, rarity?: 'rare' | 'magic') {
    if (strict) {
      const row = market![index]!;
      return band(row.min, row.max, row.median);
    }
    const value = preview!(rarity ? projectedItem(plan, rarity) : plan.item);
    if (!value || (value.basis !== 'model' && value.basis !== 'listings')) return;
    if (value.basis === 'model') model = true;
    return band(value.low, value.high, value.suggested);
  }
  const before = quote(0);
  if (!before) return;
  const success: PriceBand = { low: 0, price: 0, high: 0 };
  for (const rarity of ['rare', 'magic'] as const) {
    if (!outcomes.has(rarity)) continue;
    const hit = quote(rarity === 'magic' && outcomes.has('rare') ? 2 : 1, rarity);
    if (!hit) return;
    for (const stage of stages) {
      if (stage.rarity !== rarity) continue;
      paths.push({ ...stage, success: hit });
      const weight = stage.probability / chance;
      success.low += weight * hit.low;
      success.price += weight * hit.price;
      success.high += weight * hit.high;
    }
  }
  const expected = report.expected;
  return {
    basis: strict ? (local ? 'history' : 'trade') : model ? 'model' : 'similar',
    uncertain: !strict || report.verdict === 'unknown',
    before,
    success,
    missChance: 1 - chance,
    paths: paths.sort((a, b) => a.step - b.step),
    ...(spent != null &&
    expected != null &&
    expected > 0 &&
    Number.isFinite(expected / chance)
      ? {
          breakEven: before.price + expected / chance,
          netLow: chance * (success.low - before.high) - expected,
          netHigh: chance * (success.high - before.low) - expected,
        }
      : {}),
  };
}
