import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import {
  StatIndex,
  TradeError,
  type TradeClient,
  type TradeQuery,
} from '@vaaluation/trade-client';
import { prepareCraft, simulateCraft } from '../src/craft';
import { craftReport } from '../src/craftMarket';
import type { PriceOptions } from '../src/preferences';

const rare = [
  'Класс предмета: Кольца',
  'Редкость: Редкий',
  'Гнев ветра',
  'Кольцо с аметистом',
  '--------',
  'Уровень предмета: 82',
  '--------',
  '+82 к максимуму здоровья',
  '+31% к сопротивлению огню',
  '+23% к сопротивлению молнии',
].join('\n');
const normal = 'Item Class: Rings\nRarity: Normal\nIron Ring\n--------\nItem Level: 82';
const magic =
  'Item Class: Rings\nRarity: Magic\nHale Iron Ring\n--------\nItem Level: 82\n--------\n+14 to maximum Life';
function parse(text: string) {
  const copy = parseItemText(text);
  if (!copy.ok) throw new Error(copy.message);
  return copy.item;
}
function prepare(text: string, options: PriceOptions = {}) {
  const result = prepareCraft(parse(text), options);
  if (typeof result === 'string') throw new Error(result);
  return result;
}
function market(prices = [100, 120, 125], extra: Record<string, number> = {}) {
  const search = vi.fn(async (_: string, input: TradeQuery) => ({
    id: input.query.stats[0]!.filters.some((f) => f.id === 'explicit.chaos')
      ? 'after'
      : 'before',
    result: ['a', 'b', 'c'],
  }));
  const client = {
    game: 'poe2',
    search,
    currencyRates: async () =>
      new Map(
        Object.entries({ chaos: 10, divine: 300, ...extra }).map(([id, median]) => [
          id,
          { median },
        ]),
      ),
    currencyRate: async () => null,
    getStatIndex: async () =>
      new StatIndex(
        [
          {
            label: 'Explicit',
            entries: [
              { type: 'explicit', text: '+#% to Chaos Resistance', id: 'explicit.chaos' },
              { type: 'explicit', text: '+# to maximum Life', id: 'explicit.life' },
              { type: 'explicit', text: '+#% to Fire Resistance', id: 'explicit.fire' },
              {
                type: 'explicit',
                text: '+#% to Lightning Resistance',
                id: 'explicit.lightning',
              },
            ],
          },
        ],
        { game: 'poe2' },
      ),
    fetchListings: async (_ids: string[], id: string) =>
      (id === 'after' ? prices : [1, 2, 3]).map((amount, i) => ({
        id: String(i),
        listing: { price: { amount, currency: 'exalted' }, account: { name: String(i) } },
        item: {},
      })),
  } as unknown as TradeClient;
  return { client, search };
}

