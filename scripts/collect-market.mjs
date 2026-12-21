/* global AbortSignal, fetch */
// node scripts/collect-market.mjs path/to/market.json
// The checked-in item catalogue and the release's league define the public feed.
// No character, stash, vendor, listing, or artwork data belongs in it.
import { build } from 'esbuild';
import { Buffer } from 'node:buffer';
import { log, warn } from 'node:console';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argv, pid } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundled = JSON.parse(
  await readFile(join(root, 'apps/windows/src/quick-data.json'), 'utf8'),
);
const { version } = JSON.parse(
  await readFile(join(root, 'apps/decky/package.json'), 'utf8'),
);
const { league } = bundled;
const leagues = new Set([
  league,
  'HC ' + league,
  'Standard',
  'Hardcore',
  'Early Access',
  'HC Early Access',
]);
const maximum = 2_000_000;
const agent =
  'CHApoe-Overlay/' +
  version +
  ' (daily market data +https://github.com/RacerCHA/ExileWorth-RU)';

// Reuse the shared currency conversion and the overlay's exact parsing
// rules. In particular, keep actual volumes and drop ambiguous unique variants.
async function parsers() {
  const temp = await mkdtemp(join(tmpdir(), 'cha-prices-'));
  try {
    const outfile = join(temp, 'market.cjs');
    await build({
      stdin: {
        resolveDir: root,
        contents: `export * from './apps/windows/src/marketSheet.ts';
          export { CHAOS_ID, DIVINE_ID, EXALTED_ID, RateLimitPolicy, historyDigestUrl } from '@vaaluation/trade-client';`,
      },
      bundle: true,
      platform: 'node',
      outfile,
    });
    return (await import(pathToFileURL(outfile).href)).default;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
const {
  makeDigest,
  parseUniques,
  uniqueCategories,
  uniqueURL,
  HOUR,
  CHAOS_ID,
  DIVINE_ID,
  EXALTED_ID,
  RateLimitPolicy,
  historyDigestUrl,
} = await parsers();

function validRate(value, minimum) {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(value[0]) &&
    value[0] > 0 &&
    Number.isSafeInteger(value[1]) &&
    value[1] >= minimum
  );
}
function timestamp(at, now) {
  if (!Number.isSafeInteger(at) || at <= 0 || at > now)
    throw Error('Invalid snapshot date');
}
function cleanHour({ at, leagues: rows }, now) {
  timestamp(at, now);
  if (at % HOUR) throw Error('Incomplete exchange hour');
  const tables = {};
  for (const [name, rates] of Object.entries(rows)) {
    if (!leagues.has(name)) continue;
    const table = Object.fromEntries(
      Object.entries(rates).filter(
        ([id, value]) =>
          Object.hasOwn(bundled.items, id) &&
          (id === EXALTED_ID
            ? validRate(value, 0) && value[0] === 1 && value[1] === 0
            : validRate(value, 1)),
      ),
    );
    if (table[EXALTED_ID] && Object.keys(table).length > 1) tables[name] = table;
  }
  const main = tables[league];
  if (!main?.[CHAOS_ID] || !main[DIVINE_ID]) throw Error('Missing core exchange rates');
  return { at, leagues: tables };
}
function cleanPage(page, now) {
  timestamp(page.at, now);
  if (page.league !== league) throw Error('Unexpected unique league');
  const lines = Object.fromEntries(
    Object.entries(page.lines).filter(
      ([key, value]) =>
        /^[^|\p{Cc}]{1,128}\|[^|\p{Cc}]{1,128}\|[01]$/u.test(key) && validRate(value, 3),
    ),
  );
  if (!Object.keys(lines).length) throw Error('No usable unique prices');
  return { league, at: page.at, lines };
}

// Respect the sources independently. Back off once for transient errors; a
// quota or access denial ends the entire origin's work for this daily run.
function client(request, now, wait) {
  const policy = new RateLimitPolicy(now);
  let stop = false;
  return {
    get stopped() {
      return stop;
    },
    async read(url) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const delay = policy.retryAfterMs();
        if (delay > 15000) {
          stop = true;
          throw Error('Source rate limit');
        }
        await wait(Math.max(delay, attempt ? 2500 : 650));
        try {
          const response = await request(url, {
            headers: { 'User-Agent': agent, Accept: 'application/json' },
            signal: AbortSignal.timeout(25000),
            redirect: 'error',
          });
          const { status, headers } = response;
          policy.update(headers);
          if (!response.ok) {
            stop =
              status === 401 ||
              status === 403 ||
              status === 429 ||
              headers.has('retry-after');
            await response.body?.cancel();
            if (status < 500) throw new RangeError('HTTP ' + status);
            throw Error('HTTP ' + status);
          }
          // A stale CDN fallback must not become "today's" prices.
          const date = Date.parse(headers.get('date'));
          const age = Number(headers.get('age') ?? 0);
          if (!Number.isSafeInteger(age) || age < 0)
            throw new RangeError('Bad cache age');
          const at = Math.min(now() - age * 1000, Number.isFinite(date) ? date : now());
          const chunks = [];
          let bytes = 0;
          for await (const chunk of response.body) {
            bytes += chunk.length;
            if (bytes > 20_000_000) throw new RangeError('Response too large');
            chunks.push(chunk);
          }
          return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')), at };
        } catch (error) {
          if (error instanceof SyntaxError) throw Error('Invalid JSON response');
          if (stop || error instanceof RangeError) throw error;
          if (attempt) {
            stop = true;
            throw error;
          }
        }
      }
    },
  };
}

