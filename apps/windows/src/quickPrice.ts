import { createHash } from 'node:crypto';
import type { EquipmentItem, ParsedItem } from '@vaaluation/shared-types';
import { parseItemText } from '@vaaluation/item-parser';
import type { FetchResult, FetchResultItem } from '@vaaluation/trade-client';
import {
  gearProfile,
  gearValue,
  gearScore,
  isGearProfile,
  type Comparable,
} from './gearValue';
import type { QuickEstimate, QuickMarket, LocalStore } from './quickMarket';
import { HOUR } from './marketSheet';

const historyKey = 'gear-asks-v1';
const maxRows = 1200;
type Observation = Comparable & { key: string };

// Rebuild from the listing itself. A search can be broad or be edited by hand.
// Treating the searched item's rolls as a description of each hit biases prices.
function listingItem(item: FetchResultItem, query: EquipmentItem): EquipmentItem | null {
  const rarity = item.rarity?.toLowerCase();
  const base = item.baseType ?? item.typeLine;
  if (
    !base ||
    !rarity ||
    !['rare', 'magic', 'normal', 'unique'].includes(rarity) ||
    item.identified === false ||
    item.mirrored ||
    item.sanctified ||
    [base, query.itemClass, item.name].some((v) => v && /[\n\r]/.test(v))
  )
    return null;
  if (rarity === 'unique' && !item.name) return null;
  if (rarity !== 'normal' && !item.explicitMods?.length && !item.fracturedMods?.length)
    return null;
  const props = item.properties?.length ? [...item.properties, '--------'] : [];
  const mods = (list: readonly string[] | undefined, suffix: string) =>
    (list ?? []).flatMap((line) => line.split('\n').map((l) => l.trim() + suffix));
  const copy = [
    'Item Class: ' + query.itemClass,
    'Rarity: ' + rarity[0]!.toUpperCase() + rarity.slice(1),
    ...(rarity === 'unique' ? [item.name!] : rarity === 'rare' ? ['Observed Item'] : []),
    base,
    '--------',
    ...props,
    ...(item.ilvl ? ['Item Level: ' + item.ilvl, '--------'] : []),
    ...mods(item.implicitMods, ' (implicit)'),
    ...mods(item.fracturedMods, ' (fractured)'),
    ...mods(item.explicitMods, ''),
    ...mods(item.craftedMods, ' (crafted)'),
    ...mods(item.runeMods, ' (rune)'),
    ...(item.corrupted ? ['--------', 'Corrupted'] : []),
  ].join('\n');
  const parsed = parseItemText(copy);
  if (!parsed.ok || parsed.item.kind !== 'equipment') return null;
  if (item.socketCount)
    return {
      ...parsed.item,
      sockets: { total: item.socketCount, groups: [], maxLinks: 0 },
    };
  return parsed.item;
}

export class QuickPrice {
  private recent: Observation[] = [];
  constructor(
    readonly market: QuickMarket,
    private readonly store: LocalStore,
    private readonly now: () => number = Date.now,
  ) {
    const history = store.read(historyKey);
    if (Array.isArray(history))
      this.recent = history
        .slice(-maxRows)
        .filter(
          (row): row is Observation =>
            row &&
            typeof row.key === 'string' &&
            /^[a-f0-9]{32}$/.test(row.key) &&
            typeof row.league === 'string' &&
            Number.isFinite(row.price) &&
            row.price > 0 &&
            isGearProfile(row.profile) &&
            this.fresh(row),
        );
  }
  private fresh(row: Observation) {
    const age = this.now() - row.at;
    return Number.isSafeInteger(row.at) && age >= 0 && age < 24 * HOUR;
  }
  observe(query: ParsedItem, league: string, rows: readonly FetchResult[]) {
    if (query.kind !== 'equipment' || !league) return;
    const added = new Map<string, Observation>();
    for (const entry of rows) {
      const price = entry.listing.price,
        seller = entry.listing.account.name;
      if (!price || !Number.isFinite(price.amount) || price.amount <= 0 || !seller)
        continue;
      const ex = this.market.rate(league, price.currency);
      if (!ex || !Number.isFinite(price.amount * ex)) continue;
      const parsed = listingItem(entry.item, query);
      if (!parsed) continue;
      const profile = gearProfile(parsed);
      if (!profile) continue;
      // One observation per seller, slot and rarity even across related bases. Persist
      // neither the account name nor the listing id nor the original clipboard.
      const key = createHash('sha256')
        .update(
          JSON.stringify([league, profile.type, parsed.rarity, seller.toLowerCase()]),
        )
        .digest('hex')
        .slice(0, 32);
      if ((added.get(key)?.price ?? Infinity) <= price.amount * ex) continue;
      added.set(key, { profile, key, price: price.amount * ex, at: this.now(), league });
    }
    if (!added.size) return;
    this.recent = [
      ...this.recent.filter((row) => this.fresh(row) && !added.has(row.key)),
      ...added.values(),
    ].slice(-maxRows);
    this.store.write(historyKey, this.recent);
  }
  context(league: string) {
    const rate = (orb: string) => this.market.rate(league, orb);
    const comparables = this.recent.filter(
      (row) => row.league === league && this.fresh(row),
    );
    return {
      rate,
      score: (item: EquipmentItem) => gearScore(item, league),
      value: (item: EquipmentItem) =>
        gearValue(item, league, { rate, comparables, now: this.now() }),
    };
  }
  quote(item: ParsedItem, league: string, refresh = false): QuickEstimate {
    const estimate = this.estimate(item, league, refresh);
    if (estimate.low && estimate.basis !== 'materials') {
      const div = this.market.rate(league, 'divine');
      const chaos = this.market.rate(league, 'chaos');
      if (div) estimate.divineRate = div;
      if (chaos) estimate.chaosRate = chaos;
    }
    return estimate;
  }
  private estimate(item: ParsedItem, league: string, refresh: boolean): QuickEstimate {
    const exchange = this.market.exchange(item, league);
    if (exchange) return exchange;
    if (item.kind === 'equipment') {
      const value = this.context(league).value(item);
      if (item.rarity === 'unique' && value.basis !== 'listings') {
        const market = this.market.unique(item, league, refresh);
        if (market) return market;
      }
      return { ...value, league };
    }
    return {
      basis: 'unknown',
      league,
      source: 'Нет сопоставимых сделок',
      confidence: 'none',
      reason: 'Уточните цену на торговле для выбранной лиги.',
    };
  }
}
