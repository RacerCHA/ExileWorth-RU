import { knownTradeCategory } from './category';
import type { ParsedItem } from '@vaaluation/shared-types';
import { buildFilters, type SelectableFilter } from './query';
import type { StatIndex } from './stats';

export function applyMinimumPreset(
  filters: readonly SelectableFilter[],
  percent: number,
): SelectableFilter[] {
  if (![0, 5, 10, 20].includes(percent)) throw new Error('Unknown minimum preset');
  return filters.map((filter) =>
    filter.selected &&
    filter.value !== null &&
    !(filter.value === 0 && filter.key.startsWith('combined:')) &&
    !filter.exact &&
    !filter.key.startsWith('base:')
      ? {
          ...filter,
          min:
            Math.round((filter.value - (Math.abs(filter.value) * percent) / 100) * 100) /
            100,
          max: null,
        }
      : filter,
  );
}

export function matchingMinimumPreset(
  filters: readonly SelectableFilter[],
): number | null {
  const selected = filters.filter(
    (filter) =>
      filter.selected &&
      filter.value !== null &&
      !(filter.value === 0 && filter.key.startsWith('combined:')) &&
      !filter.exact &&
      !filter.key.startsWith('base:'),
  );
  if (!selected.length) return null;
  return (
    [0, 5, 10, 20].find((percent) =>
      selected.every(
        (filter) =>
          filter.min !== null &&
          Math.abs(
            filter.min -
              Math.round(
                (filter.value! - (Math.abs(filter.value!) * percent) / 100) * 100,
              ) /
                100,
          ) < 0.000001,
      ),
    ) ?? null
  );
}

// A roll to all attributes contributes three times its value. The trade
// site's "total to all Attributes" is a different stat and cannot substitute.
function addAttributeTotal(
  item: ParsedItem,
  stats: StatIndex,
  filters: SelectableFilter[],
) {
  if (item.kind !== 'equipment') return;
  const stat = stats.match({ text: '+1 total to Attributes', type: 'explicit' });
  if (stat?.id !== 'pseudo.pseudo_total_attributes') return;
  const totals = { Strength: 0, Dexterity: 0, Intelligence: 0 };
  const keys: string[] = [];
  for (const [index, mod] of item.modifiers.entries()) {
    const roll = mod.text.match(
      /^([+-]?\d+) to (all Attributes|(?:Strength|Dexterity|Intelligence)(?: and (?:Strength|Dexterity|Intelligence))?)$/i,
    );
    if (!roll) {
      if (
        /^[+-]?\d+ to (all Attributes|Strength|Dexterity|Intelligence)\b/i.test(mod.text)
      )
        return;
      continue;
    }
    const source = filters.find((row) => row.key.startsWith(index + ':'));
    if (!source) return;
    keys.push(source.key);
    for (const name of Object.keys(totals) as (keyof typeof totals)[]) {
      if (/^all /i.test(roll[2]!) || roll[2]!.toLowerCase().includes(name.toLowerCase()))
        totals[name] += Number(roll[1]);
    }
  }
  const { Strength, Dexterity, Intelligence } = totals;
  const total = Strength + Dexterity + Intelligence;
  if (total <= 0) return;
  filters.splice(0, 0, {
    key: 'combined:attributes',
    kind: 'stat',
    statId: stat.id,
    label: 'Total Attributes: ' + total,
    value: total,
    min: total,
    max: null,
    selected: false,
    weight: 50,
    combinedKeys: keys,
    tooltip:
      Strength +
      ' Strength + ' +
      Dexterity +
      ' Dexterity + ' +
      Intelligence +
      ' Intelligence. Match any mix instead of individual attribute minimums.',
  });
}

/** Offer editable resistance totals even on identified gear with no resistance rolls. */
export function buildPriceFilters(
  item: ParsedItem,
  stats: StatIndex,
): SelectableFilter[] {
  const filters: SelectableFilter[] = buildFilters(item, stats).map((filter) => ({
    ...filter,
    min: filter.min ?? filter.value,
  }));
  if (item.kind !== 'equipment') return filters;
  addAttributeTotal(item, stats, filters);
  const category = knownTradeCategory(stats.game, item.itemClass, item.baseType);
  const gear =
    item.identified && /^(accessory|armour|weapon|jewel)\./.test(category ?? '');
  const totals = { Fire: 0, Cold: 0, Lightning: 0, Chaos: 0 };
  const elementalKeys: string[] = [];
  const allKeys: string[] = [];
  for (const [index, modifier] of item.modifiers.entries()) {
    if (!/(?:Fire|Cold|Lightning|Elemental|Chaos).*Resistanc/i.test(modifier.text))
      continue;
    const match = modifier.text.match(
      /^([+-]?\d+(?:\.\d+)?)% to (all Elemental|(?:Fire|Cold|Lightning|Chaos)(?: and (?:Fire|Cold|Lightning|Chaos))?) Resistances?$/i,
    );
    // Never count conditional bonuses or replace only part of a hybrid roll.
    if (!match) return filters;
    const source = filters.find((filter) => filter.key.startsWith(index + ':'));
    if (!source) return filters;
    const group = match[2]!.toLowerCase();
    for (const element of Object.keys(totals) as (keyof typeof totals)[]) {
      if (
        (group === 'all elemental' && element !== 'Chaos') ||
        group.includes(element.toLowerCase())
      )
        totals[element] += Number(match[1]);
    }
    allKeys.push(source.key);
    if (!group.includes('chaos')) elementalKeys.push(source.key);
  }
  if (!gear && !allKeys.length) return filters;
  const elemental = totals.Fire + totals.Cold + totals.Lightning;
  const breakdown = `${totals.Fire}% fire + ${totals.Cold}% cold + ${totals.Lightning}% lightning`;
  const rows: SelectableFilter[] = [];
  function offer(
    key: string,
    name: string,
    text: string,
    value: number,
    keys: string[],
    tooltip: string,
  ) {
    const stat = stats.match({ text, type: 'explicit' });
    if (!stat?.id.startsWith('pseudo.')) return;
    rows.push({
      key,
      kind: 'stat',
      statId: stat.id,
      label: name + ': ' + value + '%',
      value,
      min: value,
      max: null,
      selected: false,
      weight: 50,
      combinedKeys: keys,
      tooltip,
    });
  }
  offer(
    'combined:resistance',
    'Total Resistances',
    '+1% total Resistance',
    elemental + totals.Chaos,
    allKeys,
    breakdown + ' + ' + totals.Chaos + '% chaos. Match any mix of all four resistances.',
  );
  offer(
    'combined:elemental-resistance',
    'Total Elemental Resistance',
    '+1% total Elemental Resistance',
    elemental,
    elementalKeys,
    breakdown + '. Match any mix of these three elements. Chaos is excluded.',
  );
  filters.splice(filters[0]?.key === 'combined:attributes' ? 1 : 0, 0, ...rows);
  return filters;
}
