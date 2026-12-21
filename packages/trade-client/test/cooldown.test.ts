import { describe, expect, it, vi } from 'vitest';
import { RateLimitPolicy } from '../src/rateLimit';
import { TradeClient } from '../src/client';

const headers = (values: Record<string, string>) => ({
  get: (key: string) => values[key] ?? null,
});
describe('cooldown expiry', () => {
  it('does not restart an old restriction when another response has no state headers', () => {
    let now = 1_000;
    const policy = new RateLimitPolicy(() => now);
    policy.update(
      headers({ 'x-rate-limit-ip': '5:10:300', 'x-rate-limit-ip-state': '5:10:300' }),
    );
    now += 200_000;
    policy.update(headers({}));
    expect(policy.retryAfterMs()).toBe(100_000);
    now += 100_001;
    policy.update(headers({}));
    expect(policy.retryAfterMs()).toBe(0);
  });
  it('uses the longest exhausted window and does not reset it on headerless responses', () => {
    let now = 1_000;
    const policy = new RateLimitPolicy(() => now);
    policy.update(
      headers({
        'x-rate-limit-ip': '5:10:60,15:60:300',
        'x-rate-limit-ip-state': '5:10:0,15:60:0',
      }),
    );
    expect(policy.retryAfterMs()).toBe(60_000);
    now += 30_000;
    policy.update(headers({}));
    expect(policy.retryAfterMs()).toBe(30_000);
    now += 30_001;
    expect(policy.retryAfterMs()).toBe(0);
  });

  it('does not let a short explicit restriction hide a longer exhausted window', () => {
    const policy = new RateLimitPolicy(() => 1000);
    policy.update(
      headers({
        'x-rate-limit-ip': '5:10:60,15:60:300',
        'x-rate-limit-ip-state': '5:10:10,15:60:0',
      }),
    );
    expect(policy.retryAfterMs()).toBe(60_000);
  });
  it('pauses all trade endpoints after a 429 and can recover after the deadline', async () => {
    let now = 1_000,
      calls = 0;
    const client = new TradeClient({
      now: () => now,
      userAgent: 'test',
      fetch: async () => {
        calls++;
        return calls === 1
          ? {
              ok: false,
              status: 429,
              headers: headers({ 'retry-after': '300' }),
              text: async () => '{}',
            }
          : {
              ok: true,
              status: 200,
              headers: headers({}),
              text: async () => '{"result":[{"id":"Covens","realm":"pc"}]}',
            };
      },
    });
    const query = {
      query: { status: { option: 'online' as const }, stats: [] },
      sort: { price: 'asc' as const },
    };
    await expect(client.search('Covens', query)).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterMs: 300_000,
    });
    now += 100_000;
    await expect(client.getLeagues()).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterMs: 200_000,
    });
    expect(calls).toBe(1);
    now += 200_001;
    expect(await client.getLeagues()).toEqual([
      { id: 'Covens', text: 'Covens', realm: 'pc' },
    ]);
    expect(calls).toBe(2);
  });
});

