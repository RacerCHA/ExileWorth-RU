import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import {
  StatIndex,
  buildPriceFilters,
  buildQuery,
  setFilterChoice,
  type SelectableFilter,
} from '../src';

const heart =
  'Item Class: Jewels\nRarity: Unique\nHeart of the Well\nDiamond\n--------\nItem Level: 82\n--------\nUnidentified';
function editor(text = heart, game: 'poe1' | 'poe2' = 'poe2') {
  const parsed = parseItemText(text);
  if (!parsed.ok) throw new Error(parsed.message);
  const { item } = parsed;
  let rows = buildPriceFilters(
    item,
    new StatIndex(
      [
        {
          label: 'Explicit',
          entries: [{ id: 'explicit.life', text: '# to maximum Life', type: 'explicit' }],
        },
      ],
      { game },
    ),
  );
  return {
    rows: () => rows,
    query: () => buildQuery(item, rows, { game }).query,
    choose(id: string, value: string) {
      rows = setFilterChoice(rows, 'base:' + id, value);
    },
    bound(id: string, min: number) {
      rows = rows.map((row: SelectableFilter) =>
        row.key === 'base:' + id ? { ...row, selected: true, min } : row,
      );
    },
  };
}

describe('editable item conditions', () => {
  it.each([
    'identified',
    'corrupted',
    'mirrored',
    'sanctified',
    'twice_corrupted',
    'fractured_item',
    'veiled',
    'desecrated',
    'mutated',
    'crafted',
    'foreseeing',
  ])('sends both values and omits Any for %s', (id) => {
    const e = editor();
    for (const value of ['true', 'false', 'any']) {
      e.choose(id, value);
      const flags = e.query().filters?.misc_filters;
      if (value === 'any') expect(flags).not.toHaveProperty('filters.' + id);
      else expect(flags).toHaveProperty('filters.' + id + '.option', value);
    }
  });
  it('retains a named unidentified unique until the player changes its rarity', () => {
    const e = editor();
    expect(e.query()).toMatchObject({
      name: 'Heart of the Well',
      type: 'Diamond',
      filters: { misc_filters: { filters: { identified: { option: 'false' } } } },
    });
    e.choose('rarity', 'magic');
    expect(e.query().name).toBeUndefined();
    expect(e.query().filters?.type_filters).toEqual({
      filters: { rarity: { option: 'magic' } },
    });
    e.choose('rarity', 'any');
    expect(e.query().filters?.type_filters).toBeUndefined();
    expect(e.query().type).toBe('Diamond');
  });
  it('removes hidden rolls and prevents contradictory corruption options', () => {
    const e = editor(heart.replace('Unidentified', '+70 to maximum Life'));
    expect(e.query().stats[0]?.filters).toHaveLength(1);
    e.choose('identified', 'false');
    expect(e.query().stats[0]?.filters).toHaveLength(0);
    e.choose('twice_corrupted', 'true');
    expect(e.query().filters?.misc_filters).toHaveProperty(
      'filters.corrupted.option',
      'true',
    );
    e.choose('corrupted', 'false');
    expect(e.query().filters?.misc_filters).not.toHaveProperty('filters.twice_corrupted');
  });
  it('keeps manual level and quality bounds alongside rarity and skips impossible ranges', () => {
    const e = editor();
    e.bound('ilvl', 81);
    e.bound('ilvl_max', 82);
    e.bound('quality', 10);
    e.bound('quality_max', 20);
    expect(e.query().filters?.type_filters).toEqual({
      filters: {
        rarity: { option: 'unique' },
        ilvl: { min: 81, max: 82 },
        quality: { min: 10, max: 20 },
      },
    });
    e.bound('ilvl', 83);
    expect(() => e.query()).toThrow('minimum exceeds');
  });
  it('recognizes clipboard flags and keeps game-specific options separate', () => {
    const e = editor(
      heart.replace(
        'Unidentified',
        'Foreseeing\nCultivated Vaal Unique\n--------\n+12 to Strength (crafted)',
      ),
    );
    expect(e.query().filters?.misc_filters).toMatchObject({
      filters: {
        foreseeing: { option: 'true' },
        mutated: { option: 'true' },
        crafted: { option: 'true' },
      },
    });
    const poe1 = editor(heart, 'poe1');
    expect(poe1.rows().map((r) => r.key)).not.toContain('base:sanctified');
    poe1.choose('split', 'true');
    expect(poe1.query().filters?.misc_filters).toHaveProperty(
      'filters.split.option',
      'true',
    );
  });
  it('keeps copied waystone totals editable', () => {
    const e = editor(
      'Item Class: Waystones\nRarity: Rare\nStorm Road\nWaystone (Tier 15)\n--------\nWaystone Tier: 15\nMonster Pack Size: +22% (augmented)\nRevives Available: 0 (augmented)',
    );
    expect(e.rows().find((row) => row.property === 'map_packsize')).toMatchObject({
      value: 22,
      selected: true,
    });
    e.bound('map_packsize', 20);
    e.bound('map_revives', 1);
    expect(e.query().filters?.map_filters).toEqual({
      filters: {
        map_tier: { min: 15, max: 15 },
        map_packsize: { min: 20 },
        map_revives: { min: 1 },
      },
    });
  });
});
