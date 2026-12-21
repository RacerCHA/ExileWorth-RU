import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { DIVINE_ID } from '@vaaluation/trade-client';
import { feeds, validBuilds, validMarket, type DailyMarket } from '../src/dailyData';
import { QuickMarket, startLeague as league } from '../src/quickMarket';
import { QuickPrice } from '../src/quickPrice';
import { HOUR } from '../src/marketSheet';
import builds from '../src/poe2-build-meta.json';
import data from '../src/quick-data.json';

function parse(text: string) {
  const r = parseItemText(text);
  if (!r.ok) throw Error(r.message);
  return r.item;
}
const bow = parse(
  'Item Class: Bows\nRarity: Rare\nDoom Arc\nCrude Bow\n--------\nItem Level: 82\n--------\n+4 to Level of all Projectile Skills\n15% increased Attack Speed\n120% increased Physical Damage',
);
const belt = parse(
  'Item Class: Belts\nRarity: Unique\nHeadhunter\nHeavy Belt\n--------\nItem Level: 80\n--------\n+43 to maximum Life',
);
const epoch =
  Math.ceil(
    Math.max(
      data.exchange.at,
      Date.parse(builds.capturedAt),
      ...Object.values(data.uniques).map((p) => p.at),
    ) / HOUR,
  ) *
    HOUR +
  HOUR;

function fixture() {
  const cache = new Map<string, unknown>();
  const store = {
    read: (name: string) => cache.get(name),
    write: (name: string, value: unknown) => {
      cache.set(name, value);
    },
  };
  let time = epoch;
  const clock = () => time;
  const newer = structuredClone(builds);
  newer.capturedAt = new Date(epoch).toISOString().slice(0, 10);
  newer.builds.find((b) => b.class === 'Deadeye')!.skillPct = 1;
  const { exchange, history, uniques } = structuredClone(data);
  const market = { league, exchange, history, uniques } as unknown as DailyMarket;
  const offset = epoch - exchange.at;
  for (const hour of [market.exchange, ...market.history]) hour.at += offset;
  market.exchange.leagues[league]![DIVINE_ID] = [435.5, 500];
  market.uniques.UniqueAccessories.at = epoch;
  market.uniques.UniqueAccessories.lines['Headhunter|Heavy Belt|0'] = [1234, 11];
  const fetcher = vi.fn(async (url: string) =>
    Response.json(url === feeds.market ? market : newer),
  );
  const open = () => {
    const rates = new QuickMarket(store, clock, fetcher);
    return { rates, quick: new QuickPrice(rates, store, clock) };
  };
  return {
    advance: (n: number) => {
      time += n;
    },
    open,
    market,
    newer,
    fetcher,
    cache,
    ...open(),
  };
}
describe('daily data for both overlay clients', () => {
  it('switches real price inputs without restarting, fetches once and persists across restarts', async () => {
    const { rates, quick, fetcher, open, newer } = fixture();
    const before = quick.quote(bow, league);
    expect(quick.quote(belt, league).low).not.toBe(1234);
    const started = rates.refreshDaily();
    expect(quick.quote(bow, league)).toEqual(before);
    await Promise.all([started, rates.refreshDaily()]);
    const changed = quick.quote(bow, league);
    expect(changed.score).toBeLessThan(before.score!);
    expect(changed.buildDate).toBe(newer.capturedAt.split('-').reverse().join('.'));
    expect(changed.divineRate).toBe(435.5);
    expect(quick.quote(belt, league).low).toBe(1234);
    const reopened = open();
    await reopened.rates.refreshDaily();
    expect(reopened.quick.quote(bow, league)).toEqual(changed);
    expect(fetcher.mock.calls.map((c) => c[0]).sort()).toEqual(
      Object.values(feeds).sort(),
    );
  });
  it('keeps independently verified data through a broken download, timeout and regression', async () => {
    const { rates, quick, advance, fetcher } = fixture();
    await rates.refreshDaily();
    advance(24 * HOUR);
    const previous = quick.quote(bow, league);
    fetcher
      .mockRejectedValueOnce(Error('timeout'))
      .mockResolvedValueOnce(Response.json({ league }));
    await rates.refreshDaily();
    expect(quick.quote(bow, league)).toEqual(previous);
    advance(HOUR);
    fetcher
      .mockResolvedValueOnce(Response.json(builds))
      .mockResolvedValueOnce(Response.json(data));
    await rates.refreshDaily();
    expect(quick.quote(bow, league).score).toBe(previous.score);
    expect(rates.modelSheet.at).toBe(epoch);
    expect(fetcher).toHaveBeenCalledTimes(6);
    advance(36 * 24 * HOUR);
    expect(quick.quote(bow, league).build).toBeUndefined();
    expect(quick.quote(bow, league).low).toBeUndefined();
  });
  it('does not replace a more recent direct rate and still accepts a newer unique page', async () => {
    const { market, cache, open, advance } = fixture();
    const direct = structuredClone(market.exchange);
    direct.at += HOUR;
    direct.leagues[league]![DIVINE_ID] = [500, 200];
    cache.set('hourly-v1', direct);
    advance(HOUR);
    const { rates, quick } = open();
    await rates.refreshDaily();
    expect(rates.rate(league, 'divine')).toBe(500);
    expect(quick.quote(belt, league).low).toBe(1234);
  });
  it('rejects foreign, truncated, future, malformed or oversized data', async () => {
    const { market, newer, fetcher, rates } = fixture();
    expect(validMarket(market, epoch)).toBe(true);
    expect(validMarket({ ...market, league: 'Standard' }, epoch)).toBe(false);
    expect(validMarket(market, epoch - HOUR)).toBe(false);
    expect(validMarket({ ...market, history: [market.exchange] }, epoch)).toBe(false);
    market.exchange.leagues[league]![DIVINE_ID] = [-8, 10];
    expect(validMarket(market, epoch)).toBe(false);
    expect(validBuilds(newer, epoch)).toBe(true);
    expect(validBuilds({ ...newer, league: 'Different' }, epoch)).toBe(false);
    expect(validBuilds({ ...newer, builds: newer.builds.slice(0, 6) }, epoch)).toBe(
      false,
    );
    expect(validBuilds({ ...newer, capturedAt: '2026-02-31' }, epoch)).toBe(false);
    fetcher.mockResolvedValueOnce(
      new Response(' '.repeat(65537) + JSON.stringify(newer)),
    );
    await rates.refreshDaily();
    expect(rates.daily.builds).toEqual(builds);
    expect(rates.daily.market).toBeUndefined();
  });
});
