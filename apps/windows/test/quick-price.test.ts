import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { CHAOS_ID, DIVINE_ID, EXALTED_ID } from '@vaaluation/trade-client';
import { parseFetchResponse } from '../../../packages/trade-client/src/validate';
import { LocalStore } from '../src/localStore';
import { QuickMarket, startLeague } from '../src/quickMarket';
import { QuickPrice } from '../src/quickPrice';
import { HOUR, makeSheet, parseUniques } from '../src/marketSheet';
import data from '../src/quick-data.json';

function parse(raw: string) {
  const result = parseItemText(raw);
  if (!result.ok) throw new Error(result.message);
  return result.item;
}
const stack = parse(
  'Класс предмета: Валюта\nРедкость: Валюта\nБожественная сфера\n--------\nРазмер стопки: 2/10',
);
const ring = parse(
  'Класс предмета: Кольца\nРедкость: Редкий\nГнев ветра\nКольцо с аметистом\n--------\nУровень предмета: 82\n--------\n+82 к максимуму здоровья\n+31% к сопротивлению огню\n+23% к сопротивлению молнии',
);
const belt = parse(
  'Item Class: Belts\nRarity: Unique\nHeadhunter\nHeavy Belt\n--------\nItem Level: 80\n--------\n+43 to maximum Life',
);
const epoch = Math.max(data.exchange.at, data.uniques.UniqueAccessories.at);
const store = new LocalStore(undefined);
const clock = () => epoch;
const rates = new QuickMarket(store, clock);
const quick = new QuickPrice(rates, store, clock);
it('shows consistent currency crosses only for a matching, fresh PoE 2 league', () => {
  const snapshot = rates.ticker(startLeague);
  expect(snapshot?.exPerDiv).toBe(rates.rate(startLeague, 'divine'));
  expect(snapshot?.exPerChaos).toBe(rates.rate(startLeague, 'chaos'));
  expect(snapshot?.chaosPerDiv).toBeCloseTo(snapshot!.exPerDiv / snapshot!.exPerChaos);
  expect(rates.ticker('unknown league')).toBeNull();
  expect(
    new QuickMarket(store, () => epoch + 25 * 3600000).ticker(startLeague),
  ).toBeNull();
});
const league = startLeague;
const market = (volume: Record<string, number>, name = league) => ({
  league: name,
  volume,
});
const observed = (seller: string, amount: number) =>
  parseFetchResponse({
    result: [
      {
        id: 'private-listing',
        listing: { account: { name: seller }, price: { amount, currency: 'exalted' } },
        item: {
          baseType: 'Amethyst Ring',
          name: 'Other Name',
          frameType: 2,
          identified: true,
          ilvl: 82,
          explicitMods: [
            { description: '+82 to maximum Life', domain: 'explicit', mods: [{}] },
            { description: '+31% to [Resistances|Fire Resistance]' },
            '+23% to Lightning Resistance',
          ],
        },
      },
    ],
  }).result[0]!;

