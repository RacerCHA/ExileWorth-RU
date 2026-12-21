import { describe, expect, it, vi } from 'vitest';
import { TradeClient, type FetchLike } from '@vaaluation/trade-client';
import { PriceCheckEngine } from '../src/engine';

describe('Windows price check on Path of Exile 2', () => {
  it('uses trade2 leagues, search and fetch, and prices in exalted', async () => {
    const calls: string[] = [];
    const statuses: string[] = [];
    const fetch: FetchLike = async (url, init) => {
      const { pathname, search } = new URL(url);
      calls.push(pathname + search);
      let body: unknown = { result: [] };
      if (pathname === '/api/trade2/data/leagues') {
        body = {
          result: [
            { id: 'Standard', realm: 'poe2', text: 'Standard' },
            { id: 'Hardcore', realm: 'poe2', text: 'Hardcore' },
            { id: 'Vaal Ascent', realm: 'poe2', text: 'Vaal Ascent' },
          ],
        };
      } else if (pathname === '/api/trade2/data/static') {
        body = { result: [{ id: 'Currency', entries: [] }] };
      } else if (pathname === '/api/trade2/data/stats') {
        body = {
          result: [
            {
              label: 'Explicit',
              entries: [
                {
                  id: 'explicit.stat_3299347043',
                  text: '# to maximum Life',
                  type: 'explicit',
                },
              ],
            },
          ],
        };
      } else if (pathname === '/api/trade2/data/items') {
        body = { result: [{ entries: [{ type: 'Sapphire Ring' }] }] };
      } else if (pathname === '/api/trade2/search/poe2/Vaal%20Ascent') {
        const query = JSON.parse(init?.body ?? '{}');
        statuses.push(query.query.status.option);
        expect(query.query.type).toBeUndefined();
        expect(query.query.filters).toMatchObject({
          type_filters: { filters: { category: { option: 'accessory.ring' } } },
        });
        expect(query.query.stats[0].filters).toEqual([
          { id: 'explicit.stat_3299347043', value: { min: 70 } },
        ]);
        body = { id: 'q2', result: ['x', 'y'], total: 2 };
      } else if (pathname === '/api/trade2/fetch/x,y') {
        body = {
          result: ['x', 'y'].map((id, index) => ({
            id,
            item: {},
            listing: {
              account: { name: `Seller ${id}` },
              price: { amount: 30 + index * 10, currency: 'exalted' },
            },
          })),
        };
      } else if (pathname === '/api/trade2/exchange/poe2/Vaal%20Ascent') {
        body = { id: 'rates', result: [] };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(body),
      };
    };
    const client = new TradeClient({ fetch, userAgent: 'ExileWorth/test', game: 'poe2' });
    const engine = new PriceCheckEngine(client);
    const leagues = await engine.leagues(null);
    expect(leagues.selected).toBe('Vaal Ascent');

    await client.preparePriceCheck();
    expect(calls).toContain('/api/trade2/data/items');
    expect(calls).toContain('/api/trade2/data/stats');
    const warmed = calls.length;
    const result = await engine.check(
      'Item Class: Rings\nRarity: Rare\nVortex Loop\nSapphire Ring\n--------\nRequires: Level 52\n--------\nItem Level: 79\n--------\n+70 to maximum Life',
      null,
      null,
    );
    expect(
      calls.slice(warmed).filter((path) => /data\/(items|stats)/.test(path)),
    ).toEqual([]);
    expect(result.selected).toBe('Vaal Ascent');
    expect(result.iconName).toBe('Sapphire Ring');
    expect(result.tradeUrl).toBe(
      'https://www.pathofexile.com/trade2/search/poe2/Vaal%20Ascent/q2',
    );
    expect(result.listings.map(({ amount, currency }) => [amount, currency])).toEqual([
      [30, 'exalted'],
      [40, 'exalted'],
    ]);
    // No chaos/divine rates are listed, so the median stays in exalted.
    expect(result.typical).toEqual({
      amount: 30,
      currency: 'exalted',
      chaos: null,
      base: 'exalted',
    });
    expect(calls).toContain('/api/trade2/fetch/x,y?query=q2&realm=poe2');
    expect(calls.every((call) => call.startsWith('/api/trade2/'))).toBe(true);
    // PoE 2 counts Instant Buyout listings by default, so whisper-only bait
    // prices cannot drag the result down; the seller filter can be changed.
    expect(result.status).toBe('securable');
    const inPerson = await engine.check(null, null, null, undefined, undefined, 'online');
    expect(inPerson.iconName).toBe(result.iconName);
    expect(inPerson.status).toBe('online');
    const both = await engine.check(null, null, null, undefined, undefined, 'available');
    expect(both.status).toBe('available');
    vi.useFakeTimers();
    try {
      vi.spyOn(client, 'cachedRates').mockReturnValue(null);
      vi.spyOn(client, 'currencyRates').mockReturnValue(new Promise(() => {}));
      const pending = engine.check(null, null, null);
      await vi.advanceTimersByTimeAsync(0);
      expect((await pending).typical).toEqual(result.typical);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
    const invalid = await engine.check(null, null, null, undefined, undefined, 'bogus');
    expect(invalid.status).toBe('securable');
    // The repeated Instant Buyout search is served from the client's cache.
    expect(statuses).toEqual(['securable', 'online', 'available']);
  });
});
