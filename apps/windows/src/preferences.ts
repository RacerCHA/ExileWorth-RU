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
    return { rows, strict: false, missingTiers: false };
  const mode = options[item.rarity];
  const byTier = mode === 'atLeast' || mode === 'atMost';
  const strict = mode === 'all' || byTier;
  const tier = options.tier ?? 1;
  let missingTiers = false;
  const chosen = strict
    ? rows.map((row) => {
        if (row.choices) return row;
        const match = /^(\d+):/.exec(row.key);
        if (!match) {
          // Combined estimates are alternatives to the individual rolls.
          if (row.key.startsWith('combined:')) return { ...row, selected: false };
          if (!row.key.startsWith('property:')) return row;
          return { ...row, selected: !byTier, min: row.value };
        }
        const mod = item.modifiers[Number(match[1])];
        const actual = mod?.annotation?.tier;
        if (
          byTier &&
          actual === undefined &&
          (mod?.type === 'explicit' || mod?.type === 'fractured')
        )
          missingTiers = true;
        const selected =
          !byTier ||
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
  };
}
