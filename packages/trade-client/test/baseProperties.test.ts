import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { itemStateSuffix, type Game } from '@vaaluation/shared-types';
import {
  BaseTypeIndex,
  StatIndex,
  applyMinimumPreset,
  buildPriceFilters,
  buildQuery,
  relaxWeakest,
} from '../src';

function price(text: string, game: Game = 'poe2') {
  const result = parseItemText(text);
  if (!result.ok) throw new Error(result.message);
  const { item } = result;
  const rows = buildPriceFilters(item, new StatIndex([], { game }));
  const options = {
    game,
    ...(item.itemClass === 'Belts'
      ? { baseTypes: new BaseTypeIndex([{ entries: [{ type: 'Heavy Belt' }] }]) }
      : {}),
  };
  const search = (filters = rows) => buildQuery(item, filters, options).query;
  return { item, rows, search };
}

describe('base properties on price checks', () => {
  it.each([
    ['Normal', 'Heavy Belt'],
    ['Magic', 'Heavy Belt of the Titan'],
    ['Rare', 'Doom Cord\nHeavy Belt'],
    ['Unique', 'Headhunter\nHeavy Belt'],
  ])(
    'locks %s Heavy Belt rarity even when optional filters are cleared',
    (rarity, name) => {
      const { search, rows, item } = price(
        `Item Class: Belts\nRarity: ${rarity}\n${name}\n--------\nItem Level: 80`,
      );
      const base = rarity === 'Normal' || rarity === 'Magic';
      expect(search().type).toBe('Heavy Belt');
      expect(search().filters?.type_filters).toEqual({
        filters: {
          rarity: { option: rarity.toLowerCase() },
          ...(base ? { ilvl: { min: 80 } } : {}),
        },
      });
      if (base) expect(itemStateSuffix(item)).toContain(rarity);
      expect(search([]).filters?.type_filters).toEqual({
        filters: { rarity: { option: rarity.toLowerCase() } },
      });
      expect(relaxWeakest(rows)).toBeNull();
    },
  );

  it('keeps PoE 1 links, socket count, quality and item level separate from modifier presets', () => {
    const { search, rows } = price(
      'Item Class: Body Armours\nRarity: Normal\nAstral Plate\n--------\nQuality: +28% (augmented)\nSockets: R-R-G-B-B R\nItem Level: 86',
      'poe1',
    );
    expect(search(applyMinimumPreset(rows, 20)).filters).toMatchObject({
      misc_filters: { filters: { ilvl: { min: 86 }, quality: { min: 28 } } },
      socket_filters: { filters: { sockets: { min: 6 }, links: { min: 5 } } },
    });
    expect(
      search(
        rows.map((row) => (row.property === 'links' ? { ...row, selected: false } : row)),
      ).filters?.socket_filters,
    ).toEqual({ filters: { sockets: { min: 6 } } });
  });

  it('matches PoE 2 gem level and reads gem sockets separately from equipment', () => {
    const { search } = price(
      'Item Class: Skill Gems\nRarity: Gem\nSpark\n--------\nLevel: 19\nQuality: +20%\nSockets: S S S S',
    );
    expect(search().filters).toMatchObject({
      type_filters: { filters: { quality: { min: 20 } } },
      misc_filters: {
        filters: { gem_level: { min: 19, max: 19 }, gem_sockets: { min: 4 } },
      },
    });
    expect(search().filters?.equipment_filters).toBeUndefined();
  });

  it('keeps waystone tier exact and rarity fixed', () => {
    const { search } = price(
      'Item Class: Waystones\nRarity: Rare\nStorm Road\nWaystone (Tier 15)\n--------\nWaystone Tier: 15',
    );
    expect(search().filters).toMatchObject({
      type_filters: { filters: { rarity: { option: 'rare' } } },
      map_filters: { filters: { map_tier: { min: 15, max: 15 } } },
    });
  });

  it('recognizes fractured rolls and retains crafting level on rare bases', () => {
    const { search } = price(
      'Item Class: Rings\nRarity: Rare\nDoom Knot\nSapphire Ring\n--------\nItem Level: 84\n--------\n+50 to maximum Life (fractured)',
    );
    expect(search().filters).toMatchObject({
      type_filters: { filters: { ilvl: { min: 84 } } },
      misc_filters: { filters: { fractured_item: { option: 'true' } } },
    });
  });

  it('keeps synthesised bases separate on PoE 1', () => {
    const { search } = price(
      'Item Class: Belts\nRarity: Normal\nHeavy Belt\n--------\nSynthesised Item',
      'poe1',
    );
    expect(search().filters?.misc_filters).toMatchObject({
      filters: { synthesised_item: { option: 'true' } },
    });
  });
});

