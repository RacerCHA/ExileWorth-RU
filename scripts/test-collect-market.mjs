/* global Response */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { URL } from 'node:url';
import { collectMarket, updateMarket } from './collect-market.mjs';

const seed = JSON.parse(
  await readFile(new URL('../apps/windows/src/quick-data.json', import.meta.url), 'utf8'),
);
const { league } = seed;
const hour = 3600000;
const end = seed.exchange.at + 48 * hour;
const now = () => end + 12345;
const ex = 'Metadata/Items/Currency/CurrencyAddModToRare';
const coin = 'Metadata/Items/Currency/CurrencyModValues';
const config = (request) => ({ now, request, wait: async () => {}, report: () => {} });
const fail = (status) => new Response(null, { status });
const ggg = (url) => new URL(url).hostname === 'web.poecdn.com';
const category = (url) => new URL(url).searchParams.get('type');

function digest(url) {
  const market = (id, name = league) => ({
    market_pair: [ex, id],
    volume_traded: { [ex]: 31, [id]: 10 },
    league: name,
    account: 'hidden-account',
  });
  return {
    next_change_id: Number(url.split('/').at(-1)) + 3600,
    markets: [
      ...Object.keys(seed.exchange.leagues[league])
        .filter((id) => id !== ex)
        .map((id) => market(id)),
      market('unknown-id'),
      market(coin, 'private-league'),
    ],
  };
}
function page(kind) {
  return {
    core: { primary: 'divine', rates: { exalted: 200 } },
    lines: Object.keys(seed.uniques[kind].lines).map((key) => {
      const [name, baseType, flag] = key.split('|');
      return {
        name,
        baseType,
        corrupted: flag === '1',
        primaryValue: 2,
        listingCount: 6,
        icon: 'hidden-image',
      };
    }),
  };
}

test('six distinct completed hours from public leagues only, eight compact aggregate categories', async () => {
  const requests = [];
  const { snapshot, prices, pages } = await collectMarket(
    null,
    config(async (url, { headers }) => {
      requests.push(url);
      assert.match(headers['User-Agent'], /CHApoe-Overlay.*github\.com\/RacerCHA/);
      if (ggg(url)) return Response.json(digest(url));
      assert.equal(new URL(url).searchParams.get('league'), league);
      return Response.json(page(category(url)), { headers: { age: '10' } });
    }),
  );
  assert.equal(prices, 6);
  assert.equal(pages, 8);
  assert.equal(new Set(requests).size, 14);
  assert.deepEqual(
    [snapshot.exchange, ...snapshot.history].map((s) => s.at),
    Array.from({ length: 6 }, (_, i) => end - i * hour),
  );
  assert.deepEqual(snapshot.exchange.leagues[league][coin], [3.1, 10]);
  assert.equal(snapshot.uniques.UniqueJewels.at, now() - 10000);
  assert.deepEqual(Object.values(snapshot.uniques.UniqueJewels.lines)[0], [400, 6]);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /unknown-id|private-league|hidden-account|hidden-image|"items"/,
  );
});

test('GGG throttling stops only that origin; stale, incomplete and malformed unique pages retain original dates', async () => {
  let calls = 0;
  const { snapshot, prices, pages } = await collectMarket(
    null,
    config(async (url) => {
      if (ggg(url)) {
        calls++;
        return fail(429);
      }
      const k = category(url);
      if (k === 'UniqueArmours')
        return Response.json(page(k), { headers: { age: '43200' } });
      if (k === 'UniqueWeapons') {
        const body = page(k);
        body.lines.length = 1;
        return Response.json(body);
      }
      if (k === 'UniqueJewels') return new Response('bad response');
      return Response.json(page(k));
    }),
  );
  assert.equal(calls, 1);
  assert.equal(prices, 0);
  assert.equal(pages, 5);
  assert.deepEqual(snapshot.exchange, seed.exchange);
  assert.deepEqual(snapshot.history, seed.history);
  for (const key of ['UniqueArmours', 'UniqueWeapons', 'UniqueJewels'])
    assert.deepEqual(snapshot.uniques[key], seed.uniques[key]);
});

test('retry a transient failure once, discard lagging timestamps and gaps without redating prices', async () => {
  let calls = 0;
  const { snapshot, prices } = await collectMarket(
    null,
    config(async (url) => {
      if (!ggg(url)) return fail(403);
      calls++;
      if (calls === 1) return fail(503);
      const data = digest(url);
      if (calls === 2) data.next_change_id -= 3600;
      if (calls === 4) data.markets = [];
      return Response.json(data);
    }),
  );
  assert.equal(calls, 7);
  assert.equal(prices, 4);
  assert.deepEqual(
    [snapshot.exchange, ...snapshot.history].map((h) => (end - h.at) / hour),
    [1, 3, 4, 5],
  );
  assert.deepEqual(snapshot.uniques, seed.uniques);
});

test('the same run skips cached hours, honors Retry-After and preserves the exact last file if no prices are newer', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cha-market-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'prices.json');
  await updateMarket(
    path,
    config(async (url) => Response.json(ggg(url) ? digest(url) : page(category(url)))),
  );
  const prior = await readFile(path, 'utf8');
  const requested = [];
  await assert.rejects(
    updateMarket(
      path,
      config(async (url) => {
        requested.push(url);
        return new Response(null, { status: 503, headers: { 'retry-after': '32' } });
      }),
    ),
    /No fresh market data/,
  );
  assert.equal(requested.length, 1);
  assert.equal(ggg(requested[0]), false);
  assert.equal(await readFile(path, 'utf8'), prior);
});

test('repeated cached data is a success without replacing prices or dates', async () => {
  const { snapshot: prior } = await collectMarket(
    null,
    config(async (url) => Response.json(ggg(url) ? digest(url) : page(category(url)))),
  );
  const { prices, pages, snapshot } = await collectMarket(
    prior,
    config(async (url) => Response.json(page(category(url)), { headers: { age: '15' } })),
  );
  assert.equal(prices, 0);
  assert.equal(pages, 0);
  assert.deepEqual(snapshot, prior);
});
