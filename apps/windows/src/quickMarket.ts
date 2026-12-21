import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EquipmentItem, ParsedItem } from '@vaaluation/shared-types';
import {
  EXALTED_ID,
  exchangeQuantity,
  type CurrencyHistoryClient,
} from '@vaaluation/trade-client';
import {
  HOUR,
  makeSheet,
  parseUniques,
  uniqueCategories,
  uniqueKey,
  uniqueURL,
  type Category,
  type ExchangeSheet,
  type Rate,
  type UniquePage,
} from './marketSheet';
import data from './quick-data.json';

export const startLeague = data.league;
export const userAgent =
  'CHApoe-Overlay/0.3.0 (https://github.com/RacerCHA/ExileWorth-RU)';
const catalog: Record<string, string[]> = data.items;
const byName = new Map<string, string[]>(),
  byTradeId = new Map<string, string>();
const key = (name: string) => name.toLowerCase().replace(/\s+/g, ' ').trim();
for (const [id, [name, trade]] of Object.entries(catalog)) {
  if (!name) continue;
  const k = key(name);
  byName.set(k, [...(byName.get(k) ?? []), id]);
  if (trade) byTradeId.set(trade, id);
}
const isRate = (r: unknown): r is Rate =>
  Array.isArray(r) &&
  r.length === 2 &&
  Number.isFinite(r[0]) &&
  r[0] > 0 &&
  Number.isSafeInteger(r[1]) &&
  r[1] >= 0;

// This local cache is optional. Only public hourly rates and anonymised observations
// are written. No clipboard contents, account names, trade URLs or access tokens.
export class LocalStore {
  constructor(private readonly root: string | undefined) {}
  read(name: string): unknown {
    if (!this.root) return;
    try {
      const path = join(this.root, name + '.json');
      if (statSync(path).size < 8 * 1024 * 1024)
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      /* absent / invalid local cache */
    }
  }
  write(name: string, data: unknown) {
    if (!this.root) return;
    try {
      mkdirSync(this.root, { recursive: true });
      const path = join(this.root, name + '.json');
      const temp = path + '.' + process.pid + '.tmp';
      writeFileSync(temp, JSON.stringify(data));
      renameSync(temp, path);
    } catch {
      /* stay usable in memory */
    }
  }
}
function fresh(at: number, now: number, age: number) {
  return Number.isSafeInteger(at) && at <= now + 120000 && now - at <= age;
}
export interface QuickEstimate {
  basis: 'exchange' | 'unique' | 'listings' | 'materials' | 'demand' | 'unknown';
  low?: number;
  high?: number;
  source: string;
  reason: string;
  confidence: string;
  sample?: number;
  score?: number;
  build?: string;
  share?: number;
  divineRate?: number;
  chaosRate?: number;
  at?: number;
  quantity?: number;
  unit?: number;
  league?: string;
}
function uniqueCategory(item: EquipmentItem): Category | undefined {
  const name = uniqueKey(item.name, item.baseType, false);
  for (const category of uniqueCategories)
    if (Object.hasOwn(data.uniques[category].lines, name)) return category;
  const group = item.itemClass.toLowerCase();
  if (/rings|amulets|belts/.test(group)) return 'UniqueAccessories';
  if (group.includes('jewel')) return 'UniqueJewels';
  if (group.includes('charm')) return 'UniqueCharms';
  if (group.includes('flask')) return 'UniqueFlasks';
  if (group.includes('tablet')) return 'UniqueTablets';
  if (group.includes('relic')) return 'UniqueSanctumRelics';
  if (/boots|gloves|armour|helmets|shields|bucklers|focus|foci/.test(group))
    return 'UniqueArmours';
  if (
    /bows|quivers|wands|staves|swords|maces|daggers|sceptres|claws|axes|spears|flails|talismans/.test(
      group,
    )
  )
    return 'UniqueWeapons';
  return undefined;
}

