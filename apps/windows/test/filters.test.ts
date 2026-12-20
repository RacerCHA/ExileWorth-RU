import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import {
  buildQuery,
  StatIndex,
  relaxWeakest,
  TradeClient,
  type TradeQuery,
} from '@vaaluation/trade-client';
import { windowsFilters } from '../src/filters';
import { PriceCheckEngine } from '../src/engine';

const explicit = [
  '+#% to Fire Resistance',
  '+#% to Cold Resistance',
  '+#% to Lightning Resistance',
  '+#% to all Elemental Resistances',
  '+#% to Fire and Cold Resistances',
].map((text, index) => ({ text, id: `explicit.res_${index}`, type: 'explicit' }));
const groups = [
  { label: 'Explicit', entries: explicit },
  {
    label: 'Pseudo',
    entries: [
      {
        text: '+#% total Elemental Resistance',
        id: 'pseudo.pseudo_total_elemental_resistance',
        type: 'pseudo',
      },
    ],
  },
];
function item(modifiers: string) {
  const result = parseItemText(
    `Item Class: Boots\nRarity: Rare\nTest Boots\nRawhide Boots\n--------\nItem Level: 80\n--------\n${modifiers}`,
  );
  if (!result.ok) throw new Error(result.message);
  return result.item;
}

describe('compact combined resistance filter', () => {
  it('sends only the combined minimum even when individual keys were also requested', async () => {
    const queries: TradeQuery[] = [];
    const engine = new PriceCheckEngine(
      new TradeClient({
        userAgent: 'test',
        fetch: async (url, init) => {
          const path = new URL(url).pathname;
          let body: unknown = { result: [] };
          if (path.endsWith('/data/leagues'))
            body = { result: [{ id: 'Standard', realm: 'pc' }] };
          if (path.endsWith('/data/stats')) body = { result: groups };
          if (path.endsWith('/data/items'))
            body = { result: [{ entries: [{ type: 'Rawhide Boots' }] }] };
          if (path.endsWith('/search/Standard')) {
            queries.push(JSON.parse(init?.body ?? '{}') as TradeQuery);
            body = { result: [], total: 0, id: 'combined-search' };
          }
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () => JSON.stringify(body),
          };
        },
      }),
    );
    const parsed = item(
      '+40% to Fire Resistance\n+30% to Cold Resistance\n+20% to Lightning Resistance',
    );
    const initial = await engine.check(parsed.rawText, 'Standard', []);
    const combined = initial.filters.find((filter) => filter.combinedKeys)!;
    const result = await engine.check(
      null,
      'Standard',
      [combined.key, ...combined.combinedKeys!],
      undefined,
      { [combined.key]: 81 },
    );
    expect(queries.at(-1)?.query.stats[0]?.filters).toEqual([
      { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 81 } },
    ]);
    expect(
      result.filters
        .filter((filter) => filter.enabled && !filter.choices)
        .map((filter) => filter.key),
    ).toEqual([combined.key]);
    expect(result.tradeUrl).toContain('/Standard/combined-search');
  });
  it('offers an optional total with a labelled breakdown and source keys', () => {
    const filters = windowsFilters(
      item(
        '+40% to Fire Resistance\n+30% to Cold Resistance\n+20% to Lightning Resistance',
      ),
      new StatIndex(groups),
    );
    const combined = filters.find((filter) => filter.combinedKeys)!;
    expect(combined).toMatchObject({ value: 90, min: 90, selected: false });
    expect(combined.combinedKeys).toHaveLength(3);
    expect(combined.tooltip).toContain('40% fire + 30% cold + 20% lightning');
    const query = buildQuery(
      item(
        '+40% to Fire Resistance\n+30% to Cold Resistance\n+20% to Lightning Resistance',
      ),
      filters.map((filter) => ({ ...filter, selected: filter === combined, min: 81 })),
    );
    expect(query.query.stats[0]?.filters).toEqual([
      { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 81 } },
    ]);
  });
  it('counts all-elemental and two-element rolls correctly, including penalties', () => {
    const filters = windowsFilters(
      item(
        '+10% to all Elemental Resistances\n+15% to Fire and Cold Resistances\n-5% to Lightning Resistance',
      ),
      new StatIndex(groups),
    );
    expect(filters.find((filter) => filter.combinedKeys)).toMatchObject({ value: 55 });
  });
  it('does not combine an unfamiliar or conditional resistance roll', () => {
    const filters = windowsFilters(
      item(
        '+40% to Fire Resistance\n+30% to Cold Resistance\n+20% to Lightning Resistance while on Low Life',
      ),
      new StatIndex(groups),
    );
    expect(filters.some((filter) => filter.combinedKeys)).toBe(false);
  });
  it('keeps individual filters when the live catalogue has no combined stat', () => {
    const filters = windowsFilters(
      item('+40% to Fire Resistance\n+30% to Cold Resistance'),
      new StatIndex([groups[0]!]),
    );
    expect(filters.some((filter) => filter.combinedKeys)).toBe(false);
    expect(filters.filter((row) => row.kind === 'stat')).toHaveLength(2);
    expect(filters).toContainEqual(
      expect.objectContaining({ property: 'ilvl', selected: false, min: 80 }),
    );
  });
});

