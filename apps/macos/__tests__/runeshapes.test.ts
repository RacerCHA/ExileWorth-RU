import { getMarketCatalog } from '../src/services/trade';
import { scanExchange, scanPrices, type Panel } from '../src/state/runeshapePanel';
import { compareRewards } from '../src/state/runeshapes';

const market = [
  { name: "Arcanist's Etcher", rate: 0.78 },
  { name: 'Greater Resolve Rune', rate: 2.51 },
  { name: 'Resolve Rune', rate: 2.63 },
  { name: 'Greater Storm Rune', rate: 1.69 },
];

it('orders whole offers while keeping exact rune tiers and quantities separate', () => {
  const ranked = compareRewards(
    'Ix Greater Resolve Rune; 6× Arcanist’s Etcher\r\n4x Arcanist’s Etcher\nResolve Rune\n1x greater storm rune',
    market,
  );
  expect(ranked.map((r) => r.label)).toEqual([
    "6× Arcanist's Etcher",
    "4× Arcanist's Etcher",
    '1× Resolve Rune',
    '1× Greater Resolve Rune',
    '1× Greater Storm Rune',
  ]);
  expect(ranked[0]?.total).toBeCloseTo(4.68);
});
it('does not quote partial names, invalid quantities, duplicates or unavailable rates', () => {
  const ranked = compareRewards(
    'Resolve; 0x Resolve Rune; Perfect Resolve Rune; Resolve Rune; Blank',
    [...market, { name: 'Resolve Rune', rate: 5 }, { name: 'Blank', rate: 0 }],
  );
  expect(ranked).toHaveLength(5);
  expect(ranked.every((r) => r.total === null)).toBe(true);
});

it('repairs only unique complete names within tier and keeps different stack totals', () => {
  const rates = [
    { name: 'Iron Rune', rate: 10 },
    { name: 'Greater Iron Rune', rate: 5 },
    { name: "Uhtred's Saga", rate: 40 },
  ];
  const rows = scanExchange(
    [
      '1x Tron Rune',
      '2x Iron Rune',
      '1x Greater Tron Rune',
      '1x Uhtrd’s Saga',
      '1x Lesser Tron Rune',
    ],
    rates,
  );
  expect(rows.map((r) => r.total)).toEqual([10, 20, 5, 40, null]);
  expect(rows[0]?.note).toContain('verify');
  expect(
    scanExchange(['1x Tron Rune'], [...rates, { name: 'Trod Rune', rate: 6 }])[0]?.total,
  ).toBeNull();
});
it('keeps uncertain counts and cropped names out of the ranking', () => {
  const rows = scanExchange(
    ['?x Resolve Rune', '3x Greater Resolv', '3x Artifice'],
    [
      ...market,
      { name: "Artificer's Orb", rate: 5 },
      { name: "Artificer's Shard", rate: 7 },
    ],
  );
  expect(rows.every((r) => r.total === null)).toBe(true);
  expect(rows.filter((r) => r.note.endsWith('ex each'))).toHaveLength(4);
});

it('counts unseen rows separately from missing asks and excludes speculative unit prices', async () => {
  const panels: Panel[] = [];
  await scanPrices(
    ['#visible=4', '1x Resolve Rune', '1x Greater Resolv', 'Support: Healing Runes'],
    'test',
    {
      search: jest.fn().mockResolvedValue({ id: 'test', result: [] }),
      fetchListings: jest.fn().mockResolvedValue([]),
    },
    async () => market,
    (p) => panels.push(p),
    () => false,
  );
  const panel = panels[panels.length - 1]!;
  expect(panel.summary).toContain('1/4 detected rewards priced');
  expect(panel.summary).toContain('2 unread or uncertain');
  expect(panel.summary).toContain('1 without comparable price');
  expect(panel.partial).toBe(true);
  expect(panel.rows[0]?.label).toBe('1× Resolve Rune');
});

it('keeps both Orb stacks and every rune tier in a mixed panel', () => {
  const rates = [
    { name: "Artificer's Orb", rate: 1.25 },
    ...['Robust', 'Resolve', 'Adept'].flatMap((r, i) => [
      { name: r + ' Rune', rate: 2 + i },
      { name: 'Greater ' + r + ' Rune', rate: 5 + i },
    ]),
  ];
  const rows = scanExchange(
    [
      '3x Artificer’s Orb',
      '2x Artificer’s Orb',
      ...rates.slice(1).map((r) => '1x ' + r.name),
    ],
    rates,
  );
  expect(rows.map((r) => r.total)).toEqual([3.75, 2.5, 2, 5, 3, 6, 4, 7]);
  expect(
    scanExchange(['?x Greater Adept Rune'], rates).every((r) => r.total === null),
  ).toBe(true);
});

it('waits for exchange and gem checks before reporting empty results', async () => {
  const panels: Panel[] = [];
  let release!: (rates: typeof market) => void;
  const rates = new Promise<typeof market>((resolve) => {
    release = resolve;
  });
  const done = scanPrices(
    ['#visible=3', '1x Resolve Rune', 'Support: Healing Runes'],
    'delayed',
    {
      search: jest.fn().mockResolvedValue({ id: 'empty', result: [] }),
      fetchListings: jest.fn().mockResolvedValue([]),
    },
    () => rates,
    (p) => panels.push(p),
    () => false,
  );
  expect(panels[0]?.status).toContain('Loading exchange prices');
  release(market);
  await done;
  expect(panels[1]?.rows[0]?.label).toBe('1× Resolve Rune');
  for (const panel of panels.slice(0, -1)) {
    expect(panel.partial).toBe(false);
    expect(JSON.stringify(panel)).not.toMatch(
      /no asks|unavailable|partial scan|unread|without comparable|0\//i,
    );
  }
  expect(panels[panels.length - 1]?.rows.some((r) => r.note === 'No asks')).toBe(true);
});