describe('rolling windows and shared throttling', () => {
  const query = {
    query: { status: { option: 'online' as const }, stats: [] },
    sort: { price: 'asc' as const },
  };
  const response = (
    value: unknown,
    values: Record<string, string> = {},
    status = 200,
  ) => ({
    ok: status === 200,
    status,
    headers: headers(values),
    text: async () => JSON.stringify(value),
  });
  const sharedCache = () => {
    const saved = new Map<string, string>();
    const catalogs = {
      read: async (key: string) => saved.get(key) ?? null,
      write: async (key: string, value: string) => {
        saved.set(key, value);
      },
    };
    return { catalogs, saved };
  };

  it('cancels a stalled background request without creating a global cooldown', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const client = new TradeClient({
        userAgent: 'test',
        fetch: async (_url, init) => {
          if (++calls > 1) return response({ id: 'a', result: [], total: 0 });
          return new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('timeout')));
          });
        },
      });
      const pending = expect(client.getCurrencyIcons()).rejects.toMatchObject({
        code: 'network',
      });
      await vi.advanceTimersByTimeAsync(5000);
      await pending;
      await expect(client.search('Standard', query)).resolves.toMatchObject({ total: 0 });
      expect(calls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases capacity as observed hits expire instead of restarting the whole period', () => {
    let now = 0;
    const policy = new RateLimitPolicy(() => now);
    const observe = (hits: number) =>
      policy.update(
        headers({
          'x-rate-limit-ip': '3:600:1200',
          'x-rate-limit-ip-state': hits + ':600:0',
        }),
      );
    observe(1);
    now = 120_000;
    observe(2);
    now = 580_000;
    observe(3);
    expect(policy.retryAfterMs()).toBe(20_000);
    expect(policy.retryAfterMs(1)).toBe(140_000);
    now = 600_001;
    expect(policy.retryAfterMs()).toBe(0);
    // The oldest hit dropped off, but this request filled that slot again.
    observe(3);
    expect(policy.retryAfterMs()).toBe(119_999);
  });

  it('respects explicit server deadlines even when the policy period is longer', async () => {
    const client = new TradeClient({
      userAgent: 'test',
      now: () => 1000,
      fetch: async () =>
        response(
          {},
          {
            'x-rate-limit-policy': 'search',
            'x-rate-limit-ip': '10:600:90',
            'x-rate-limit-ip-state': '11:600:27',
            'retry-after': '32',
          },
          429,
        ),
    });
    await expect(client.search('Standard', query)).rejects.toMatchObject({
      rateSource: 'server',
      retryAfterMs: 32_000,
    });
  });

  it('marks a projected wait as local and does not send the extra request', async () => {
    let calls = 0;
    const client = new TradeClient({
      userAgent: 'test',
      now: () => 1000,
      fetch: async () => {
        calls++;
        return response(
          { id: 'a', result: [], total: 0 },
          {
            'x-rate-limit-ip': '1:10:600',
            'x-rate-limit-ip-state': '1:10:0',
          },
        );
      },
    });
    await client.search('Standard', query);
    await expect(client.search('Hardcore', query)).rejects.toMatchObject({
      rateSource: 'local',
      retryAfterMs: 10_000,
    });
    expect(calls).toBe(1);
  });

  it('honors an unscoped 429 across workers and restarts without extending the deadline', async () => {
    let now = 1_000;
    let calls = 0;
    const { catalogs, saved } = sharedCache();
    const client = () =>
      new TradeClient({
        userAgent: 'test',
        catalogs,
        now: () => now,
        fetch: async () => {
          if (++calls === 1) return response({}, { 'retry-after': '580' }, 429);
          return response({ result: [{ id: 'Standard', realm: 'pc' }] });
        },
      });
    const running = client();
    await expect(client().search('Standard', query)).rejects.toMatchObject({
      code: 'rate_limited',
      rateSource: 'server',
      retryAfterMs: 580_000,
    });
    expect([...saved.values()]).toEqual(['{"until":581000}']);
    now += 20_000;
    await expect(running.getCurrencyIcons()).rejects.toMatchObject({
      rateSource: 'server',
      retryAfterMs: 560_000,
    });
    now += 559_999;
    await expect(client().getLeagues()).rejects.toMatchObject({
      rateSource: 'server',
      retryAfterMs: 1,
    });
    expect(calls).toBe(1);
    now++;
    await expect(running.getLeagues()).resolves.toHaveLength(1);
    expect(calls).toBe(2);
  });

  it('does not persist named endpoint restrictions as site-wide bans', async () => {
    const { catalogs, saved } = sharedCache();
    const client = new TradeClient({
      userAgent: 'test',
      catalogs,
      fetch: async () =>
        response(
          {},
          {
            'x-rate-limit-policy': 'trade-search',
            'retry-after': '120',
          },
          429,
        ),
    });
    await expect(client.search('Standard', query)).rejects.toMatchObject({
      rateSource: 'server',
    });
    expect(saved.size).toBe(0);
  });

  it('reuses the league and static catalogues without refreshing their age on disk reads', async () => {
    let now = 1_000;
    const calls: string[] = [];
    const { catalogs } = sharedCache();
    const client = () =>
      new TradeClient({
        game: 'poe2',
        userAgent: 'test',
        catalogs,
        now: () => now,
        fetch: async (url) => {
          calls.push(url.split('/').pop()!);
          if (url.endsWith('leagues'))
            return response({ result: [{ id: 'Standard', realm: 'poe2' }] });
          return response({
            result: [{ entries: [{ id: 'exalted', image: '/orb.png' }] }],
          });
        },
      });
    await client().getLeagues();
    await client().getStaticData();
    now += 10 * 60_000;
    const next = client();
    expect((await next.getLeagues())[0]?.id).toBe('Standard');
    expect((await next.getCurrencyIcons()).get('exalted')).toContain('orb.png');
    expect(calls).toEqual(['leagues', 'static']);
    now += 6 * 60_000;
    await next.getLeagues();
    expect(calls).toEqual(['leagues', 'static', 'leagues']);
    now += 6 * 3_600_000;
    await client().getStaticData();
    expect(calls).toEqual(['leagues', 'static', 'leagues', 'static']);
  });
});
