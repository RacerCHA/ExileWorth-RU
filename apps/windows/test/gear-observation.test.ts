import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import type { EquipmentItem } from '@vaaluation/shared-types';
import type { TradeClient } from '@vaaluation/trade-client';
import { parseFetchResponse } from '../../../packages/trade-client/src/validate';
import { QuickPrice } from '../src/quickPrice';
import { LocalStore } from '../src/localStore';
import { QuickMarket, startLeague } from '../src/quickMarket';
import { craftStep } from '../src/craftStep';
import data from '../src/quick-data.json';

const now = data.exchange.at;
const league = startLeague;
const day = 86400000;
const raw = (rarity: string, ...mods: string[]) =>
  [
    'Класс предмета: Кольца',
    'Редкость: ' + rarity,
    ...(rarity === 'Редкий' ? ['Гнев ветра'] : []),
    'Кольцо с аметистом',
    '--------',
    'Уровень предмета: 82',
    '--------',
    ...mods,
  ].join('\n');
const copy = raw(
  'Редкий',
  '+82 к максимуму здоровья',
  '+31% к сопротивлению огню',
  '+23% к сопротивлению молнии',
);
function parse(text: string): EquipmentItem {
  const item = parseItemText(text);
  if (!item.ok || item.item.kind !== 'equipment') throw new Error('Invalid copy');
  return item.item;
}
const ring = parse(copy);
const mod = (description: string, name: string, tier: string) => ({
  description,
  mods: [{ name, tier }],
});
const lines = [
  mod('+82 to maximum Life', 'Robust', 'P3'),
  mod('+31% to [Resistances|Fire Resistance]', 'of the Volcano', 'S3'),
  mod('+23% to [Resistances|Lightning Resistance]', 'of the Thunderhead', 'S5'),
];
function offer(
  seller: string,
  id: string,
  amount: number,
  currency = 'exalted',
  fields: Record<string, unknown> = {},
) {
  return parseFetchResponse({
    result: [
      {
        id,
        listing: {
          account: { name: seller },
          price: { amount, currency },
          indexed: new Date(now - 30000).toISOString(),
        },
        item: {
          frameType: 2,
          identified: true,
          baseType: 'Amethyst Ring',
          ilvl: 82,
          explicitMods: lines,
          ...fields,
        },
      },
    ],
  }).result[0]!;
}
function setup(at = now) {
  const store = new LocalStore(undefined);
  const market = new QuickMarket(store, () => at);
  const quick = new QuickPrice(market, store, () => at);
  return { quick, market };
}