it('checks clipped Retina panel names without guessing quantities or ambiguous orbs', () => {
  const rates = ['Rune of the Hunt', 'Regal Orb', 'Regal Orb Shard'].map((name) => ({
    name,
    rate: 2,
  }));
  const rows = scanExchange(['Ix Rune of the Hun', '3x Regal Or'], rates);
  expect(rows[0]).toMatchObject({ total: 2, note: 'total · verify' });
  expect(rows[1]?.total).toBeNull();
  expect(scanExchange(['3x Regal Or'], rates.slice(0, 2))[0]?.total).toBe(6);
});

it('corrects one unique Rune of typo and keeps the exact count and Flux level', () => {
  const rates = [
    'Rune of Accumulation',
    'Rune of Liberation',
    'Rune of the Hunt',
    'Thaumaturgic Flux (Level 17)',
    'Regal Orb',
  ].map((name) => ({ name, rate: 2 }));
  const rows = scanExchange(
    [
      'Ix Rune of Accumulaiion',
      ...rates.slice(1, 4).map((r) => '1x ' + r.name),
      '3x Regal Orb',
    ],
    rates,
  );
  expect(rows.map((r) => r.total)).toEqual([2, 2, 2, 2, 6]);
  expect(rows[0]?.label).toBe('1× Rune of Accumulation');
  expect(
    scanExchange(
      ['Ix Rune of Accumulaiion'],
      [...rates, { name: 'Rune of Accumulasion', rate: 4 }],
    )[0]?.total,
  ).toBeNull();
});

it('recovers Expedition labels from Vision without ranking uncertain quantities or repeating an Orb as a Shard', () => {
  const rates = [
    ...market,
    { name: "Olroth's Saga", rate: 31 },
    { name: "Vorana's Saga", rate: 23 },
    { name: "Uhtred's Saga", rate: 53 },
    { name: "Medved's Saga", rate: 16 },
    { name: "Artificer's Orb", rate: 1.3 },
    { name: "Artificer's Shard", rate: 2 },
    { name: 'Greater Robust Rune', rate: 4 },
  ];
  const rows = scanExchange(
    [
      'Ix Olroth’s Saga',
      "Ix Vorana's Saga",
      "1x Uhtred's Saga I",
      'Ix Medved Saga',
      '3x Artificer',
      "3x Artificer's Orb",
      '1x Greater Robust Rene',
      '?x Greater Resolve Rune',
    ],
    rates,
  );
  expect(rows).toHaveLength(7);
  expect(rows.map((r) => r.total)).toEqual([31, 23, 53, 16, 1.3 * 3, 4, null]);
  expect(rows[2]?.note).toContain('verify');
  expect(
    scanExchange(['?x Medved Saga', '1x Medved Saga II'], rates).every(
      (r) => r.total === null,
    ),
  ).toBe(true);
});
it('can load PoE 2 reward names without the trade API during a cooldown', async () => {
  const original = globalThis.fetch;
  const fetcher = jest.fn().mockResolvedValue({
    ok: true,
    text: async () => JSON.stringify({ saga: { name: "Medved's Saga" } }),
  });
  globalThis.fetch = fetcher;
  try {
    const catalog = await getMarketCatalog('poe2', 'rewards');
    expect(catalog.item('saga').name).toBe("Medved's Saga");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toContain('/poe2/base_items');
  } finally {
    globalThis.fetch = original;
  }
});

it('retains the winning gem trade search across a cached rescan', async () => {
  const search = jest.fn().mockResolvedValue({ id: 'gemlink', result: ['item'] });
  const fetchListings = jest
    .fn()
    .mockResolvedValue([{ listing: { price: { currency: 'exalted', amount: 12 } } }]);
  for (let i = 0; i < 2; i++) {
    const panels: Panel[] = [];
    await scanPrices(
      ['Support: Healing Runes', '1x Resolve Rune'],
      'LinkLeague',
      { search, fetchListings },
      async () => market,
      (p) => panels.push(p),
      () => false,
    );
    expect(panels[panels.length - 1]?.rows[0]).toMatchObject({
      queryId: 'gemlink',
      total: 12,
    });
  }
  expect(search).toHaveBeenCalledTimes(1);
});

it('keeps Perfect Chaos Orb tiers and quantities separate across OCR passes', () => {
  const rates = [
    { name: 'Perfect Chaos Orb', rate: 80 },
    { name: 'Chaos Orb', rate: 7 },
  ];
  const rows = scanExchange(
    [
      '?x Perfect Chaos Orb',
      'Ix Perfect Chaos Or',
      '1x Perfect Chaos Orb',
      '3x Chaos Orb',
    ],
    rates,
  );
  expect(rows.map(({ label, total }) => [label, total])).toEqual([
    ['1× Perfect Chaos Orb', 80],
    ['3× Chaos Orb', 21],
  ]);
  expect(scanExchange(['1x Perfect Chaos Orb'], rates.slice(1))[0]?.total).toBeNull();
  expect(scanExchange(['?x Perfect Chaos Orb'], rates)[0]?.total).toBeNull();
  expect(scanExchange(['1x Perfect Chaos Or'], rates)[0]?.total).toBe(80);
});
