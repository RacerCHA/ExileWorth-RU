import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TradeClient, TradeLimits, RateLimitPolicy } from '../src';
const query = {
  query: { status: { option: 'online' as const }, stats: [] },
  sort: { price: 'asc' as const },
};
const response = (
  values: Record<string, string> = {},
  status = 200,
  body = '{"id":"abc","result":[],"total":0}',
) => ({
  ok: status === 200,
  status,
  headers: { get: (k: string) => values[k] ?? null },
  text: async () => body,
});
describe('trade request scheduling', () => {
  it('combines identical checks and rechecks capacity before sending the next search', async () => {
    let calls = 0;
    const client = new TradeClient({
      userAgent: 'test',
      fetch: async () => {
        calls++;
        return response({
          'x-rate-limit-ip': '1:10:60',
          'x-rate-limit-ip-state': '1:10:0',
        });
      },
    });
    const results = await Promise.allSettled([
      client.search('A', query),
      client.search('A', query),
      client.search('B', query),
    ]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected']);
    expect(calls).toBe(1);
  });
  it('releases failed in-flight requests', async () => {
    let calls = 0;
    const client = new TradeClient({
      userAgent: 'test',
      fetch: async () => {
        if (!calls++) throw new Error('offline');
        return response();
      },
    });
    await expect(client.search('A', query)).rejects.toMatchObject({ code: 'network' });
    await client.search('A', query);
    expect(calls).toBe(2);
  });
  it('keeps named restrictions shared across known routes but independent of unrelated policies', async () => {
    let calls = 0;
    const client = new TradeClient({
      userAgent: 'test',
      fetch: async () => {
        calls++;
        if (calls === 1)
          return response({ 'x-rate-limit-policy': 'listings' }, 200, '{"result":[]}');
        if (calls === 2)
          return response(
            { 'x-rate-limit-policy': 'listings', 'retry-after': '120' },
            429,
          );
        return response(
          { 'x-rate-limit-policy': 'leagues' },
          200,
          '{"result":[{"id":"Standard","realm":"pc"}]}',
        );
      },
    });
    await client.fetchListings(['1'], 'abc');
    await expect(client.search('Standard', query)).rejects.toMatchObject({
      code: 'rate_limited',
    });
    await expect(client.fetchListings(['2'], 'abc')).rejects.toMatchObject({
      code: 'rate_limited',
    });
    expect((await client.getLeagues())[0]?.id).toBe('Standard');
    expect(calls).toBe(3);
  });
  it('checks account and client rules and honors the longest restriction', () => {
    const policy = new RateLimitPolicy(() => 0);
    policy.update(
      response({
        'x-rate-limit-rules': 'account, client',
        'x-rate-limit-account': '5:30:90',
        'x-rate-limit-account-state': '5:30:0',
        'x-rate-limit-client-state': '2:10:72',
      }).headers,
    );
    expect(policy.retryAfterMs()).toBe(72000);
  });
  it('prioritizes interactive checks and preserves two requests for manual searches', async () => {
    const order: string[] = [];
    const limits = new TradeLimits();
    await Promise.all([
      limits.schedule(async () => order.push('auto'), true),
      limits.schedule(async () => order.push('manual')),
    ]);
    expect(order).toEqual(['manual', 'auto']);
    const client = new TradeClient({
      limits,
      userAgent: 'test',
      fetch: async () =>
        response({ 'x-rate-limit-ip': '5:60:30', 'x-rate-limit-ip-state': '3:60:0' }),
    });
    await client.search('A', query);
    await expect(client.search('B', query, true)).rejects.toMatchObject({
      code: 'rate_limited',
    });
    await expect(client.search('B', query)).resolves.toMatchObject({ total: 0 });
  });
  it('shows an exact cached price only for five minutes, without returning stale listings', async () => {
    let now = 1000,
      calls = 0;
    const body = readFileSync(join(__dirname, 'fixtures', 'fetch-response.json'), 'utf8');
    const id = JSON.parse(body).result[0].id;
    const client = new TradeClient({
      now: () => now,
      userAgent: 'test',
      fetch: async () => {
        calls++;
        if (calls === 1)
          return response({}, 200, JSON.stringify({ id: 'abc', result: [id], total: 1 }));
        if (calls === 2) return response({}, 200, body);
        return response({ 'retry-after': '300' }, 429);
      },
    });
    const s = await client.search('A', query);
    await client.fetchListings(s.result, s.id);
    now += 61000;
    await expect(client.search('A', query)).rejects.toMatchObject({
      cachedPrice: { amount: 1, currency: 'chaos', at: 1000 },
    });
    await expect(client.search('B', query)).rejects.toMatchObject({
      cachedPrice: undefined,
    });
    now += 240000;
    await expect(client.search('A', query)).rejects.toMatchObject({
      cachedPrice: undefined,
    });
    expect(calls).toBe(3);
  });

  it('shares known policy deadlines across games but keeps results separate', async () => {
    const limits = new TradeLimits();
    let count = 0;
    const fetch = async () => {
      count++;
      return response(
        { 'x-rate-limit-policy': 'shared', 'retry-after': '42' },
        count === 3 ? 429 : 200,
      );
    };
    const one = new TradeClient({ userAgent: 'test', limits, fetch, game: 'poe1' });
    const two = new TradeClient({ userAgent: 'test', limits, fetch, game: 'poe2' });
    await one.search('Standard', query);
    await two.search('Standard', query);
    expect(count).toBe(2);
    await expect(one.search('A', query)).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(two.search('B', query)).rejects.toMatchObject({ code: 'rate_limited' });
    expect(count).toBe(3);
  });
});
