import { describe, expect, it, vi } from 'vitest';
import type { EquipmentItem } from '@vaaluation/shared-types';
import { TradeError, type TradeClient } from '@vaaluation/trade-client';
import { craftStep } from '../src/craftStep';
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
const mana = rare + '\n+20 к максимуму маны';
const chaos = '\n+24% к сопротивлению хаосу';
const normal = 'Item Class: Rings\nRarity: Normal\nIron Ring\n--------\nItem Level: 82';
const magic =
  'Item Class: Rings\nRarity: Magic\nHale Iron Ring\n--------\nItem Level: 82\n--------\n+14 to maximum Life';

function run(
  text: string,
  previous?: unknown,
  options: PriceOptions = {},
  overrides: Partial<Parameters<typeof craftStep>[6]> = {},
  league = 'Standard',
  client: TradeClient = { game: 'poe2' } as TradeClient,
) {
  return craftStep(client, text, league, 'online', options, undefined, {
    previous,
    rate: () => 1,
    score: (item) => item.modifiers.length * 10,
    value: () => ({ low: 2, high: 6, basis: 'materials' }),
    ...overrides,
  });
}

describe('guided crafting', () => {
  it('only charges the new affix once, keeps the goal and stops after a hit', async () => {
    const start = await run(rare);
    expect(start).toMatchObject({
      target: 'Сопротивление хаосу ≥ 20% · суффикс',
      local: true,
      spent: 0,
      budget: 10,
      maximum: 3,
      scoreBefore: 30,
      scoreTarget: 40,
    });
    expect(start.steps![0]!.chance).toBe(start.steps![0]!.conditional);
    expect(start.steps![1]!.conditional).toBeGreaterThan(0);
    expect(start.steps![1]!.chance).toBeGreaterThan(start.steps![0]!.chance);
    const next = await run(mana, JSON.parse(JSON.stringify(start.session)));
    expect(next).toMatchObject({
      target: start.target,
      spent: 1,
      budget: 9,
      maximum: 2,
      changes: [{ outcome: 'better', before: 30, after: 40, cost: 1 }],
    });
    const repeated = await run(mana, next.session);
    expect(repeated).toMatchObject({ spent: 1, changes: next.changes });
    const end = await run(mana + chaos, repeated.session);
    expect(end).toMatchObject({
      verdict: 'stop',
      reasonCode: 'goal_hit',
      spent: 2,
      budget: 8,
    });
    expect(end.changes![1]).toMatchObject({ outcome: 'hit', added: chaos.trim() });
    expect(end.steps).toBeUndefined();
    expect((await run(mana + chaos, end.session)).reasonCode).toBe('goal_hit');
  });
  it('stops on a weak tier, full side, last slot, depleted budget or exhausted step limit', async () => {
    const start = await run(rare);
    expect((await run(rare + chaos.replace('24', '12'), start.session)).reasonCode).toBe(
      'goal_lost',
    );
    expect(
      (await run(rare + '\n+20% к сопротивлению холоду', start.session)).reasonCode,
    ).toBe('blocked');
    const full = mana + '\n+20 к меткости';
    expect(await run(full + chaos, (await run(full)).session)).toMatchObject({
      spent: 1,
      reasonCode: 'goal_hit',
    });
    expect((await run(mana, start.session, { budget: 1 })).reasonCode).toBe(
      'over_budget',
    );
    expect((await run(mana, start.session, { maxSteps: 1 })).reasonCode).toBe(
      'step_limit',
    );
  });
  it('does not link a replacement, a stale plan, multiple additions or a different league', async () => {
    const { session } = await run(rare);
    for (const text of [
      mana.replace('Гнев ветра', 'Страж зимы'),
      mana.replace('82\n', '81\n'),
      mana.replace('+31%', '+30%'),
      mana + chaos,
    ])
      expect((await run(text, session)).changes).toEqual([]);
    expect((await run(mana, session, {}, {}, 'Hardcore')).changes).toEqual([]);
    expect(
      (await run(mana, { ...session, last: Date.now() - 3_600_000 })).changes,
    ).toEqual([]);
    expect(
      (await run(mana, { ...session, next: { orb: 'other', cost: -1 } })).changes,
    ).toEqual([]);
  });
  it('requires confirmation when the base lacks a persistent rare name', async () => {
    const start = await run(normal);
    const candidate = await run(magic, start.session);
    expect(candidate).toMatchObject({
      reasonCode: 'confirm_step',
      session: start.session,
      confirmOrb: 'Сфера превращения',
    });
    const confirmed = await run(magic, candidate.session, {}, { confirm: true });
    expect(confirmed).toMatchObject({ spent: 1, reasonCode: 'goal_lost' });
    expect(await run(magic)).toMatchObject({ spent: 0, changes: [] });
  });
  it('uses the build score to choose a target and can recognise a weaker result', async () => {
    const score = (item: EquipmentItem) =>
      item.modifiers.some((m) => m.text.includes('Cold Resistance'))
        ? 80
        : 60 - item.modifiers.length;
    const start = await run(rare, undefined, {}, { score });
    expect(start.target).toContain('холоду');
    const next = await run(mana, start.session, {}, { score });
    expect(next).toMatchObject({ target: start.target, changes: [{ outcome: 'worse' }] });
  });
  it('never sends a trade request or uses replacement cost as a selling price', async () => {
    const search = vi.fn(),
      getStatIndex = vi.fn(),
      currencyRates = vi.fn();
    const client = {
      game: 'poe2',
      search,
      getStatIndex,
      currencyRates,
    } as unknown as TradeClient;
    const report = await run(normal, undefined, {}, {}, 'Standard', client);
    expect(report).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'missing_prices',
      market: [],
    });
    expect(report.estimate).toBeUndefined();
    expect(report.expensive).toBeUndefined();
    expect(report.steps?.map((s) => s.id)).toEqual(['transmute', 'aug', 'regal']);
    expect(search).not.toHaveBeenCalled();
    expect(currencyRates).not.toHaveBeenCalled();
    expect(getStatIndex).not.toHaveBeenCalled();
  });
  it('shows odds without fabricating a price when an exchange rate is missing', async () => {
    const report = await run(normal, undefined, {}, { rate: () => undefined });
    expect(report).toMatchObject({ verdict: 'unknown', reasonCode: 'missing_prices' });
    expect(report.chance).toBeGreaterThan(0);
    expect(report.expected).toBeUndefined();
    expect(report.steps?.[0]?.cost).toBeNull();
    const confirmed = await run(magic, report.session, {}, { confirm: true });
    expect(confirmed.spent).toBeNull();
  });
  it('distinguishes uncertain ranges, profitable risk and a confirmed loss', async () => {
    const price =
      (low: number, high: number, confidence = 'medium') =>
      (item: EquipmentItem) =>
        item.modifiers.some((m) => m.text.includes('Chaos Resistance'))
          ? { basis: 'listings', low, high, confidence }
          : { basis: 'listings', low: 1, high: 2, confidence };
    expect(await run(rare, undefined, {}, { value: price(30, 5000) })).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'uncertain',
      expensive: null,
    });
    expect(
      await run(rare, undefined, {}, { value: price(3000, 5000, 'low') }),
    ).toMatchObject({ verdict: 'unknown', reasonCode: 'uncertain' });
    const risk = await run(rare, undefined, {}, { value: price(3000, 5000) });
    expect(risk).toMatchObject({
      verdict: 'risk',
      reasonCode: 'risk',
      expensive: risk.chance,
    });
    expect(risk.estimate).toBeGreaterThan(0);
    expect(await run(rare, undefined, {}, { value: price(1, 3) })).toMatchObject({
      verdict: 'stop',
      reasonCode: 'not_profitable',
    });
  });
  it('retains the current step on a failed manual market comparison', async () => {
    const start = await run(rare);
    const client = {
      game: 'poe2',
      getStatIndex: async () => {
        throw new TradeError('rate_limited', 'limit', 580000, undefined, 'server');
      },
    } as unknown as TradeClient;
    const failed = await run(
      rare,
      start.session,
      {},
      { mode: 'trade' },
      'Standard',
      client,
    );
    expect(failed).toMatchObject({
      reasonCode: 'rate_limited',
      retryAfterMs: 580000,
      local: false,
    });
    expect(await run(mana, failed.session)).toMatchObject({ spent: 1, budget: 9 });
  });
});