describe('special item filters', () => {
  const armour =
    'Item Class: Body Armours\nRarity: Rare\nHavoc Hide\nAstral Plate\n--------\n';
  it('combines colours and total sockets, with white selected by default', () => {
    const { rows, search } = price(armour + 'Sockets: W-R-B-G-G W', 'poe1');
    expect(search().filters?.socket_filters).toEqual({
      filters: { sockets: { min: 6, w: 2 }, links: { min: 5 } },
    });
    expect(
      search(rows.map((row) => ({ ...row, selected: true }))).filters?.socket_filters,
    ).toEqual({
      filters: { sockets: { min: 6, w: 2, r: 1, b: 1, g: 2 }, links: { min: 5 } },
    });
  });
  it('allows a manual percentile without deriving it from augmented armour', () => {
    const { rows, search } = price(armour + 'Armour: 620 (augmented)', 'poe1');
    expect(search().filters?.armour_filters).toEqual({ filters: { ar: { min: 620 } } });
    expect(
      search(
        rows.map((row) =>
          row.property === 'base_defence_percentile'
            ? { ...row, selected: true, min: 88 }
            : row,
        ),
      ).filters?.armour_filters,
    ).toEqual({ filters: { ar: { min: 620 }, base_defence_percentile: { min: 88 } } });
    expect(
      price(armour + 'Base Defence Percentile: 97%', 'poe1').search().filters
        ?.armour_filters,
    ).toEqual({ filters: { base_defence_percentile: { min: 97 } } });
  });
  it.each(['Shaper', 'Elder', 'Hunter', 'Crusader', 'Warlord', 'Redeemer'])(
    'uses the %s pseudo stat and allows unticking it',
    (influence) => {
      const { rows, search } = price(armour + influence + ' Item', 'poe1');
      expect(search().stats[0]?.filters).toEqual([
        { id: 'pseudo.pseudo_has_' + influence.toLowerCase() + '_influence' },
      ]);
      expect(
        search(rows.map((row) => ({ ...row, selected: false }))).stats[0]?.filters,
      ).toEqual([]);
    },
  );
  it('combines eldritch influence and veiled filters', () => {
    expect(
      price(
        armour + 'Searing Exarch Item\nEater of Worlds Item\nVeiled Prefix',
        'poe1',
      ).search().filters?.misc_filters,
    ).toMatchObject({
      filters: {
        searing_item: { option: 'true' },
        tangled_item: { option: 'true' },
        veiled: { option: 'true' },
      },
    });
  });
  it('separates unrevealed and revealed desecrated modifiers', () => {
    const hidden = price(armour + 'Desecrated Prefix').search();
    const revealed = price(armour + '+35 to maximum Life (desecrated)').search();
    expect(hidden.filters?.misc_filters).toMatchObject({
      filters: { veiled: { option: 'true' }, desecrated: { option: 'true' } },
    });
    expect(revealed.filters?.misc_filters).toMatchObject({
      filters: { desecrated: { option: 'true' } },
    });
    expect(revealed.filters?.misc_filters).not.toHaveProperty('filters.veiled');
  });
  it('recognizes explicit double corruption and lets the player remove it', () => {
    const { rows, search } = price(armour + 'Twice Corrupted');
    expect(search().filters?.misc_filters).toMatchObject({
      filters: { corrupted: { option: 'true' }, twice_corrupted: { option: 'true' } },
    });
    expect(
      search(
        rows.map((row) =>
          row.key === 'base:twice_corrupted' ? { ...row, selected: false } : row,
        ),
      ).filters?.misc_filters,
    ).not.toHaveProperty('filters.twice_corrupted');
  });
});

describe('unique rolls', () => {
  const index = new StatIndex(
    [
      {
        label: 'Explicit',
        entries: [
          { id: 'explicit.attributes', text: '# to all Attributes', type: 'explicit' },
          { id: 'explicit.life', text: '# to maximum Life', type: 'explicit' },
          {
            id: 'explicit.rarity',
            text: '#% increased Rarity of Items found',
            type: 'explicit',
          },
          { id: 'explicit.mana', text: '# to maximum Mana', type: 'explicit' },
          { id: 'explicit.penalty', text: '#% increased Damage taken', type: 'explicit' },
          { id: 'explicit.fixed', text: 'Cannot be Frozen', type: 'explicit' },
        ],
      },
    ],
    { game: 'poe2' },
  );
  function unique(mods: string) {
    const parsed = parseItemText(
      'Item Class: Amulets\nRarity: Unique\nAstramentis\nStellar Amulet\n--------\nItem Level: 82\n--------\n' +
        mods +
        '\n--------\nWitnessed by the stars.',
    );
    if (!parsed.ok) throw new Error(parsed.message);
    const rows = buildPriceFilters(parsed.item, index);
    return { rows, query: buildQuery(parsed.item, rows, { game: 'poe2' }).query };
  }
  it('distinguishes copied rolls without requiring advanced descriptions', () => {
    for (const min of [80, 99]) {
      const { query, rows } = unique('+' + min + ' to all Attributes\nCannot be Frozen');
      expect(query.name).toBe('Astramentis');
      expect(query.stats[0]?.filters).toEqual([
        { id: 'explicit.attributes', value: { min } },
      ]);
      expect(relaxWeakest(rows)).toBeNull();
    }
  });
  it('uses an exact bound for variable penalties instead of matching worse rolls', () => {
    const { query } = unique('5(5-15)% increased Damage taken');
    expect(query.stats[0]?.filters).toEqual([
      { id: 'explicit.penalty', value: { min: 5, max: 5 } },
    ]);
  });
  it('prioritizes near-perfect rolls and exposes their actual ranges', () => {
    const { rows, query } = unique(
      '+80(80-100) to all Attributes\n+99(50-100) to maximum Life\n50(10-50)% increased Rarity of Items found\n+98(30-100) to maximum Mana',
    );
    expect(query.stats[0]?.filters.map((f) => f.id)).toEqual([
      'explicit.life',
      'explicit.rarity',
      'explicit.mana',
    ]);
    expect(rows.find((row) => row.statId === 'explicit.life')).toMatchObject({
      min: 99,
      tooltip: 'Roll range 50–100',
    });
  });
});
