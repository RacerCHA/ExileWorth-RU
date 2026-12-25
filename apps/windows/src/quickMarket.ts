import type { EquipmentItem, ParsedItem } from '@vaaluation/shared-types';
import {
  EXALTED_ID,
  CHAOS_ID,
  DIVINE_ID,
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
import { DailyData, type DailyRequest } from './dailyData';
import type { GearExplanation } from './gearDemand';

export const startLeague = data.league;
export const userAgent =
  'CHApoe-Overlay/0.5.1 (https://github.com/RacerCHA/ExileWorth-RU)';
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
const snapshotLife = 7 * 24 * HOUR;
const uncut = /^Uncut (?:Skill|Spirit|Support) Gem(?: \(Level \d+\))?$/i;
const supplyClass =
  /^(?:(?:stackable |atlas )?currency|runes|soul cores|omens|map fragments|pinnacle keys|vault keys|breachstones|uncut (?:skill|support|spirit) gems|предзнаменования|ядра душ|осколки карт|неогран[её]нные камни (?:умений|поддержки|духа))$/iu;

// Some gems use the gem clipboard format, which does not retain stackSize.
// A damaged or partial stack line must not turn into a quote for a single item.
function stackQuantity(item: ParsedItem): number | undefined {
  const copy = item.normalizedText ?? item.rawText;
  const line = /^Stack Size:[ \t]*(.*)$/im.exec(copy);
  let stack = item.stackSize;
  if (line) {
    const match = /^(\d+(?:,\d{3})*)\s*\/\s*(\d+(?:,\d{3})*)$/.exec(line[1]!.trim());
    if (!match) return;
    stack = {
      current: Number(match[1]!.replaceAll(',', '')),
      max: Number(match[2]!.replaceAll(',', '')),
    };
  }
  if (!stack) return 1;
  const { current, max } = stack;
  if (
    Number.isSafeInteger(current) &&
    Number.isSafeInteger(max) &&
    current > 0 &&
    current <= max
  )
    return current;
}

function previousHours(at: number, hours: ExchangeSheet[]) {
  const byHour = new Map<number, ExchangeSheet>();
  for (const hour of hours) {
    if (
      hour?.leagues &&
      typeof hour.leagues === 'object' &&
      Number.isSafeInteger(hour.at) &&
      hour.at < at &&
      hour.at > at - 6 * HOUR &&
      hour.at % HOUR === 0
    )
      byHour.set(hour.at, hour);
  }
  return Array.from(byHour.values()).sort((a, b) => b.at - a.at);
}

function exchangeIds(
  item: ParsedItem,
  hours: ExchangeSheet[],
): { ids: string[] } | { reason: string } | null {
  if (
    item.kind === 'equipment' &&
    (item.rarity !== 'normal' ||
      !item.identified ||
      item.sockets ||
      item.mirrored ||
      item.sanctified ||
      item.influences.length ||
      item.fractured ||
      item.veiled ||
      item.desecrated ||
      item.quality ||
      item.corrupted)
  )
    return null;
  if (
    item.kind === 'map' ||
    (item.kind === 'gem' && (item.quality || item.corrupted || item.sockets))
  )
    return null;
  if (/^(quest items?|предметы заданий)$/iu.test(item.itemClass)) return null;
  let name = item.name;
  if (uncut.test(name) && !name.endsWith(')')) {
    // GemItem.level defaults to 1 if omitted, which would silently quote
    // a different tier. Require the level from the actual clipboard.
    const level = Number(
      /^Level:[ \t]*(\d+)\b/im.exec(item.normalizedText ?? item.rawText)?.[1],
    );
    if (!level) return { reason: 'Не указан уровень неогранённого камня.' };
    name += ' (Level ' + level + ')';
  }
  const ids = byName.get(key(name)) ?? [];
  if (
    item.kind === 'currency' ||
    item.kind === 'divinationCard' ||
    supplyClass.test(item.itemClass) ||
    uncut.test(name)
  ) {
    if (!ids.length) return { reason: 'Предмета нет в локальном справочнике биржи.' };
  } else {
    if (!ids.length || ids.every((id) => id.startsWith('Metadata/Items/Maps/')))
      return null;
    // The base catalogue includes ordinary skill supports as well as
    // tradable supports. Only a known exchange id can identify the latter.
    if (
      ids.every((id) => /^Metadata\/Items\/Gems?\//.test(id)) &&
      ![...hours, data.exchange as unknown as ExchangeSheet].some((hour) =>
        Object.values(hour.leagues).some((rows) => ids.some((id) => isRate(rows?.[id]))),
      )
    )
      return null;
  }
  return { ids };
}

// Platform storage is optional and may silently fall back to memory.
export interface LocalStore {
  read(name: string): unknown;
  write(name: string, data: unknown): void;
}
function fresh(at: number, now: number, age: number) {
  return Number.isSafeInteger(at) && at <= now + 120000 && now - at <= age;
}
export interface QuickEstimate extends GearExplanation {
  basis:
    'exchange' | 'unique' | 'listings' | 'materials' | 'model' | 'demand' | 'unknown';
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
  /** Skip automatic trade even if the current league has no usable quote. */
  exchangeOnly?: true;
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
  readonly daily: DailyData;
  get modelSheet() {
    return this.sheet;
  }
  private sheet = data.exchange as unknown as ExchangeSheet;
  private history: ExchangeSheet[] = [];
  private offlineHours: ExchangeSheet[] = [];
  private refreshAfter = 0;
  private uniqueAfter = 0;
  private readonly pages = new Map<string, UniquePage>();
  private readonly attempts = new Map<string, number>();
  constructor(
    private readonly store: LocalStore,
    private readonly clock: () => number = Date.now,
    private readonly request: DailyRequest = (url, init) => fetch(url, init),
  ) {
    this.daily = new DailyData(store, clock);
    const cached = store.read('hourly-v1') as ExchangeSheet | undefined;
    const saved = store.read('recent-hours-v1');
    const recent: ExchangeSheet[] = Array.isArray(saved) ? saved.slice(0, 5) : [];
    const seed = data as unknown as {
      exchange: ExchangeSheet;
      history?: ExchangeSheet[];
    };
    const candidates = [seed.exchange, ...(seed.history ?? []), ...recent];
    if (
      cached?.leagues &&
      typeof cached.leagues === 'object' &&
      cached.at > this.sheet.at &&
      cached.at % HOUR === 0 &&
      fresh(cached.at, this.clock(), snapshotLife)
    ) {
      if (fresh(cached.at, this.clock(), 24 * HOUR)) this.sheet = cached;
      // Preserve the most recent saved digest after an offline restart without
      // leaking expired rates into the ticker, bulk conversions or gear models.
      else this.offlineHours = [cached, ...previousHours(cached.at, candidates)];
    }
    this.history = previousHours(this.sheet.at, candidates);
    this.applyMarket();
    const cooldown = store.read('exchange-retry-v1');
    if (typeof cooldown === 'number' && Number.isFinite(cooldown))
      this.refreshAfter = cooldown;
  }
  private applyMarket() {
    const snapshot = this.daily.market;
    if (!snapshot) return;
    const previous = this.sheet;
    if (snapshot.exchange.at > previous.at) this.sheet = snapshot.exchange;
    this.history = previousHours(this.sheet.at, [
      snapshot.exchange,
      ...snapshot.history,
      previous,
      ...this.history,
    ]);
    for (const category of uniqueCategories) {
      const page = snapshot.uniques[category],
        k = category + '@' + page.league;
      const current = this.pages.get(k);
      if (current && page.at > current.at) this.pages.set(k, page);
    }
  }
  async refreshDaily() {
    await Promise.all([
      this.daily.refresh('builds', this.request, userAgent),
      this.daily.refresh('market', this.request, userAgent).then((updated) => {
        if (updated) this.applyMarket();
      }),
    ]);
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
      const previous = this.sheet;
      if (next.at < previous.at) return;
      this.sheet = next;
      this.history = previousHours(this.sheet.at, [previous, ...this.history]);
      this.store.write('recent-hours-v1', this.history);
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
    const now = this.clock();
    for (const sheet of [this.sheet, ...this.history]) {
      if (!fresh(sheet.at, now, 24 * HOUR)) continue;
      const row = sheet.leagues[league]?.[id];
      if (isRate(row)) return { row, at: sheet.at };
    }
  }
  // The cross rate is meaningful only if both legs are from the same
  // completed hour and the same league. Never borrow the model's stale rates.
  ticker(league: string) {
    const now = this.clock();
    for (const sheet of [this.sheet, ...this.history]) {
      if (!fresh(sheet.at, now, 24 * HOUR)) continue;
      const rows = sheet.leagues[league];
      const div = rows?.[DIVINE_ID],
        chaos = rows?.[CHAOS_ID];
      if (!isRate(div) || !isRate(chaos)) continue;
      const cross = div[0] / chaos[0];
      if (cross > 0 && Number.isFinite(cross))
        return {
          league,
          at: sheet.at,
          exPerDiv: div[0],
          exPerChaos: chaos[0],
          chaosPerDiv: cross,
        };
    }
    return null;
  }

  rate(league: string, trade: string): number | undefined {
    if (trade === 'exalted') return 1;
    const id = byTradeId.get(trade);
    return id ? this.readRate(league, id)?.row[0] : undefined;
  }
  exchange(item: ParsedItem, league: string): QuickEstimate | null {
    const now = this.clock();
    const hours =
      this.offlineHours[0] && this.offlineHours[0].at > this.sheet.at
        ? this.offlineHours
        : [this.sheet, ...this.history];
    const match = exchangeIds(item, hours);
    if (!match) return null;
    const quantity = stackQuantity(item);
    const missing = (reason: string): QuickEstimate => ({
      basis: 'unknown',
      exchangeOnly: true,
      source: 'Биржа GGG · нет цены',
      confidence: 'none',
      league,
      reason,
      ...(quantity ? { quantity } : {}),
    });
    if ('reason' in match) return missing(match.reason);
    const { ids } = match;
    if (!quantity) return missing('Не удалось прочитать размер стопки.');
    const usable = hours.filter((hour) => fresh(hour.at, now, snapshotLife));
    // Identical names may have multiple internal ids. Never choose between
    // different actively traded items or substitute the price of a lower tier.
    const priced = ids.flatMap((id) => {
      for (const hour of usable) {
        const rows = hour.leagues[league];
        const row = rows?.[id];
        if (isRate(row) && (id === EXALTED_ID ? row[0] === 1 : row[1] > 0))
          return [{ id, row, at: hour.at, rows }];
      }
      return [];
    });
    if (priced.length > 1)
      return missing('У нескольких биржевых предметов одинаковое название.');
    const current = priced[0];
    if (!current) {
      if (ids.length === 1 && ids[0] === EXALTED_ID)
        return {
          basis: 'exchange',
          exchangeOnly: true,
          low: quantity,
          high: quantity,
          unit: 1,
          quantity,
          league,
          confidence: 'high',
          source: 'Сфера возвышения',
          reason: 'Базовая валюта расчёта',
        };
      return missing(
        !usable.length
          ? 'Нет снимка биржи за последние 7 дней.'
          : !usable.some((hour) => Object.hasOwn(hour.leagues, league))
            ? 'В снимке нет данных для выбранной лиги.'
            : 'В снимке нет сделок по этому предмету.',
      );
    }
    const {
      row: [unit, sample],
      id,
      at,
      rows,
    } = current;
    const divine = rows?.[DIVINE_ID],
      chaos = rows?.[CHAOS_ID];
    // Leave the most recent VWAP intact. Compare with the median of other
    // completed hours, so an illiquid spike is visible, not averaged away.
    const prices = usable
      .flatMap((hour) => {
        const row = hour.leagues[league]?.[id];
        return hour.at < at && isRate(row) && row[1] > 0 ? [row[0]] : [];
      })
      .sort((a, b) => a - b);
    const middle = Math.floor(prices.length / 2);
    const median =
      prices.length >= 3
        ? (prices[middle]! + prices[Math.floor((prices.length - 1) / 2)]!) / 2
        : undefined;
    const change = median ? Math.round((unit / median - 1) * 100) : 0;
    const old = at !== hours[0]?.at || now - at > 3 * HOUR;
    const stale = now - at > 24 * HOUR;
    const volatile = Math.abs(change) >= 20;
    const thin = quantity > sample;
    const warning = thin
      ? 'Стопка больше часового объёма'
      : volatile
        ? 'Курс ' + (change > 0 ? '+' : '') + change + '% к медиане прошлых часов'
        : old
          ? 'Нет более свежих сделок'
          : sample < 10
            ? 'Малый объём сделок'
            : 'Средняя цена по объёму сделок';
    const total = Number((unit * quantity).toPrecision(12));
    if (!Number.isFinite(total) || total <= 0)
      return missing('Не удалось рассчитать стоимость стопки.');
    return {
      basis: 'exchange',
      exchangeOnly: true,
      ...(isRate(divine) && divine[1] > 0 ? { divineRate: divine[0] } : {}),
      ...(isRate(chaos) && chaos[1] > 0 ? { chaosRate: chaos[0] } : {}),
      low: total,
      high: total,
      unit,
      quantity,
      sample,
      at,
      league,
      confidence:
        id === EXALTED_ID
          ? 'high'
          : old || volatile || thin || sample < 10
            ? 'low'
            : sample >= 100
              ? 'high'
              : 'medium',
      source: stale ? 'Биржа GGG · старый снимок' : 'Биржа GGG · сделки за час',
      reason: id === EXALTED_ID ? 'Базовая валюта расчёта' : warning,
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
      const daily = this.daily.market?.uniques[category];
      if (daily?.league === league && (!page || daily.at > page.at)) page = daily;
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
      const res = await this.request(uniqueURL(league, category), {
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
