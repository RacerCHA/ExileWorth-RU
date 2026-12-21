import type { ParsedItem } from '@vaaluation/shared-types';
import { applyMinimumPreset } from '@vaaluation/trade-client';
import type { WindowsFilter } from './filters';
import { affixTiers } from './affixTiers';

export interface PriceOptions {
  normal?: string;
  magic?: string;
  rare?: string;
  unique?: string;
  tier?: number;
  tierSide?: string;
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
    return {
      rows,
      strict: false,
      missingTiers: false,
      tierFallback: false,
      tierEmpty: false,
      tierInferred: false,
    };
  const mode = options[item.rarity];
  const byTier = mode === 'atLeast' || mode === 'atMost';
  const strict = mode === 'all' || byTier;
  const tier = options.tier ?? 5;
  const side =
    options.tierSide === 'prefix' || options.tierSide === 'suffix'
      ? options.tierSide
      : 'both';
  const affixes = affixTiers(item);
  let missingTiers = false;
  let tierInferred = false;
  let known = 0;
  let selectedCount = 0;
  const chosen = rows.map((row) => {
    if (row.choices || row.key.startsWith('base:')) return row;
    // A combined estimate replaces the individual rolls. Enabling both
    // would cause the query builder to silently drop the individual rolls.
    if (row.key.startsWith('combined:'))
      return strict ? { ...row, selected: false } : row;
    if (row.key.startsWith('property:'))
      return strict ? { ...row, selected: mode === 'all', min: row.value } : row;
    const index = /^(\d+):/.exec(row.key)?.[1];
    if (index === undefined) return row;
    const info = affixes[Number(index)];
    let selected = mode === 'all';
    if (info) {
      const actual = info.tier;
      const sideMatches = side === 'both' || side === info.side;
      const kind =
        info.side === 'prefix'
          ? 'Префикс'
          : info.side === 'suffix'
            ? 'Суффикс'
            : 'Свойство';
      if (actual !== undefined) {
        const source = info.inferred
          ? 'по базе и диапазону значений'
          : 'из описания предмета';
        const marker = (info.inferred ? '≈T' : 'T') + actual;
        row = {
          ...row,
          label: marker + ' · ' + row.label,
          tooltip: [kind + ' · ' + marker + ' · ' + source, row.label, row.tooltip]
            .filter(Boolean)
            .join('\n'),
        };
        if (info.inferred) tierInferred = true;
        if (byTier && sideMatches) {
          known++;
          // PoE 2's best affixes are T1. The setting names refer to the number.
          selected = mode === 'atMost' ? actual <= tier : actual >= tier;
          if (selected) selectedCount++;
        }
      } else if (byTier) {
        row = {
          ...row,
          label: 'T? · ' + row.label,
          tooltip: kind + ' · тир не определён\n' + row.label,
        };
      }
      if (
        byTier &&
        ((sideMatches && actual === undefined) ||
          (side !== 'both' && info.side === 'unknown'))
      )
        missingTiers = true;
    }
    return strict ? { ...row, selected, min: row.value } : row;
  });
  const margin = options.tolerance;
  return {
    rows:
      margin && [5, 10, 20].includes(margin)
        ? applyMinimumPreset(chosen, margin)
        : chosen,
    strict,
    missingTiers,
    tierInferred,
    tierFallback: byTier && known === 0 && missingTiers,
    tierEmpty: byTier && selectedCount === 0,
  };
}
