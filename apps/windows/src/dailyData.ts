import { CHAOS_ID, DIVINE_ID, EXALTED_ID } from '@vaaluation/trade-client';
import {
  HOUR,
  uniqueCategories,
  type Category,
  type ExchangeSheet,
  type UniquePage,
} from './marketSheet';
import type { LocalStore } from './quickMarket';
import data from './quick-data.json';
import seed from './poe2-build-meta.json';

export type BuildData = typeof seed;
export interface DailyMarket {
  league: string;
  exchange: ExchangeSheet;
  history: ExchangeSheet[];
  uniques: Record<Category, UniquePage>;
}

const root = 'https://raw.githubusercontent.com/RacerCHA/ExileWorth-RU/pricing-data/';
export const feeds = { builds: root + 'builds.json', market: root + 'market.json' };
const limits = { builds: 64 * 1024, market: 2 * 1024 * 1024 };
const key = (part: string) => 'daily-v1-' + part;
const dict = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const percent = (x: unknown): x is number => typeof x === 'number' && x > 0 && x <= 100;
const timestamp = (x: unknown, now: number): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && x <= now + 120000;
const rate = (v: unknown, minimum: number) =>
  Array.isArray(v) &&
  v.length === 2 &&
  Number.isFinite(v[0]) &&
  v[0] > 0 &&
  v[0] <= 1e10 &&
  Number.isSafeInteger(v[1]) &&
  v[1] >= minimum;

// The feed supplies measurements only. Names, compatible slots, weights,
// source URL and rules are constrained by the bundled set of archetypes.
export function validBuilds(x: unknown, now: number): x is BuildData {
  if (
    !dict(x) ||
    x.source !== seed.source ||
    x.league !== seed.league ||
    !Number.isSafeInteger(x.characters) ||
    Number(x.characters) < 1000 ||
    typeof x.capturedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(x.capturedAt) ||
    !timestamp(Date.parse(x.capturedAt), now) ||
    new Date(x.capturedAt).toISOString().slice(0, 10) !== x.capturedAt ||
    !Array.isArray(x.builds) ||
    x.builds.length < 5 ||
    x.builds.length > 64
  )
    return false;
  const seen = new Set<string>();
  let total = 0,
    matched = 0;
  for (const row of x.builds) {
    if (
      !dict(row) ||
      typeof row.class !== 'string' ||
      typeof row.skill !== 'string' ||
      !/^[A-Za-z][A-Za-z '’-]{0,60}$/.test(row.class) ||
      !/^[A-Za-z][A-Za-z '’-]{0,60}$/.test(row.skill) ||
      seen.has(row.class) ||
      !percent(row.classPct) ||
      !percent(row.skillPct)
    )
      return false;
    seen.add(row.class);
    total += row.classPct;
    if (seed.builds.some((r) => r.class === row.class && r.skill === row.skill))
      matched++;
  }
  return total <= 101 && matched >= Math.ceil(seed.builds.length * 0.8);
}

function sheet(x: unknown, now: number): x is ExchangeSheet {
  if (!dict(x) || !timestamp(x.at, now) || x.at % HOUR || !dict(x.leagues)) return false;
  const main = x.leagues[data.league];
  if (
    !dict(main) ||
    Object.keys(main).length < 50 ||
    !rate(main[CHAOS_ID], 1) ||
    !rate(main[DIVINE_ID], 1) ||
    !Array.isArray(main[EXALTED_ID]) ||
    main[EXALTED_ID][0] !== 1
  )
    return false;
  for (const [name, rows] of Object.entries(x.leagues)) {
    if (
      !(
        Object.hasOwn(data.exchange.leagues, name) ||
        name === 'Hardcore' ||
        name === 'HC Early Access'
      ) ||
      !dict(rows)
    )
      return false;
    for (const [id, pair] of Object.entries(rows))
      if (!Object.hasOwn(data.items, id) || !rate(pair, 0)) return false;
  }
  return true;
}
export function validMarket(x: unknown, now: number): x is DailyMarket {
  if (
    !dict(x) ||
    x.league !== data.league ||
    !sheet(x.exchange, now) ||
    !Array.isArray(x.history) ||
    x.history.length > 5 ||
    !dict(x.uniques)
  )
    return false;
  let previous = x.exchange.at;
  for (const hour of x.history) {
    if (!sheet(hour, now) || hour.at >= previous || hour.at <= x.exchange.at - 6 * HOUR)
      return false;
    previous = hour.at;
  }
  for (const category of uniqueCategories) {
    const page = x.uniques[category];
    if (
      !dict(page) ||
      page.league !== data.league ||
      !timestamp(page.at, now) ||
      !dict(page.lines) ||
      !Object.keys(page.lines).length
    )
      return false;
    for (const [name, pair] of Object.entries(page.lines))
      if (
        name.length > 300 ||
        !/^[^|\r\n]+\|[^|\r\n]+\|[01]$/.test(name) ||
        !rate(pair, 3)
      )
        return false;
  }
  return true;
}

type Source = keyof typeof feeds;
export type DailyRequest = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response>;
async function read(response: Response, cap: number): Promise<unknown> {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length')) > cap
  )
    throw Error('Daily feed unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0,
    text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > cap) throw Error('Daily feed too large');
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Cached separately from installs and each other. A partial outage must not
// erase known prices or turn yesterday's class distribution into today's.
export class DailyData {
  builds: BuildData = seed;
  market?: DailyMarket;
  private next = { builds: 0, market: 0 };
  constructor(
    private store: LocalStore,
    private clock: () => number,
  ) {
    const now = clock();
    const builds = store.read(key('builds'));
    if (validBuilds(builds, now) && builds.capturedAt >= seed.capturedAt)
      this.builds = builds;
    const market = store.read(key('market'));
    if (validMarket(market, now)) this.market = market;
    for (const name of ['builds', 'market'] as const) {
      const after = store.read(key(name + '-after'));
      if (
        typeof after === 'number' &&
        after > now &&
        after <= now + 24 * HOUR &&
        (name === 'market' ? this.market : this.builds !== seed)
      )
        this.next[name] = after;
    }
  }
  async refresh(name: Source, request: DailyRequest, userAgent: string) {
    const now = this.clock();
    if (now < this.next[name]) return false;
    this.next[name] = now + HOUR;
    try {
      const data = await read(
        await request(feeds[name], {
          signal: AbortSignal.timeout(12000),
          headers: { 'User-Agent': userAgent },
        }),
        limits[name],
      );
      if (name === 'builds') {
        if (!validBuilds(data, now) || data.capturedAt < this.builds.capturedAt)
          return false;
        this.builds = data;
      } else {
        if (!validMarket(data, now)) return false;
        const old = this.market;
        if (old) {
          if (data.exchange.at < old.exchange.at) {
            data.exchange = old.exchange;
            data.history = old.history;
          }
          for (const k of uniqueCategories)
            if (data.uniques[k].at < old.uniques[k].at) data.uniques[k] = old.uniques[k];
        }
        this.market = data;
      }
      this.store.write(key(name), data);
      // The publisher runs at 03:17 UTC. Recheck after the next 04:17 UTC,
      // with time for the scheduled Action and GitHub's CDN.
      const period = 24 * HOUR,
        offset = 4 * HOUR + 17 * 60000;
      this.next[name] = (Math.floor((now - offset) / period) + 1) * period + offset;
      return true;
    } catch {
      return false;
    } finally {
      this.store.write(key(name + '-after'), this.next[name]);
    }
  }
}