export class QuickMarket {
  private sheet = data.exchange as unknown as ExchangeSheet;
  private refreshAfter = 0;
  private uniqueAfter = 0;
  private readonly pages = new Map<string, UniquePage>();
  private readonly attempts = new Map<string, number>();
  constructor(
    private readonly store: LocalStore,
    private readonly clock: () => number = Date.now,
  ) {
    const cached = store.read('hourly-v1') as ExchangeSheet | undefined;
    if (
      cached?.at &&
      fresh(cached.at, this.clock(), 24 * HOUR) &&
      cached.at > this.sheet.at &&
      cached.leagues &&
      typeof cached.leagues === 'object'
    )
      this.sheet = cached;
    const cooldown = store.read('exchange-retry-v1');
    if (typeof cooldown === 'number' && Number.isFinite(cooldown))
      this.refreshAfter = cooldown;
  }
  // Fire and forget. An expired sheet may not block input or spawn a request per price check.
  async refresh(history: Pick<CurrencyHistoryClient, 'markets' | 'latestHour'>) {
    const hour = history.latestHour(),
      now = this.clock();
    if (now < this.refreshAfter || this.sheet.at >= hour + HOUR) return;
    this.refreshAfter = now + HOUR;
    try {
      const rows = await history.markets(hour);
      const next = makeSheet(rows, hour + HOUR);
      if (!Object.keys(next.leagues).length) {
        this.refreshAfter = now + 5 * 60000;
        return;
      }
      this.sheet = next;
      this.store.write('hourly-v1', next);
    } catch (error) {
      const wait = (error as { retryAfterMs?: number } | null)?.retryAfterMs;
      this.refreshAfter =
        now +
        Math.max(
          10 * 60000,
          typeof wait === 'number' && Number.isFinite(wait) ? wait : 0,
        );
      this.store.write('exchange-retry-v1', this.refreshAfter);
    }
  }
  leagues(preferred?: string | null) {
    const active = Object.keys(this.sheet.leagues).filter(
      (v) => !v.includes('(PL') && v.length < 75,
    );
    const ids = [
      ...new Set([...active, 'Standard', 'Hardcore', ...(preferred ? [preferred] : [])]),
    ];
    const selected =
      preferred ||
      ids.find(
        (n) => n !== 'Standard' && n !== 'Early Access' && !/^(?:HC |Hardcore)/.test(n),
      ) ||
      'Standard';
    return { selected, leagues: ids.map((id) => ({ id, text: id, realm: 'poe2' })) };
  }
  private readRate(league: string, id: string) {
    if (!fresh(this.sheet.at, this.clock(), 24 * HOUR)) return;
    const row = this.sheet.leagues[league]?.[id];
    return isRate(row) ? row : undefined;
  }
  rate(league: string, trade: string): number | undefined {
    if (trade === 'exalted') return 1;
    const id = byTradeId.get(trade);
    return id ? this.readRate(league, id)?.[0] : undefined;
  }
  exchange(item: ParsedItem, league: string): QuickEstimate | null {
    if (
      item.kind === 'equipment' &&
      (item.rarity !== 'normal' ||
        item.modifiers.length ||
        item.itemLevel != null ||
        item.quality ||
        item.corrupted)
    )
      return null;
    if (item.kind === 'map' || (item.kind === 'gem' && (item.quality || item.corrupted)))
      return null;
    let name = item.name;
    if (/^Uncut (?:Skill|Spirit|Support) Gem$/i.test(name)) {
      const level =
        item.kind === 'gem'
          ? item.level
          : Number(/^(?:Level|Уровень):\s*(\d+)/imu.exec(item.rawText)?.[1]);
      if (!level) return null;
      name += ' (Level ' + level + ')';
    }
    const ids = byName.get(key(name));
    if (!ids) return null;
    // Identical names may have multiple internal ids. Never choose between
    // different actively traded items or substitute the price of a lower tier.
    const priced = ids.flatMap((id) => {
      const row = this.readRate(league, id);
      return row ? [{ row, id }] : [];
    });
    const quantity = exchangeQuantity(item);
    const current = priced.length === 1 ? priced[0] : undefined;
    if (!current) return null;
    const {
      row: [unit, sample],
      id,
    } = current;
    const total = Number((unit * quantity).toPrecision(6));
    return {
      basis: 'exchange',
      low: total,
      high: total,
      unit,
      quantity,
      sample,
      at: this.sheet.at,
      league,
      confidence:
        id === EXALTED_ID || sample >= 100 ? 'high' : sample >= 10 ? 'medium' : 'low',
      source: 'Биржа GGG · сделки за час',
      reason:
        id === EXALTED_ID
          ? 'Базовая валюта расчёта'
          : sample < 10
            ? 'Малый объём сделок'
            : 'Средняя цена по объёму сделок',
    };
  }
  unique(item: EquipmentItem, league: string, update: boolean): QuickEstimate | null {
    if (
      item.rarity !== 'unique' ||
      !item.identified ||
      item.mirrored ||
      item.sanctified ||
      item.twiceCorrupted
    )
      return null;
    const category = uniqueCategory(item);
    if (!category) return null;
    const pageKey = category + '@' + league;
    let page = this.pages.get(pageKey);
    if (!page) {
      const saved = this.store.read(category) as UniquePage | undefined;
      const bundled = data.uniques[category] as unknown as UniquePage;
      if (
        saved &&
        saved.league === league &&
        fresh(saved.at, this.clock(), 48 * HOUR) &&
        saved.lines &&
        (league !== bundled.league || saved.at > bundled.at)
      )
        page = saved;
      else if (league === bundled.league) page = bundled;
      if (page) this.pages.set(pageKey, page);
    }
    const now = this.clock();
    if (
      update &&
      (!page || !fresh(page.at, now, 6 * HOUR)) &&
      now >= this.uniqueAfter &&
      now >= (this.attempts.get(pageKey) ?? 0) &&
      !league.includes('(PL') &&
      Object.hasOwn(this.sheet.leagues, league)
    ) {
      this.attempts.set(pageKey, now + 15 * 60000);
      this.uniqueAfter = now + 4000;
      void this.updatePage(league, category, pageKey);
    }
    if (!page || !fresh(page.at, now, 48 * HOUR)) return null;
    const entry = page.lines[uniqueKey(item.name, item.baseType, item.corrupted)];
    if (!isRate(entry) || entry[1] < 3) return null;
    return {
      basis: 'unique',
      league,
      low: entry[0],
      high: entry[0],
      at: page.at,
      sample: entry[1],
      source: 'poe.ninja · объявления',
      reason: 'Без поправки на значения свойств и гнёзда',
      confidence: entry[1] < 15 ? 'low' : 'medium',
    };
  }
  private async updatePage(league: string, category: Category, pageKey: string) {
    try {
      const res = await fetch(uniqueURL(league, category), {
        headers: { 'User-Agent': userAgent },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        if (res.status === 429) {
          const retry = res.headers.get('retry-after') ?? '';
          const ms = Number.isFinite(+retry)
            ? Number(retry) * 1000
            : Date.parse(retry) - this.clock();
          this.uniqueAfter = this.clock() + Math.max(15 * 60000, ms || 0);
        }
        return;
      }
      const page = parseUniques(await res.json(), league, this.clock());
      this.store.write(category, page);
      this.pages.set(pageKey, page);
    } catch {
      /* last usable page or an explicit absence of data */
    }
  }
}