it.each(['poe1', 'poe2'] as const)(
  'preselects damage and defence totals in %s, allowing deselection',
  (game) => {
    const index = new StatIndex([], { game });
    for (const [cls, base, lines, expected] of [
      [
        'Bows',
        'Short Bow',
        ['Physical Damage: 10-30', 'Elemental Damage: 5-15', 'Attacks per Second: 1.50'],
        { pdps: { min: 30 }, edps: { min: 15 }, dps: { min: 45 } },
      ],
      [
        'Body Armours',
        'Plate Vest',
        ['Armour: 201', 'Evasion Rating: 155', 'Energy Shield: 80'],
        { ar: { min: 201 }, ev: { min: 155 }, es: { min: 80 } },
      ],
    ] as const) {
      const result = parseItemText(
        [
          'Item Class: ' + cls,
          'Rarity: Rare',
          'Test Item',
          base,
          '--------',
          ...lines,
          '--------',
          'Item Level: 80',
        ].join('\n'),
      );
      if (!result.ok) throw new Error(result.message);
      const filters = windowsFilters(result.item, index);
      const group =
        game === 'poe2'
          ? 'equipment_filters'
          : cls === 'Bows'
            ? 'weapon_filters'
            : 'armour_filters';
      expect(buildQuery(result.item, filters, { game }).query.filters?.[group]).toEqual({
        filters: expected,
      });
      expect(
        buildQuery(
          result.item,
          filters.map((f) => ({ ...f, selected: false })),
          { game },
        ).query.filters?.[group],
      ).toBeUndefined();
    }
  },
);

it('offers an optional attribute sum alongside elemental resistance only with the right trade stat', () => {
  const boots = item(
    '+20 to Strength\n+15 to Dexterity\n+5 to all Attributes\n+18% to Cold Resistance\n+18% to Lightning Resistance',
  );
  const catalog = [
    {
      label: 'Explicit',
      entries: [
        ...explicit,
        ...['Strength', 'Dexterity', 'all Attributes'].map((name) => ({
          text: '+# to ' + name,
          id: 'explicit.' + name,
          type: 'explicit',
        })),
      ],
    },
    {
      label: 'Pseudo',
      entries: [
        ...groups[1]!.entries,
        {
          text: '+# total to Attributes',
          id: 'pseudo.pseudo_total_attributes',
          type: 'pseudo',
        },
      ],
    },
  ];
  const rows = windowsFilters(boots, new StatIndex(catalog, { game: 'poe2' }));
  expect(rows.find((row) => row.key === 'combined:attributes')).toMatchObject({
    value: 50,
    selected: false,
  });
  const query = buildQuery(
    boots,
    rows.map((row) => ({
      ...row,
      selected: row.kind === 'stat',
      min: row.key === 'combined:attributes' ? 45 : row.min,
    })),
    { game: 'poe2' },
  );
  expect(query.query.stats[0]?.filters).toEqual([
    { id: 'pseudo.pseudo_total_attributes', value: { min: 45 } },
    { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 36 } },
  ]);
  expect(
    windowsFilters(boots, new StatIndex([catalog[0]!, groups[1]!])).some(
      (row) => row.key === 'combined:attributes',
    ),
  ).toBe(false);
});

