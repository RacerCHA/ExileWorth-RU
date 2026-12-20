import { describe, expect, it } from 'vitest';
import {
  applyMinimumPreset,
  matchingMinimumPreset,
  buildPriceFilters,
} from '../src/priceFilters';
import { parseItemText } from '@vaaluation/item-parser';
import { StatIndex, buildQuery, type SelectableFilter } from '../src';

const row = (key: string, value: number, selected = true): SelectableFilter => ({
  key,
  label: key,
  value,
  min: value,
  max: null,
  kind: 'stat',
  statId: key,
  weight: 1,
  selected,
});
describe('shared editable price filters', () => {
  it('presets use the original roll, only affect checked filters, and reset exactly', () => {
    const original = [
      row('life', 80),
      row('speed', 1.25),
      row('off', 100, false),
      row('penalty', -20),
    ];
    const first = applyMinimumPreset(original, 10);
    expect(first.map((filter) => filter.min)).toEqual([72, 1.13, 100, -22]);
    expect(applyMinimumPreset(first, 20).map((filter) => filter.min)).toEqual([
      64, 1, 100, -24,
    ]);
    expect(applyMinimumPreset(first, 0)).toEqual(original);
    expect(matchingMinimumPreset(first)).toBe(10);
    expect(matchingMinimumPreset([{ ...first[0]!, min: 71 }])).toBeNull();
  });

  it.each(['poe1', 'poe2'] as const)(
    'keeps elemental and Chaos minimums independent in %s',
    (game) => {
      const stats = new StatIndex(
        [
          {
            label: 'Explicit',
            entries: [
              '+# to Strength',
              '+#% to all Elemental Resistances',
              '+#% to Chaos Resistance',
            ].map((text, i) => ({ text, id: 'explicit.' + i, type: 'explicit' })),
          },
          {
            label: 'Pseudo',
            entries: [
              {
                text: '+# total to Attributes',
                id: 'pseudo.pseudo_total_attributes',
                type: 'pseudo',
              },
              {
                text: '+#% total Resistance',
                id: 'pseudo.pseudo_total_resistance',
                type: 'pseudo',
              },
              {
                text: '+#% total Elemental Resistance',
                id: 'pseudo.pseudo_total_elemental_resistance',
                type: 'pseudo',
              },
            ],
          },
        ],
        { game },
      );
      function pendant(extra = '') {
        const parsed = parseItemText(
          'Item Class: Amulets\nRarity: Rare\nEagle Pendant\nAmber Amulet\n--------\nItem Level: 79\n--------\n+15 to Strength' +
            extra,
        );
        if (!parsed.ok) throw new Error(parsed.message);
        return parsed.item;
      }
      const item = pendant();
      const rows = buildPriceFilters(item, stats);
      expect(rows.slice(0, 2).map((r) => [r.label, r.selected])).toEqual([
        ['Total Attributes: 15', false],
        ['Total Elemental Resistance: 0%', false],
      ]);
      const edited = rows.map((r, i) => ({
        ...r,
        selected: i === 1,
        min: 45,
      }));
      expect(
        buildQuery(item, applyMinimumPreset(edited, 10), { game }).query.stats[0]
          ?.filters,
      ).toEqual([{ id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 45 } }]);
      const rolled = pendant(
        '\n+10% to all Elemental Resistances\n+14% to Chaos Resistance',
      );
      const totals = buildPriceFilters(rolled, stats);
      expect(totals.some((r) => r.statId === 'pseudo.pseudo_total_resistance')).toBe(
        false,
      );
      expect(totals[1]).toMatchObject({
        value: 30,
        tooltip: '10% fire + 10% cold + 10% lightning',
      });
      const selected = totals.map((r) => ({
        ...r,
        selected: r.statId === 'explicit.2' || r.key === 'combined:elemental-resistance',
      }));
      expect(buildQuery(rolled, selected, { game }).query.stats[0]?.filters).toEqual([
        { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 30 } },
        { id: 'explicit.2', value: { min: 14 } },
      ]);
    },
  );
});
