import { fingerprint } from './fingerprint';
import type { EquipmentItem, ParsedItem } from '@vaaluation/shared-types';
import { parseItemText } from '@vaaluation/item-parser';
import {
  CHAOS_ID,
  DIVINE_ID,
  type FetchResult,
  type FetchResultItem,
} from '@vaaluation/trade-client';
import {
  gearProfile,
  gearValue,
  gearScore,
  isGearProfile,
  type Comparable,
} from './gearValue';
import type { QuickEstimate, QuickMarket, LocalStore } from './quickMarket';
import { HOUR, type ExchangeSheet } from './marketSheet';
import { leagueId } from './gearDemand';
import data from './quick-data.json';

const historyKey = 'gear-asks-v1';
const maxRows = 1200;
const bundled = data.exchange as unknown as ExchangeSheet;
function modelSnapshot(league: string, now: number, bundled: ExchangeSheet) {
  const age = now - bundled.at;
  if (age < -120000 || age > 35 * 24 * HOUR) return;
  const name = Object.keys(bundled.leagues).find((key) => leagueId(key) === league);
  const rows = name && bundled.leagues[name];
  if (!rows) return;
  const chaos = rows[CHAOS_ID],
    divine = rows[DIVINE_ID];
  if (chaos && divine) return { at: bundled.at, chaos: chaos[0], divine: divine[0] };
}
type Observation = Comparable & {
  key: string;
  offer?: string;
  currency?: string;
  amount?: number;
};
const anonymousKey = (values: string[]) => fingerprint(JSON.stringify(values), 32);
const isKey = (key: unknown) => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key);
const isCurrency = (id: unknown) =>
  typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id);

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
    item.incompleteMods ||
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
  // Keep the game's section boundaries. A key/value line on a rune must
  // never turn all the other affixes into non-modifier text.
  const sections = [
    mods(item.runeMods, ' (rune)'),
    mods(item.enchantMods, ' (enchant)'),
    mods(item.implicitMods, ' (implicit)'),
    mods(item.fracturedMods, ' (fractured)'),
    mods(item.desecratedMods, ' (desecrated)'),
    mods(item.explicitMods, ''),
    mods(item.craftedMods, ' (crafted)'),
  ].filter((lines) => lines.length);
  const copy = [
    'Item Class: ' + query.itemClass,
    'Rarity: ' + rarity[0]!.toUpperCase() + rarity.slice(1),
    ...(rarity === 'unique' ? [item.name!] : rarity === 'rare' ? ['Observed Item'] : []),
    base,
    '--------',
    ...props,
    ...(item.ilvl ? ['Item Level: ' + item.ilvl, '--------'] : []),
    ...sections.flatMap((lines, i) => (i ? ['--------', ...lines] : lines)),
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
            isKey(row.key) &&
            (row.offer === undefined || isKey(row.offer)) &&
            (row.indexed === undefined || Number.isSafeInteger(row.indexed)) &&
            ((row.currency === undefined && row.amount === undefined) ||
              (isCurrency(row.currency) &&
                Number.isFinite(row.amount) &&
                row.amount > 0)) &&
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
    const updated = new Set<string>();
    const at = this.now();
    for (const entry of rows) {
      const price = entry.listing.price,
        seller = entry.listing.account.name;
      if (
        !price ||
        !isCurrency(price.currency) ||
        !Number.isFinite(price.amount) ||
        price.amount <= 0 ||
        !seller.trim()
      )
        continue;
      const ex = this.market.rate(league, price.currency);
      if (!ex || !Number.isFinite(price.amount * ex)) continue;
      const parsed = listingItem(entry.item, query);
      if (!parsed) continue;
      const profile = gearProfile(parsed, entry.item.occupied);
      if (!profile) continue;
      // Retain distinct items. Only the nearest offer from each seller
      // counts when evaluating a particular target.
      const key = anonymousKey([
        leagueId(league),
        profile.type,
        parsed.rarity,
        seller.trim().toLowerCase(),
      ]);
      const offer = anonymousKey([key, entry.id || JSON.stringify(profile)]);
      const indexed = Date.parse(entry.listing.indexed);
      added.set(offer, {
        profile,
        key,
        offer,
        price: price.amount * ex,
        at,
        league,
        currency: price.currency,
        amount: price.amount,
        ...(Number.isSafeInteger(indexed) && indexed <= at ? { indexed } : {}),
      });
      updated.add(key);
      // 0.3.0 used the league's display name before normalization.
      updated.add(
        anonymousKey([league, profile.type, parsed.rarity, seller.toLowerCase()]),
      );
    }
    if (!added.size) return;
    this.recent = [
      ...this.recent.filter(
        (row) =>
          this.fresh(row) && !(row.offer ? added.has(row.offer) : updated.has(row.key)),
      ),
      ...added.values(),
    ].slice(-maxRows);
    this.store.write(historyKey, this.recent);
  }
  context(league: string, exactOnly = false) {
    const rate = (orb: string) => this.market.rate(league, orb);
    const leagueKey = leagueId(league);
    const now = this.now();
    const snapshot =
      modelSnapshot(leagueKey, now, this.market.modelSheet) ??
      modelSnapshot(leagueKey, now, bundled);
    const builds = this.market.daily.builds;
    const rates = new Map<string, number | undefined>();
    const comparables: Comparable[] = [];
    for (const row of this.recent) {
      if (leagueId(row.league) !== leagueKey || !this.fresh(row)) continue;
      if (!row.currency || !row.amount) {
        comparables.push(row);
        continue;
      }
      if (!rates.has(row.currency)) rates.set(row.currency, rate(row.currency));
      const current = rates.get(row.currency);
      if (current) comparables.push({ ...row, price: current * row.amount });
    }
    return {
      rate,
      score: (item: EquipmentItem) => gearScore(item, league, this.now(), builds),
      value: (item: EquipmentItem) =>
        gearValue(item, league, {
          rate,
          comparables,
          builds,
          exactOnly,
          now: this.now(),
          ...(snapshot ? { snapshot } : {}),
        }),
    };
  }
  quote(item: ParsedItem, league: string, refresh = false): QuickEstimate {
    const estimate = this.estimate(item, league, refresh);
    if (estimate.low && estimate.basis !== 'materials' && !estimate.exchangeOnly) {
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
        // A unique's public price already reflects its demand. Carry over
        // the descriptive utility only, without modifying that price.
        if (market) return value.factors?.length ? { ...value, ...market } : market;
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