describe('craft route safeguards', () => {
  it('retains the budget after editing the target and after a confirmed extra orb past a stop', async () => {
    const start = await run(rare);
    const step = await run(mana, start.session);
    const changed = await run(mana, step.session, { goal: 'resist', topTiers: 1 });
    expect(changed).toMatchObject({ spent: 1, budget: 9, maximum: 2 });
    const stop = await run(mana, changed.session, { budget: 1 });
    expect(await run(mana, stop.session, { budget: 1 })).toMatchObject({
      spent: 1,
      budget: 0,
      reasonCode: 'over_budget',
    });
    const extra = mana + '\n+20 к меткости';
    const candidate = await run(extra, stop.session, { budget: 1 });
    expect(candidate.reasonCode).toBe('confirm_step');
    const accepted = await run(
      extra,
      candidate.session,
      { budget: 1 },
      { confirm: true },
    );
    expect(accepted).toMatchObject({ spent: 2, budget: 0, reasonCode: 'over_budget' });
    expect((await run(extra, accepted.session, { budget: 1 })).spent).toBe(2);
  });
  it('never counts Augmentation twice when the desired side is locked until Regal', async () => {
    const result = await run(
      magic,
      undefined,
      { goal: 'mana' },
      { rate: (id) => (id === 'aug' ? 0.1 : undefined) },
    );
    expect(result.reasonCode).toBe('missing_prices');
    expect(result.steps?.map((s) => s.id)).toEqual(['aug', 'regal', 'exalted']);
    expect(result.steps?.[0]?.conditional).toBe(0);
    expect(result.steps?.[1]?.conditional).toBeGreaterThan(0);
    expect(result.steps?.[1]?.cost).toBeNull();
    const priced = await run(
      magic,
      undefined,
      { goal: 'mana', budget: 0.3 },
      { rate: (id) => (id === 'aug' ? 0.1 : 0.2) },
    );
    expect(priced.steps?.map((s) => s.id)).toEqual(['aug', 'regal']);
    expect(priced.maximum).toBe(0.3);
  });
  it('does not present a positive return when either local estimate has low confidence', async () => {
    for (const lowBefore of [true, false]) {
      const report = await run(
        rare,
        undefined,
        {},
        {
          value: (item) => {
            const target = item.modifiers.some((m) =>
              m.text.includes('Chaos Resistance'),
            );
            return {
              basis: 'listings',
              low: target ? 4000 : 1,
              high: target ? 6000 : 3,
              confidence: lowBefore !== target ? 'low' : 'medium',
            };
          },
        },
      );
      expect(report).toMatchObject({ verdict: 'unknown', reasonCode: 'uncertain' });
      expect(report.expensive).toBeUndefined();
      expect(report.estimate).toBeUndefined();
    }
  });
  it('converts chaos and divine before selecting one cheapest price per seller', async () => {
    const { StatIndex } = await import('@vaaluation/trade-client');
    const rates = vi.fn(
      async () =>
        new Map([
          ['chaos', { median: 5 }],
          ['divine', { median: 300 }],
        ]),
    );
    const search = vi.fn(async () => ({ id: 'sample', result: ['a', 'b', 'c', 'd'] }));
    const listing = (currency: string, amount: number, name: string) => ({
      id: name,
      listing: { price: { amount, currency }, account: { name } },
      item: {},
    });
    const fetch = vi.fn(async () => [
      listing('divine', 1, 'seller1'),
      listing('chaos', 1, 'Seller1'),
      listing('divine', 0.1, 'seller2'),
      listing('exalted', 15, 'seller3'),
    ]);
    const client = {
      game: 'poe2',
      currencyRates: rates,
      search,
      getStatIndex: async () =>
        new StatIndex(
          [
            {
              label: 'Explicit',
              entries: [
                {
                  type: 'explicit',
                  text: '+#% to Chaos Resistance',
                  id: 'explicit.chaos',
                },
              ],
            },
          ],
          { game: 'poe2' },
        ),
      fetchListings: fetch,
    } as unknown as TradeClient;
    const runTrade = (rate: (id: string) => number | undefined) =>
      run(
        rare,
        undefined,
        { threshold: 10 },
        { mode: 'trade', rate },
        'Standard',
        client,
      );
    const live = await runTrade(() => undefined);
    expect(live).toMatchObject({
      reasonCode: 'already_valuable',
      market: [{ min: 5, max: 30, median: 15, count: 3 }],
    });
    expect(rates).toHaveBeenCalledWith('Standard', ['divine', 'chaos'], 'exalted');
    const cached = await runTrade((id) =>
      id === 'divine' ? 300 : id === 'chaos' ? 5 : undefined,
    );
    expect(cached.market).toEqual(live.market);
    expect(rates).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(2);
    fetch.mockResolvedValueOnce([]);
    const sparse = await runTrade(() => 1);
    expect(sparse).toMatchObject({
      reasonCode: 'missing_prices',
      estimate: null,
      expensive: null,
    });
    expect(search).toHaveBeenCalledTimes(3);
    fetch.mockResolvedValueOnce([1, 2, 3].map((n) => listing('exalted', n, String(n))));
    fetch.mockResolvedValueOnce(
      [2, 3000, 3500].map((n) => listing('exalted', n, String(n))),
    );
    const uncertain = await runTrade(() => 1);
    expect(uncertain.estimate).toBeGreaterThan(0);
    expect(uncertain).toMatchObject({ verdict: 'unknown', reasonCode: 'uncertain' });
  });
});