describe('Instant value without trade', () => {
  it('immediately gives separate model ranges for a Russian base, magic, rare and weapon', () => {
    const { quick } = setup();
    const base = parse(raw('Обычный'));
    const magic = parse(raw('Волшебный', '+82 к максимуму здоровья'));
    const spear = parse(
      [
        'Класс предмета: Копья',
        'Редкость: Редкий',
        'Пронзатель',
        'Охотничье копье',
        '--------',
        'Физический урон: 45–84',
        'Атак в секунду: 1,60',
        '--------',
        'Уровень предмета: 70',
        '--------',
        '+3 к уровню всех камней умений ближнего боя',
        '120% увеличение физического урона',
      ].join('\n'),
    );
    for (const item of [base, magic, ring, spear]) {
      const result = quick.quote(item, league);
      expect(result).toMatchObject({ basis: 'model', confidence: 'low', league });
      expect(result.source).toContain('Модель');
      expect(result.low).toBeGreaterThan(0);
      expect(result.high).toBeGreaterThan(result.low!);
      expect(result.sample).toBeUndefined();
      expect(result.divineRate).toBeGreaterThan(0);
    }
    const strong = parse(
      raw(
        'Редкий',
        '+118 к максимуму здоровья',
        '+40% к сопротивлению огню',
        '+40% к сопротивлению молнии',
      ),
    );
    const weak = parse(
      raw(
        'Редкий',
        '+12 к максимуму здоровья',
        '+8% к сопротивлению огню',
        '+8% к сопротивлению молнии',
      ),
    );
    expect(quick.quote(strong, league).low!).toBeGreaterThan(
      quick.quote(ring, league).low!,
    );
    expect(quick.quote(ring, league).low!).toBeGreaterThan(
      quick.quote(weak, league).low!,
    );
    const blocked = parse(copy + '\n+1 к ловкости');
    expect(quick.quote(blocked, league).high!).toBeLessThan(
      quick.quote(ring, league).high!,
    );
  });
  it('uses a dated offline scale only for matching leagues and keeps stale rates out of actual conversions', () => {
    const { quick } = setup(now + 8 * day);
    const result = quick.quote(ring, league);
    expect(result).toMatchObject({ basis: 'model', confidence: 'low' });
    expect(result.source).toMatch(/курсы \d\d\.\d\d\.\d{4}/);
    expect(result.divineRate).toBeUndefined();
    expect(result.chaosRate).toBeUndefined();
    expect(quick.quote(ring, 'Завоеватели Рэкласта').low).toBe(result.low);
    expect(quick.quote(ring, 'Unknown league').basis).not.toBe('model');
    expect(quick.quote(ring, 'SSF ' + league).basis).not.toBe('model');
    expect(setup(now + 36 * day).quick.quote(ring, league).basis).not.toBe('model');
  });
  it('does not pretend to know unsupported bases, unknown rolls or unidentified items', () => {
    const { quick } = setup();
    for (const item of [
      { ...ring, baseType: 'Unknown base' },
      { ...ring, identified: false },
      { ...ring, mirrored: true },
      { ...ring, veiled: true },
      { ...ring, modifiers: [{ type: 'explicit' as const, text: 'Unknown effect' }] },
    ]) {
      expect(quick.quote(item, league).low).toBeUndefined();
    }
  });
  it('never counts a cold-start model as evidence of craft revenue', async () => {
    const { quick } = setup();
    const local = quick.context(league);
    expect(local.value(ring).basis).toBe('model');
    const search = vi.fn();
    const client = { game: 'poe2', search } as unknown as TradeClient;
    const result = await craftStep(client, copy, league, 'online', {}, undefined, local);
    expect(result).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'missing_prices',
      market: [],
    });
    expect(result.chance).toBeGreaterThan(0);
    expect(result.expensive).toBeUndefined();
    expect(result.estimate).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});