it('keeps all four tablet rolls and converts reduced Tribute to a signed maximum', () => {
  const stats = new StatIndex(
    [
      {
        label: 'Explicit',
        entries: [
          {
            id: 'explicit.stat_231864447',
            text: 'Map contains an additional Rare Chest',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_4255069232',
            text: '#% increased Rarity of Items dropped by Map Bosses',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_1276056105',
            text: '#% increased Gold found in Map (Gold Piles)',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_2306002879',
            text: '#% increased Rarity of Items found in Map',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_2777224821',
            text: '#% increased Quantity of Waystones found in Map',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_1825943485',
            text: 'Map has #% increased chance to contain Essences',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_2065500219',
            text: 'Monsters have #% increased Effectiveness',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_1468737867',
            text: 'Map contains an additional Shrine',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_4142653832',
            text: 'Map has #% increased Monster Rarity',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_2282052746',
            text: 'Rerolling Favours at Ritual Altars in Map costs #% increased Tribute',
            type: 'explicit',
          },
        ],
      },
    ],
    { game: 'poe2' },
  );
  for (const [name, base, ...mods] of [
    [
      'Voidtouched Secrets',
      'Overseer Tablet',
      '35% increased Rarity of Items dropped by Map Bosses',
      'Map contains 2 additional Rare Chests',
      '34% increased Gold found in Map',
      '38% increased Quantity of Waystones found in Map',
    ],
    [
      'Cyclopean Instigation',
      'Overseer Tablet',
      '35% increased Gold found in Map',
      '35% increased Quantity of Waystones found in Map',
      'Monsters have 12% increased Effectiveness',
      'Map contains an additional Shrine',
    ],
    [
      'Empyrean Incitement',
      'Ritual Tablet',
      '12% increased Rarity of Items found in Map',
      'Map has 90% increased chance to contain Essences',
      'Map has 20% increased Monster Rarity',
      'Rerolling Favours at Ritual Altars in Map costs 22% reduced Tribute',
    ],
  ]) {
    const parsed = parseItemText(
      [
        'Item Class: Tablets',
        'Rarity: Rare',
        name,
        base,
        '--------',
        'Item Level: 76',
        '--------',
        ...mods,
      ].join('\n'),
    );
    if (!parsed.ok) throw new Error(parsed.message);
    const rows = windowsFilters(parsed.item, stats).filter((r) => r.kind === 'stat');
    expect(rows.map((r) => r.label).sort()).toEqual(mods.sort());
    expect(rows.every((row) => row.selected)).toBe(true);
    expect(relaxWeakest(rows)).toBeNull();
    const query = buildQuery(parsed.item, rows, { game: 'poe2' });
    const editedRows = rows.map((row, index) => ({
      ...row,
      selected: index !== 0,
      min: row.value === 22 ? 20 : row.min,
    }));
    if (base === 'Ritual Tablet') {
      expect(
        buildQuery(parsed.item, editedRows, { game: 'poe2' }).query.stats[0]?.filters,
      ).toContainEqual({ id: 'explicit.stat_2282052746', value: { max: -20 } });
    }
    expect(
      buildQuery(parsed.item, editedRows, { game: 'poe2' }).query.stats[0]?.filters,
    ).toHaveLength(3);
    expect(query.query.stats[0]?.filters).toHaveLength(4);
    if (name === 'Voidtouched Secrets') {
      expect(query.query.stats[0]?.filters).toContainEqual({
        id: 'explicit.stat_231864447',
      });
      continue;
    }
    expect(query.query.stats[0]?.filters).toContainEqual(
      base === 'Ritual Tablet'
        ? { id: 'explicit.stat_2282052746', value: { max: -22 } }
        : { id: 'explicit.stat_1276056105', value: { min: 35 } },
    );
  }
});

it('preselects a magic Precursor Tablet roll without changing ordinary gear', () => {
  const stats = new StatIndex(
    [
      {
        label: 'Explicit',
        entries: [
          {
            id: 'explicit.stat_1468737867',
            text: 'Map contains an additional Shrine',
            type: 'explicit',
          },
        ],
      },
    ],
    { game: 'poe2' },
  );
  const parsed = parseItemText(
    [
      'Item Class: Precursor Tablets',
      'Rarity: Magic',
      'Overseer Tablet of Worship',
      '--------',
      'Item Level: 76',
      '--------',
      'Map contains an additional Shrine',
    ].join('\n'),
  );
  if (!parsed.ok || parsed.item.kind !== 'equipment')
    throw new Error('Expected a tablet');
  const item = parsed.item;
  const selected = (itemClass: string) =>
    windowsFilters({ ...item, itemClass }, stats).find((row) => row.kind === 'stat')
      ?.selected;
  expect(selected(item.itemClass)).toBe(true);
  expect(selected('Tablet')).toBe(true);
  expect(selected('Rings')).toBe(false);
});

it('prefers a numeric Rare Chest filter when the catalogue supports one', () => {
  const stats = new StatIndex(
    [
      {
        label: 'Explicit',
        entries: [
          {
            id: 'presence',
            text: 'Map contains an additional Rare Chest',
            type: 'explicit',
          },
          {
            id: 'count',
            text: 'Map contains # additional Rare Chests',
            type: 'explicit',
          },
        ],
      },
    ],
    { game: 'poe2' },
  );
  expect(
    stats.match({ type: 'explicit', text: 'Map contains 2 additional Rare Chests' }),
  ).toMatchObject({ id: 'count', values: [2] });
});