function checkCoverage(rows, baseline) {
  // A truncated page can be valid JSON. Preserve the previous category instead.
  if (Object.keys(rows).length < Object.keys(baseline).length / 3)
    throw Error('Unexpected drop in market coverage');
}

export async function collectMarket(
  previous,
  { request = fetch, now = Date.now, wait = sleep, report = warn } = {},
) {
  const start = now();
  const end = Math.floor(start / HOUR) * HOUR;
  const source = previous?.league === league ? previous : bundled;
  const hours = new Map();
  for (const item of [
    source.exchange,
    ...(source.history ?? []),
    bundled.exchange,
    ...(bundled.history ?? []),
  ]) {
    const row = cleanHour(item, start);
    if (!hours.has(row.at)) hours.set(row.at, row);
  }
  const uniques = {};
  let prices = 0,
    pages = 0,
    current = 0;
  const ggg = client(request, now, wait);
  for (let at = end; at > end - 6 * HOUR && !ggg.stopped; at -= HOUR) {
    if (hours.has(at)) continue;
    try {
      const hour = at - HOUR;
      const { body } = await ggg.read(historyDigestUrl(hour, 'poe2'));
      if (!Array.isArray(body?.markets)) throw Error('Missing markets');
      body.markets = body.markets.filter(
        (m) =>
          leagues.has(m?.league) &&
          Array.isArray(m.market_pair) &&
          m.market_pair.every(
            (id) => typeof id === 'string' && Object.hasOwn(bundled.items, id),
          ),
      );
      const row = cleanHour(makeDigest(body, hour), start);
      checkCoverage(row.leagues[league], bundled.exchange.leagues[league]);
      hours.set(at, row);
      prices++;
    } catch (error) {
      report('GGG ' + new Date(at).toISOString() + ' · ' + error.message);
    }
  }
  const ninja = client(request, now, wait);
  for (const category of uniqueCategories) {
    const old = source.uniques?.[category];
    const seed = bundled.uniques[category];
    uniques[category] = cleanPage(old?.at > seed.at ? old : seed, start);
    if (ninja.stopped) continue;
    try {
      const { body, at } = await ninja.read(uniqueURL(league, category));
      if (now() - at > HOUR) throw Error('Stale unique page');
      const page = cleanPage(parseUniques(body, league, at), now());
      checkCoverage(page.lines, seed.lines);
      // Re-running a workflow inside the CDN cache window is a valid no-op.
      if (at <= uniques[category].at) {
        current++;
        continue;
      }
      uniques[category] = page;
      pages++;
    } catch (error) {
      report(category + ' · ' + error.message);
    }
  }
  if (!(prices || pages || current))
    throw Error('No fresh market data. Keeping the last snapshot.');
  const sorted = [...hours.values()].sort((a, b) => b.at - a.at);
  const [exchange, ...history] = sorted.filter((row) => row.at > sorted[0].at - 6 * HOUR);
  return { snapshot: { league, exchange, history, uniques }, prices, pages };
}

export async function updateMarket(path, options) {
  if (!path) throw Error('Expected output path for the public market snapshot');
  let previous, text;
  try {
    const input = await readFile(path);
    if (input.length > maximum) throw Error('Previous snapshot too large');
    text = input.toString('utf8');
    previous = JSON.parse(text);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const result = await collectMarket(previous, options);
  const output = JSON.stringify(result.snapshot) + '\n';
  if (text === output) return result;
  if (Buffer.byteLength(output) > maximum) throw Error('Market snapshot too large');
  const temp = path + '.' + pid + '.tmp';
  await writeFile(temp, output, { flag: 'wx' });
  try {
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  return result;
}

if (argv[1] && pathToFileURL(argv[1]).href === import.meta.url) {
  const { snapshot, prices, pages } = await updateMarket(argv[2]);
  const { exchange, history, uniques } = snapshot;
  const count = new Set(
    [exchange, ...history].flatMap((h) => Object.keys(h.leagues[league])),
  ).size;
  const uniqueCount = Object.values(uniques).reduce(
    (sum, page) => sum + Object.keys(page.lines).length,
    0,
  );
  log(
    league,
    '·',
    new Date(exchange.at).toISOString(),
    '·',
    prices,
    'new hours ·',
    pages,
    'new categories ·',
    count,
    'exchange rates ·',
    uniqueCount,
    'unique variants',
  );
}
