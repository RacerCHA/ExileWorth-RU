import { getMarketCatalog } from '../src/services/trade';
import {
  rewardRates,
  scanExchange,
  scanPrices,
  type Panel,
} from '../src/state/runeshapePanel';
import { compareRewards } from '../src/state/runeshapes';

const market = [
  { name: "Arcanist's Etcher", rate: 0.78 },
  { name: 'Greater Resolve Rune', rate: 2.51 },
  { name: 'Resolve Rune', rate: 2.63 },
  { name: 'Greater Storm Rune', rate: 1.69 },
];

it('accepts exact Russian and English reward names with a Cyrillic count marker', () => {
  const market = [
    { name: 'Exalted Orb', rate: 1 },
    { name: 'Divine Orb', rate: 200 },
  ];
  expect(compareRewards('3х Сфера возвышения; Divine Orb; 3х Сфера', market)).toEqual([
    { label: '1× Божественная сфера', each: 200, total: 200 },
    { label: '3× Сфера возвышения', each: 1, total: 3 },
    { label: '3х Сфера', total: null },
  ]);
});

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
  expect(rows[0]?.note).toContain('проверьте');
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
  expect(rows.filter((r) => r.note.endsWith('ex за шт.'))).toHaveLength(4);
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
  expect(panel.summary).toContain('1/4 наград оценено');
  expect(panel.summary).toContain('2 не распознано');
  expect(panel.summary).toContain('1 без аналогов');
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
  expect(panels[0]?.status).toContain('Загрузка курсов обмена');
  release(market);
  await done;
  expect(panels[1]?.rows[0]?.label).toBe('1× Resolve Rune');
  for (const panel of panels.slice(0, -1)) {
    expect(panel.partial).toBe(false);
    expect(JSON.stringify(panel)).not.toMatch(
      /нет предложений|недоступно|список неполный|не распознано|без аналогов|0\//i,
    );
  }
  expect(panels[panels.length - 1]?.rows.some((r) => r.note === 'Нет предложений')).toBe(
    true,
  );
});

it('checks clipped Retina panel names without guessing quantities or ambiguous orbs', () => {
  const rates = ['Rune of the Hunt', 'Regal Orb', 'Regal Orb Shard'].map((name) => ({
    name,
    rate: 2,
  }));
  const rows = scanExchange(['Ix Rune of the Hun', '3x Regal Or'], rates);
  expect(rows[0]).toMatchObject({ total: 2, note: 'всего · проверьте' });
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
  expect(rows[2]?.note).toContain('проверьте');
  expect(
    scanExchange(['?x Medved Saga', '1x Medved Saga II'], rates).every(
      (r) => r.total === null,
    ),
  ).toBe(true);
});
it('can load PoE 2 reward names without the trade API during a cooldown', async () => {
  const original = globalThis.fetch;
  const fetcher = jest
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ saga: { name: "Medved's Saga" } }),
    });
  globalThis.fetch = fetcher;
  try {
    const fallback = await getMarketCatalog('poe2', 'rewards');
    expect(fallback.item('Metadata/Items/Currency/CurrencyWeaponQuality').name).toBe(
      "Blacksmith's Whetstone",
    );
    const catalog = await getMarketCatalog('poe2', 'rewards');
    expect(catalog.item('saga').name).toBe("Medved's Saga");
    expect(fetcher).toHaveBeenCalledTimes(2);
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

it('shares preloads with OCR and expires incomplete snapshots sooner', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  try {
    const load = jest
      .fn()
      .mockResolvedValueOnce({ rates: market, partial: true })
      .mockResolvedValue({ rates: market, partial: false });
    const rates = rewardRates(load);
    const first = rates();
    expect(rates()).toBe(first);
    expect(await first).toBe(market);
    now.mockReturnValue(60999);
    await rates();
    expect(load).toHaveBeenCalledTimes(1);
    now.mockReturnValue(61000);
    await rates();
    now.mockReturnValue(360999);
    await rates();
    expect(load).toHaveBeenCalledTimes(2);
    now.mockReturnValue(361000);
    await rates();
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    now.mockRestore();
  }
});

it('retries failed and empty loads and keeps league snapshots separate', async () => {
  const load = jest
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ rates: [], partial: false })
    .mockResolvedValue({ rates: market, partial: false });
  const rates = rewardRates(load);
  expect(await rates()).toEqual([]);
  expect(await rates()).toEqual([]);
  expect(await rates()).toBe(market);
  const other = rewardRates(async () => ({ rates: market.slice(1), partial: false }));
  expect(await other()).toEqual(market.slice(1));
  expect(await rates()).toBe(market);
});