describe('Gathering comparable asks', () => {
  it('keeps the explicit stats and implicit section on boots with bonded runes', () => {
    const { quick } = setup();
    const explicitMods = [
      '35% increased Movement Speed',
      '+132 to maximum Life',
      '+45% to Fire Resistance',
      '+41% to Cold Resistance',
    ];
    const runeMods = ['+18% to Fire Resistance', 'Bonded: +20 to maximum Life'];
    const implicitMods = ['+6 to maximum Energy Shield'];
    const boots = {
      ...parse(
        [
          'Item Class: Boots',
          'Rarity: Rare',
          'Observed Item',
          'Elaborate Sandals',
          '--------',
          'Item Level: 82',
          '--------',
          ...runeMods.map((line) => line + ' (rune)'),
          '--------',
          ...implicitMods.map((line) => line + ' (implicit)'),
          '--------',
          ...explicitMods,
        ].join('\n'),
      ),
      sockets: { total: 1, groups: [], maxLinks: 0 },
    };
    quick.observe(
      boots,
      league,
      ['a', 'b', 'c'].map((s) =>
        offer(s, s, 314, 'exalted', {
          baseType: 'Elaborate Sandals',
          sockets: [{}],
          explicitMods,
          implicitMods,
          runeMods,
          enchantMods: ['Grants Skill: Utility'],
        }),
      ),
    );
    expect(quick.context(league, true).value(boots)).toMatchObject({
      basis: 'listings',
      low: 314,
      high: 314,
      sample: 3,
    });
    const changed = {
      ...boots,
      modifiers: boots.modifiers.filter((m) => m.type !== 'implicit'),
    };
    expect(quick.context(league, true).value(changed).basis).not.toBe('listings');
  });
  it('only uses same-base and same-stat offers in the craft context', () => {
    const { quick } = setup();
    const replaced = [
      ...lines.slice(0, 2),
      mod('+23% to Cold Resistance', 'of the Glacier', 'S5'),
    ];
    quick.observe(
      ring,
      league,
      ['a', 'b', 'c', 'd', 'e'].map((s) =>
        offer(s, s, 5, 'exalted', { explicitMods: replaced }),
      ),
    );
    expect(quick.quote(ring, league).basis).toBe('listings');
    expect(quick.context(league, true).value(ring).basis).not.toBe('listings');
    quick.observe(
      ring,
      league,
      ['f', 'g', 'h'].map((s) => offer(s, s, 20)),
    );
    expect(quick.context(league, true).value(ring)).toMatchObject({
      basis: 'listings',
      low: 20,
      high: 20,
      sample: 3,
    });
  });
  it('keeps the right item from each seller even if they also list a cheaper different ring', () => {
    const { quick } = setup();
    const offers = ['a', 'b', 'c'].flatMap((seller, i) => [
      offer(seller, 'matching' + i, 25 + i),
      offer(seller, 'unrelated' + i, 1, 'exalted', { baseType: 'Iron Ring' }),
      offer(seller.toUpperCase(), 'same-seller' + i, 32 + i),
    ]);
    quick.observe(ring, league, offers);
    expect(quick.quote(ring, league)).toMatchObject({
      basis: 'listings',
      sample: 3,
      low: 25,
      high: 27,
    });
    quick.observe(ring, league, [offer('a', 'matching0', 21)]);
    expect(quick.quote(ring, league)).toMatchObject({ sample: 3, low: 21, high: 27 });
  });
  it('uses current exchange rates even for cached offers and ignores unknown conversion rates', () => {
    const { quick, market } = setup();
    quick.observe(
      ring,
      league,
      ['a', 'b', 'c'].map((s) => offer(s, s, 2, 'chaos')),
    );
    const previous = market.rate.bind(market);
    const rate = vi
      .spyOn(market, 'rate')
      .mockImplementation((l, c) => (c === 'chaos' ? 13 : previous(l, c)));
    expect(quick.quote(ring, league)).toMatchObject({
      basis: 'listings',
      low: 26,
      high: 26,
    });
    rate.mockImplementation((l, c) => (c === 'chaos' ? undefined : previous(l, c)));
    expect(quick.quote(ring, league).basis).not.toBe('listings');
  });
  it('tracks a sparse but close anchor without inventing confidence or counting duplicate sellers', () => {
    const { quick } = setup();
    const cold = quick.quote(ring, league);
    quick.observe(ring, league, [
      offer('a', 'one', 30),
      offer('A', 'two', 30),
      offer('a', 'three', 30),
    ]);
    expect(quick.quote(ring, league)).toMatchObject({
      basis: 'model',
      confidence: 'low',
    });
    expect(quick.quote(ring, league).low!).toBeGreaterThan(cold.low!);
    quick.observe(ring, league, [offer('b', 'four', 3000)]);
    expect(quick.quote(ring, league)).toEqual(cold);
  });
  it('reads structured hybrid sides, rejects hidden or truncated mods, and never loses a special item state', () => {
    const hybrid = offer('a', 'hybrid', 12, 'exalted', {
      explicitMods: [...lines, mod('+10 to maximum Mana', 'Robust', 'P3')],
    });
    expect(hybrid.item.occupied).toEqual([1, 2]);
    const merged = offer('a', 'merged', 12, 'exalted', {
      explicitMods: [
        { ...lines[0], mods: [...lines[0]!.mods, { name: 'Second Group', tier: 'P2' }] },
        ...lines.slice(1),
      ],
    });
    expect(merged.item.occupied).toEqual([2, 2]);
    for (const fields of [
      { desecrated: true, desecratedMods: [] },
      { veiled: true },
      { duplicated: true },
      { explicitMods: [...lines, {}] },
      { fractured: true },
    ]) {
      expect(offer('a', 'missing', 2, 'exalted', fields).item.incompleteMods).toBe(true);
    }
    for (const fields of [
      { enchantMods: ['+2 to maximum Life'] },
      { desecratedMods: ['+7 to Strength'] },
      { duplicated: true },
      { sockets: [{}] },
      { explicitMods: [...lines, {}] },
    ]) {
      const { quick } = setup();
      quick.observe(
        ring,
        league,
        ['a', 'b', 'c'].map((s) => offer(s, s, 4, 'exalted', fields)),
      );
      expect(quick.quote(ring, league).basis).not.toBe('listings');
    }
  });
});
