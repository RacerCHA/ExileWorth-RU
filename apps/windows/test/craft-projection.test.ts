import { describe, expect, it, vi } from 'vitest';
import type { TradeClient } from '@vaaluation/trade-client';
import { parseItemText } from '@vaaluation/item-parser';
import { prepareCraft } from '../src/craft';
import { craftStep } from '../src/craftStep';
import type { CraftView } from '../src/craftMarket';
import { projectCraft } from '../src/craftProjection';
import { QuickPrice } from '../src/quickPrice';
import { QuickMarket, startLeague } from '../src/quickMarket';
import { LocalStore } from '../src/localStore';
import data from '../src/quick-data.json';

const text = [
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

function planForRing() {
  const item = parseItemText(
    'Item Class: Rings\nRarity: Normal\nIron Ring\n--------\nItem Level: 82',
  );
  if (!item.ok) throw Error(item.message);
  const plan = prepareCraft(item.item);
  if (typeof plan === 'string') throw Error(plan);
  return plan;
}

const steps = [
  { id: 'transmute', orb: 'transmute', cost: 1, chance: 0.1, conditional: 0.1 },
  { id: 'aug', orb: 'aug', cost: 2, chance: 0.1, conditional: 0 },
  { id: 'regal', orb: 'regal', cost: 3, chance: 0.25, conditional: 1 / 6 },
];
const comparison: CraftView = {
  verdict: 'risk',
  reason: 'Проверка',
  reasonCode: 'risk',
  chance: 0.25,
  expected: 5.5,
  steps,
  market: [
    { label: 'Сейчас', median: 10, count: 3, min: 8, max: 12 },
    { label: 'Редкая', median: 70, count: 4, min: 60, max: 90 },
    { label: 'Волшебная', median: 20, count: 3, min: 15, max: 25 },
  ],
};
describe('craft price preview', () => {
  it('uses the same primary estimate on a cold start, never as a spending signal', async () => {
    const store = new LocalStore(undefined);
    const clock = () => data.exchange.at;
    const quick = new QuickPrice(new QuickMarket(store, clock), store, clock);
    const search = vi.fn();
    const client = { game: 'poe2', search } as unknown as TradeClient;
    const strict = quick.context(startLeague, true);
    const preview = quick.context(startLeague).value;
    const view = await craftStep(client, text, startLeague, 'online', {}, undefined, {
      ...strict,
      mode: 'quick',
      preview,
    });
    const parsed = parseItemText(text);
    if (!parsed.ok) throw Error('missing equipment');
    const before = quick.quote(parsed.item, startLeague);
    expect(view).toMatchObject({
      verdict: 'unknown',
      reasonCode: 'missing_prices',
      market: [],
      projection: {
        basis: 'model',
        uncertain: true,
        before: { price: before.suggested, low: before.low, high: before.high },
      },
    });
    expect(view.projection?.success.price).toBeGreaterThan(0);
    expect(view.projection?.breakEven).toBeCloseTo(
      before.suggested! + view.expected! / view.chance!,
    );
    expect(view.estimate).toBeUndefined();
    expect(view.expensive).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
  it('weights the price conditional on the first successful step and includes zero-chance costs', () => {
    const projection = projectCraft(planForRing(), comparison, false)!;
    expect(projection).toMatchObject({
      basis: 'trade',
      uncertain: false,
      before: { price: 10 },
      success: { low: 42, price: 50, high: 64 },
      missChance: 0.75,
      breakEven: 32,
      paths: [
        { step: 1, spent: 1, probability: 0.1, rarity: 'magic' },
        { step: 3, spent: 6, probability: 0.15, rarity: 'rare' },
      ],
    });
    expect(projection.netLow).toBeCloseTo(0.25 * (42 - 12) - 5.5);
    expect(projection.netHigh).toBeCloseTo(0.25 * (64 - 8) - 5.5);
  });
  it('preserves strict comparisons and never fills in missing live prices with the model', () => {
    const fallback = vi.fn(() => ({ basis: 'model', low: 1, high: 10, suggested: 3 }));
    expect(projectCraft(planForRing(), comparison, true, fallback)?.basis).toBe(
      'history',
    );
    expect(
      projectCraft(
        planForRing(),
        { ...comparison, market: comparison.market!.slice(0, 2) },
        false,
        fallback,
      ),
    ).toBeUndefined();
    expect(
      projectCraft(
        planForRing(),
        { ...comparison, market: comparison.market!.map((r) => ({ ...r, count: 2 })) },
        false,
        fallback,
      ),
    ).toBeUndefined();
    expect(fallback).not.toHaveBeenCalled();
  });
  it('does not turn a replacement cost or missing exchange rate into a break-even price', () => {
    const sample = {
      ...comparison,
      market: [],
      steps: steps.map((s) => ({ ...s, cost: null })),
    };
    expect(
      projectCraft(planForRing(), sample, true, () => ({
        basis: 'materials',
        low: 1,
        high: 2,
        suggested: 1,
      })),
    ).toBeUndefined();
    const withNoRate = projectCraft(planForRing(), sample, true, () => ({
      basis: 'model',
      low: 2,
      high: 9,
      suggested: 4,
    }));
    expect(withNoRate?.paths[0]?.spent).toBeNull();
    expect(withNoRate?.uncertain).toBe(true);
    expect(withNoRate?.breakEven).toBeUndefined();
    expect(withNoRate?.netHigh).toBeUndefined();
  });
});