it('ranks all six currency stacks without trade searches or guessed quantities', async () => {
  const search = jest.fn();
  const panels: Panel[] = [];
  const rates = [
    ...market,
    { name: "Blacksmith's Whetstone", rate: 0.25 },
    { name: "Armourer's Scrap", rate: 0.1 },
  ];
  await scanPrices(
    [
      '#visible=6',
      "6x Blacksmith's Whetstone",
      '6x Arcanists Etcher',
      '6x Armourer’s Scrap',
      '4x Blacksmiths Whetstone',
      "4x Arcanist's Etcher",
      '4x Armourers Scrap',
    ],
    'test',
    { search, fetchListings: jest.fn() },
    async () => rates,
    (panel) => panels.push(panel),
    () => false,
  );
  const result = panels[panels.length - 1]!;
  expect(result).toMatchObject({ complete: true, partial: false });
  expect(result.summary).toContain('6/6');
  expect(result.rows.map((row) => row.label)).toEqual([
    "6× Arcanist's Etcher",
    "4× Arcanist's Etcher",
    "6× Blacksmith's Whetstone",
    "4× Blacksmith's Whetstone",
    "6× Armourer's Scrap",
    "4× Armourer's Scrap",
  ]);
  expect(result.rows[0]?.total).toBeCloseTo(4.68);
  expect(
    scanExchange(["4x Blacksrnith's Whctstone", "6x Arcanist's ELcher"], rates),
  ).toMatchObject([
    { label: "4× Blacksmith's Whetstone", total: 1, note: 'всего · проверьте' },
    { label: "6× Arcanist's Etcher", note: 'всего · проверьте' },
  ]);
  expect(search).not.toHaveBeenCalled();
  expect(
    scanExchange(['?x Arcanists Etcher', '6x Arcanists Eicner'], rates).every(
      (row) => row.total === null,
    ),
  ).toBe(true);
});

it('matches Vision Thane labels to the full owner and ranks confirmed totals', async () => {
  const rates = [
    { name: "Thane Girt's Rune of Wildness", rate: 1.094 },
    { name: "Thane Grannell's Rune of Mastery", rate: 5.72 },
    { name: "Thane Leld's Rune of Spring", rate: 2.645 },
    { name: "Thane Myrk's Rune of Summer", rate: 2 },
  ];
  const read = async (lines: string[]) => {
    const panels: Panel[] = [];
    await scanPrices(
      lines,
      'test',
      { search: jest.fn(), fetchListings: jest.fn() },
      async () => rates,
      (p) => panels.push(p),
      () => false,
    );
    return panels[panels.length - 1]!;
  };
  const panel = await read([
    '#visible=4',
    "1x Thane Girt's Rune of Wildness",
    "Ix Thane Grannell's Rune of Masiery",
    "Ix Thane Leld's Rune of Spring",
    "Ix Thane Myrk's Rune of Summer",
  ]);
  expect(panel.summary).toContain('4/4');
  expect(panel.missingCount).toBe(false);
  expect(panel.rows[0]).toMatchObject({
    label: "1× Thane Grannell's Rune of Mastery",
    total: 5.72,
    note: 'всего · проверьте',
  });
  const missing = await read([
    "?x Thane Grannell's Rune of Mastery",
    "1x Thane Leld's Rune of Spring",
  ]);
  expect(missing.missingCount).toBe(true);
  expect(missing.rows[1]?.total).toBeNull();
  expect(scanExchange(["1x Thane Girt's Rune of Mastery"], rates)[0]?.total).toBeNull();
  expect(
    scanExchange(
      ["1x Thane Grannell's Rune of Masiery"],
      [...rates, { name: "Thane Grannell's Rune of Maslery", rate: 12 }],
    )[0]?.total,
  ).toBeNull();
});

it('recovers a joined Vision word only for a complete Rune name', () => {
  const rates = [{ name: 'Rune of the Hunt', rate: 3 }];
  for (const [count, total] of [
    ['I', 3],
    ['2', 6],
  ] as const) {
    expect(scanExchange([count + 'x Rune ofthe Hunt'], rates)[0]).toMatchObject({
      total,
      note: 'всего · проверьте',
    });
  }
  expect(scanExchange(['?x Rune ofthe Hunt'], rates)[0]?.total).toBeNull();
  expect(scanExchange(['1x Rune ofthe Hun'], rates)[0]?.total).toBeNull();
});

it('keeps an obscured rune out of the ranking and prices visible stacks', () => {
  const rates = [
    { name: 'Rune of Accumulation', rate: 101 },
    { name: 'Rune of Liberation', rate: 106 },
  ];
  const rows = scanExchange(['?x Rune of Accumulation', '2x Rune of Liberation'], rates);
  expect(rows.map((row) => row.total)).toEqual([212, null]);
  expect(rows[1]?.missingCount).toBe(true);
  for (const n of [1, 2, 3])
    expect(scanExchange([n + 'x Rune of Accumulation'], rates)[0]?.total).toBe(101 * n);
});
