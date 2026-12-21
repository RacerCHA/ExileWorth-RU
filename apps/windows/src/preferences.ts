import type { ParsedItem } from '@vaaluation/shared-types';
import { applyMinimumPreset } from '@vaaluation/trade-client';
import type { WindowsFilter } from './filters';

export interface PriceOptions {
  normal?: string;
  magic?: string;
  rare?: string;
  unique?: string;
  tier?: number;
  tolerance?: number;
  goal?: string;
  budget?: number;
  threshold?: number;
  topTiers?: number;
  maxSteps?: number;
  minChance?: number;
}

/** Only initialise filters here. Requeries carry the user's actual selections. */
export function pricePreset(
  item: ParsedItem,
  rows: WindowsFilter[],
  options?: PriceOptions,
) {
  if (item.kind !== 'equipment' || !options)
    return { rows, strict: false, missingTiers: false, tierFallback: false };
  const mode = options[item.rarity];
  const byTier = mode === 'atLeast' || mode === 'atMost';
  const strict = mode === 'all' || byTier;
  const tier = options.tier ?? 5;
  const modifier = (row: WindowsFilter) => {
    const index = /^(\d+):/.exec(row.key)?.[1];
    return index === undefined ? undefined : item.modifiers[Number(index)];
  };
  // Ctrl+C and some item types provide no tiers. Keep real filters active and
  // report the fallback, but never override a known tier below/above the cutoff.
  const tierFallback =
    byTier &&
    rows.some((row) => row.key.startsWith('property:') || modifier(row)) &&
    !rows.some((row) => modifier(row)?.annotation?.tier !== undefined);
  const all = mode === 'all' || tierFallback;
  let missingTiers = tierFallback;
  const chosen = strict
    ? rows.map((row) => {
        if (row.choices || row.key.startsWith('base:')) return row;
        // A combined estimate replaces the individual rolls. Enabling both
        // would cause the query builder to silently drop the individual rolls.
        if (row.key.startsWith('combined:')) return { ...row, selected: false };
        if (row.key.startsWith('property:'))
          return { ...row, selected: all, min: row.value };
        const mod = modifier(row);
        if (!mod) return row;
        const actual = mod.annotation?.tier;
        if (
          byTier &&
          actual === undefined &&
          (mod.type === 'explicit' || mod.type === 'fractured')
        )
          missingTiers = true;
        const selected =
          all ||
          (actual !== undefined &&
            (mode === 'atLeast' ? actual >= tier : actual <= tier));
        return { ...row, selected, min: row.value };
      })
    : rows;
  const margin = options.tolerance;
  return {
    rows:
      margin && [5, 10, 20].includes(margin)
        ? applyMinimumPreset(chosen, margin)
        : chosen,
    strict,
    missingTiers,
    tierFallback,
  };
}