describe('PoE 2 local estimates', () => {
  it('returns per-unit and total value without using a different league', () => {
    const quote = quick.quote(stack, league);
    expect(quote).toMatchObject({
      basis: 'exchange',
      quantity: 2,
      league,
      at: data.exchange.at,
    });
    expect(quote.low).toBeCloseTo(2 * rates.rate(league, 'divine')!);
    expect(quote.sample).toBeGreaterThan(1);
    expect(quote.divineRate).toEqual(quote.unit);
    expect(quote.chaosRate).toBeGreaterThan(0);
    expect(quick.quote(stack, 'Unknown League').divineRate).toBeUndefined();
    expect(quick.quote(stack, 'Unknown League').low).toBeUndefined();
    expect(rates.leagues().selected).toEqual(league);
  });
  it('keeps the volumes of intermediate conversions separate by league', () => {
    const { leagues } = makeSheet(
      [
        market({ [EXALTED_ID]: 300, [DIVINE_ID]: 3 }),
        market({ [EXALTED_ID]: 12, [CHAOS_ID]: 2 }),
        market({ [CHAOS_ID]: 8, x: 2 }),
        market({ [EXALTED_ID]: 4, [DIVINE_ID]: 1 }, 'Standard'),
      ],
      epoch,
    );
    expect(leagues[league]?.x).toEqual([24, 2]);
    expect(leagues[league]?.[DIVINE_ID]?.[0]).toBe(100);
    expect(leagues.Standard?.[DIVINE_ID]?.[0]).toBe(4);
  });
  it('uses the right unique and rejects sparse, stale and mixed-league pages', () => {
    const priced = quick.quote(belt, league);
    expect(priced).toMatchObject({ basis: 'unique', league });
    expect(priced.factors?.some((f) => f.label.includes('43'))).toBe(true);
    expect(priced.score).toBeGreaterThan(0);
    expect(priced.buildBonusPct).toBeUndefined();
    if (belt.kind !== 'equipment') throw new Error('Bad belt');
    expect(priced.low).toBe(rates.unique(belt, league, false)?.low);
    expect(quick.quote(belt, 'Standard').low).toBeUndefined();
    const old = () => epoch + 49 * HOUR;
    const stale = new QuickPrice(new QuickMarket(store, old), store, old);
    expect(stale.quote(stack, league).basis).toBe('unknown');
    expect(stale.quote(belt, league).low).toBeUndefined();
    const line = {
      name: 'Something',
      baseType: 'Ring',
      primaryValue: 2,
      listingCount: 4,
    };
    const body = { core: { primary: 'divine', rates: { exalted: 35 } }, lines: [line] };
    expect(parseUniques(body, league, epoch).lines['Something|Ring|0']).toEqual([70, 4]);
    expect(() => parseUniques({ ...body, lines: [line, line] }, league, epoch)).toThrow();
    expect(() =>
      parseUniques({ ...body, lines: [{ ...line, listingCount: 1 }] }, league, epoch),
    ).toThrow();
  });
  it('shares each completed hour across checks and honours retry-after', async () => {
    let now = data.exchange.at + HOUR;
    const marketRates = new QuickMarket(store, () => now);
    const markets = vi.fn(async () => [market({ [EXALTED_ID]: 400, [DIVINE_ID]: 2 })]);
    const client = { latestHour: () => now - HOUR, markets };
    await Promise.all(Array.from({ length: 50 }, () => marketRates.refresh(client)));
    expect(markets).toHaveBeenCalledTimes(1);
    expect(marketRates.exchange(stack, league)?.low).toBe(400);
    now += HOUR;
    markets.mockRejectedValueOnce({ retryAfterMs: 2 * HOUR });
    await marketRates.refresh(client);
    now += HOUR;
    await marketRates.refresh(client);
    expect(markets).toHaveBeenCalledTimes(2);
    expect(marketRates.exchange(stack, league)?.low).toBe(400);
  });
  it('learns from the actual PoE 2 nested descriptions without persisting game text or counting a seller twice', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cha-asks-'));
    try {
      const storage = new LocalStore(dir);
      let now = epoch;
      const make = () => new QuickPrice(rates, storage, () => now);
      const q = make();
      const a = observed('private-name', 15);
      expect(a.item.explicitMods?.[1]).toEqual('+31% to Fire Resistance');
      q.observe(ring, league, [a, a, observed('other', 16)]);
      expect(q.quote(ring, league).basis).not.toBe('listings');
      q.observe(ring, league, [observed('last', 17)]);
      expect(make().quote(ring, league)).toMatchObject({
        basis: 'listings',
        low: 15,
        high: 17,
        sample: 3,
      });
      expect(make().quote(ring, 'Standard').basis).not.toBe('listings');
      const disk = readFileSync(join(dir, 'gear-asks-v1.json'), 'utf8');
      expect(disk).not.toMatch(
        /private-name|private-listing|Other Name|Гнев ветра|Fire Resistance/,
      );
      now += 24 * HOUR;
      expect(q.quote(ring, league).basis).not.toBe('listings');
      expect(make().quote(ring, league).basis).not.toBe('listings');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