describe('craft planner', () => {
  it('counts both lines of one advanced hybrid modifier as one occupied slot', () => {
    const item = [
      'Item Class: Boots',
      'Rarity: Rare',
      'Snow Step',
      'Rawhide Boots',
      '--------',
      'Item Level: 82',
      '--------',
      '{ Prefix Modifier "Hybrid" (Tier: 1) — Defence }',
      '40(39-42)% increased Evasion Rating',
      '+103(95-136) to Stun Threshold',
    ].join('\n');
    expect(prepare(item)).toMatchObject({ prefixes: 1, suffixes: 0 });
  });
  it('excludes occupied groups, honours level, resolves RU and magic bases', () => {
    const plan = prepare(rare);
    expect([plan.prefixes, plan.suffixes]).toEqual([1, 2]);
    expect(plan.text).toBe('+20% to Chaos Resistance');
    expect(plan.pool.some((m) => m.groups.includes('IncreasedLife'))).toBe(false);
    expect(prepare(rare.replace('82\n', '35\n')).pool.every((m) => m.level <= 35)).toBe(
      true,
    );
    expect(prepare(magic).item.baseType).toBe('Iron Ring');
    expect(prepare(magic).steps).toEqual(['aug', 'regal', 'exalted']);
    expect(prepare(normal).steps).toEqual(['transmute', 'aug', 'regal']);
    expect(prepare(rare, { maxSteps: 1 }).steps).toEqual(['exalted']);
  });
  it('stops at a full item, an occupied goal, an unknown affix and corrupted gear', () => {
    expect(
      prepareCraft(
        parse(
          rare + '\n+50 к максимуму маны\n+20 к меткости\n+30% к сопротивлению холоду',
        ),
      ),
    ).toContain('три префикса');
    expect(prepareCraft(parse(rare), { goal: 'life' })).toContain('Стоп');
    expect(prepareCraft(parse(rare + '\n+10 to Mystery Modifier'))).toContain('группу');
    expect(prepareCraft(parse(rare + '\n--------\nОсквернено'))).toContain('Стоп');
  });
  it('samples each available tier, stops when the target side fills and stays reproducible', () => {
    const plan = prepare(rare);
    const runs = simulateCraft(plan, 4000);
    expect(runs).toEqual(simulateCraft(plan, 4000));
    expect(runs[0]!.chance).toBeCloseTo(plan.target.size / plan.pool.length, 3);
    expect(runs[1]!.attempts).toBeCloseTo(
      plan.pool.filter((m) => m.prefix).length / plan.pool.length,
      3,
    );
    expect(runs[2]!.chance).toBeGreaterThan(runs[0]!.chance);
  });
  it('shows the offer median only for the target of an exact-base trade search and respects budget', async () => {
    const { client, search } = market();
    const report = await craftReport(client, rare, 'Standard', 'online', {
      budget: 1,
      threshold: 200,
    });
    expect(report.market?.[1]).toMatchObject({
      median: 120,
      min: 100,
      max: 125,
      count: 3,
    });
    expect(report.verdict).toBe('stop');
    expect(report.reason).toContain('ниже порога');
    expect(report.limit).toContain('превысит бюджет');
    expect(report.steps).toHaveLength(1);
    expect(report.maximum).toBe(1);
    expect(report.expensive).toBe(0);
    expect(search).toHaveBeenCalledTimes(2);
    const payload = search.mock.calls[1]![1].query;
    const before = search.mock.calls[0]![1].query.stats[0]!.filters;
    expect(before).toHaveLength(3);
    expect(before).toEqual(
      expect.arrayContaining([
        { id: 'explicit.life', value: { min: 74 } },
        { id: 'explicit.fire', value: { min: 28 } },
        { id: 'explicit.lightning', value: { min: 21 } },
      ]),
    );
    expect(payload.stats[0]!.filters.slice(0, 3)).toEqual(before);
    expect(payload.type).toBe('Amethyst Ring');
    expect(payload.status.option).toBe('online');
    expect(payload.stats[0]!.filters).toContainEqual({
      id: 'explicit.chaos',
      value: { min: 20 },
    });
    expect(JSON.stringify(payload)).not.toMatch(/[а-яё]/i);
  });
  it('never invents a price on sparse data, missing currency or failed search', async () => {
    const { client, search } = market([100, 110]);
    expect(await craftReport(client, rare, 'Standard', 'online')).toMatchObject({
      verdict: 'unknown',
      expensive: null,
      estimate: null,
    });
    expect((await craftReport(client, normal, 'Standard', 'online')).reason).toContain(
      'Нет курса',
    );
    search.mockRejectedValueOnce(new Error('unavailable'));
    const fallback = await craftReport(client, rare, 'Standard', 'online');
    expect(fallback.verdict).toBe('unknown');
    expect(fallback.steps?.[0]).toMatchObject({ orb: 'Сфера возвышения', id: 'exalted' });
  });
  it('compares the expected return with the minimum chance before recommending a step', async () => {
    const { client, search } = market([3000, 3500, 4000]);
    const report = await craftReport(client, rare, 'Standard', 'online', {
      minChance: 50,
    });
    expect(report.verdict).toBe('stop');
    expect(report.reason).toContain('Шанс ниже');
    expect(report.reasonCode).toBe('min_chance');
    expect(search).not.toHaveBeenCalled();
    const risky = await craftReport(client, rare, 'Standard', 'online');
    expect(risky).toMatchObject({ verdict: 'risk', reasonCode: 'risk' });
    expect(risky.estimate).toBeGreaterThan(0);
    expect(risky.expensive).toBe(risky.chance);
    expect(risky.expensive).toBeLessThan(0.5);
  });
  it('skips all remaining quotes if the unchanged item is already valuable enough', async () => {
    const { client, search } = market();
    const report = await craftReport(client, rare, 'Standard', 'online', {
      threshold: 2,
    });
    expect(report).toMatchObject({
      verdict: 'stop',
      reasonCode: 'already_valuable',
      market: [{ median: 2 }],
    });
    expect(report.estimate).toBeUndefined();
    expect(report.expensive).toBeUndefined();
    expect(search).toHaveBeenCalledTimes(1);
  });
  it('distinguishes a loss from a failed lookup and blocked equipment', async () => {
    const { client } = market([4, 5, 6]);
    const loss = await craftReport(client, rare, 'Standard', 'online', { threshold: 4 });
    expect(loss).toMatchObject({ verdict: 'stop', reasonCode: 'not_profitable' });
    expect(loss.estimate).toBeLessThan(0);
    const { client: few } = market([4, 5]);
    expect(await craftReport(few, rare, 'Standard', 'online')).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'missing_prices',
    });
    expect(
      await craftReport(client, rare + '\n--------\nОсквернено', 'Standard', 'online'),
    ).toMatchObject({
      verdict: 'stop',
      reasonCode: 'blocked',
    });
  });
  it('keeps odds, costs and steps available offline without fetching exchange, stats or prices', async () => {
    const client = { game: 'poe2' } as TradeClient;
    const local = await craftReport(client, rare, '', 'online', {}, undefined, true);
    expect(local).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'rate_limited',
      maximum: 3,
      market: [],
    });
    expect(local.chance).toBeGreaterThan(0);
    expect(local.expensive).toBeUndefined();
    expect(local.steps).toHaveLength(3);
  });
  it('does not probe single exchange rates or send more searches after HTTP 429', async () => {
    const { client, search } = market();
    const limited = new TradeError('rate_limited', 'limit', 580000, undefined, 'server');
    const single = vi.spyOn(client, 'currencyRate');
    vi.spyOn(client, 'currencyRates').mockRejectedValue(limited);
    expect(await craftReport(client, magic, 'Standard', 'online')).toMatchObject({
      verdict: 'unknown',
      retryAfterMs: 580000,
      rateSource: 'server',
    });
    expect(single).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    search.mockRejectedValueOnce(limited);
    expect(await craftReport(client, rare, 'Standard', 'online')).toMatchObject({
      verdict: 'unknown',
      retryAfterMs: 580000,
    });
    expect(search).toHaveBeenCalledTimes(1);
  });
});
