import { it, expect } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { buildFilters, buildQuery, StatIndex, relaxWeakest } from '../src';
it.each(['poe1', 'poe2'] as const)(
  'keeps global glove speed and local weapon speed in %s',
  (game) => {
    const stats = new StatIndex(
      [
        {
          label: 'Explicit',
          entries: [
            {
              id: 'explicit.stat_210067635',
              text: '#% increased Attack Speed (Local)',
              type: 'explicit',
            },
            {
              id: 'explicit.stat_681332047',
              text: '#% increased Attack Speed',
              type: 'explicit',
            },
            {
              id: 'explicit.es',
              text: '#% increased Energy Shield (Local)',
              type: 'explicit',
            },
            { id: 'explicit.life', text: '+# to maximum Life', type: 'explicit' },
          ],
        },
      ],
      { game },
    );
    const parsed = parseItemText(`Item Class: Gloves
Rarity: Rare
Armageddon Mitts
Grim Gloves
--------
Energy Shield: 80 (augmented)
--------
Requirements:
Level: 65
Int: 80
--------
Item Level: 80
--------
78% increased Energy Shield
+125 to maximum Life
16% increased Attack Speed
+13 to Intelligence
+28% to Fire Resistance`);
    if (!parsed.ok || parsed.item.kind !== 'equipment')
      throw new Error('Expected gloves');
    const filters = buildFilters(parsed.item, stats);
    expect(filters.find((f) => f.label === '78% increased Energy Shield')?.statId).toBe(
      'explicit.es',
    );
    for (const applied of [filters, relaxWeakest(filters) ?? filters]) {
      const { query } = buildQuery(parsed.item, applied, { game });
      expect(query.stats[0]?.filters).toContainEqual({
        id: 'explicit.stat_681332047',
        value: { min: 16 },
      });
      expect(query.filters).toMatchObject({
        type_filters: { filters: { category: { option: 'armour.gloves' } } },
      });
    }
    for (const [itemClass, expected] of [
      ['Bows', '210067635'],
      ['Quivers', '681332047'],
      ['Rings', '681332047'],
    ] as const) {
      const rows = buildFilters({ ...parsed.item, itemClass }, stats);
      expect(rows.find((f) => f.label === '16% increased Attack Speed')?.statId).toBe(
        'explicit.stat_' + expected,
      );
    }
  },
);
