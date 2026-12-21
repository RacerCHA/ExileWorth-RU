import type { Game } from '@vaaluation/shared-types';
import type { FetchLike } from './client';
import type { CurrencyHistoryClient, Market } from './history';
import { absoluteIconUrl } from './icons';
import { TradeError } from './types';

/**
 * The currency market: every item traded on GGG's in-game Currency Exchange,
 * priced from completed trades.
 *
 * GGG publishes an hourly digest of every exchange market (both sides' traded
 * volumes, per league), keyed by internal item ids such as
 * "Metadata/Items/Currency/CurrencyRerollRare". Names for those ids come from
 * the community RePoE data (game-file data owned by GGG), fetched at runtime
 * and never bundled. Icons prefer GGG's trade catalogue, with poe.ninja artwork
 * for missing PoE 2 exchange images.
 */

export const CHAOS_ID = 'Metadata/Items/Currency/CurrencyRerollRare';
export const DIVINE_ID = 'Metadata/Items/Currency/CurrencyModValues';
/** Exalted Orb: a minor currency in PoE 1, the everyday unit of PoE 2. */
export const EXALTED_ID = 'Metadata/Items/Currency/CurrencyAddModToRare';

/** Game-file item names (RePoE, maintained fork). Owned by GGG; loaded on demand. */
export const REPOE_BASE_ITEMS_URL = 'https://repoe-fork.github.io/base_items.min.json';
/** The same table for Path of Exile 2, whose item ids and names differ. */
export const REPOE_POE2_BASE_ITEMS_URL =
  'https://repoe-fork.github.io/poe2/base_items.min.json';

export type MarketPeriod = '24h' | '7d' | '30d';

/** Categories in reading order. Keys are GGG's own trade catalogue group ids. */
export const MARKET_CATEGORIES: readonly { id: string; label: string }[] = [
  { id: 'Currency', label: 'Currency' },
  { id: 'Fragments', label: 'Fragments' },
  { id: 'Essences', label: 'Essences' },
  { id: 'Delve', label: 'Fossils & Resonators' },
  { id: 'Oils', label: 'Oils' },
  { id: 'Catalysts', label: 'Catalysts' },
  { id: 'DeliriumOrbs', label: 'Delirium Orbs' },
  { id: 'Ancestor', label: 'Tattoos & Omens' },
  { id: 'Runegrafts', label: 'Runegrafts' },
  { id: 'Keepers', label: 'Foulborn & Wombgifts' },
  { id: 'Expedition', label: 'Expedition' },
  { id: 'EnshroudingCrystals', label: 'Crystals' },
  { id: 'Sanctum', label: 'Sanctum' },
  { id: 'Heist', label: 'Heist' },
  { id: 'Beasts', label: 'Beasts' },
  { id: 'Cards', label: 'Divination Cards' },
  { id: 'MapKey', label: 'Maps' },
  { id: 'Other', label: 'Other' },
];

/**
 * PoE 2's trade catalogue groups (GGG `/api/trade2/data/static`, read
 * 2026-12-11), in reading order.
 */
export const POE2_MARKET_CATEGORIES: readonly { id: string; label: string }[] = [
  { id: 'Currency', label: 'Currency' },
  { id: 'Fragments', label: 'Fragments' },
  { id: 'Runes', label: 'Runes' },
  { id: 'Essences', label: 'Essences' },
  { id: 'Abyss', label: 'Abyssal Bones' },
  { id: 'Breach', label: 'Breach' },
  { id: 'Delirium', label: 'Delirium' },
  { id: 'Ritual', label: 'Ritual & Omens' },
  { id: 'Expedition', label: 'Expedition' },
  { id: 'Vaal', label: 'Vaal' },
  { id: 'UncutGems', label: 'Uncut Gems' },
  { id: 'LineageSupportGems', label: 'Lineage Support Gems' },
  { id: 'Waystones', label: 'Waystones' },
  { id: 'Forgemarks', label: 'Forgemarks & Bloodmarks' },
  { id: 'Verisium', label: 'Verisium' },
  { id: 'Other', label: 'Other' },
];

/**
 * What the Currency page needs to know about one game's exchange. Prices are
 * kept in the game's everyday unit: Chaos in PoE 1, Exalted in PoE 2.
 */
export interface MarketProfile {
  readonly game: Game;
  /** Item id every price is measured in. */
  readonly baseId: string;
  readonly baseName: string;
  /** Short suffix shown after a price in the base unit. */
  readonly baseShort: string;
  readonly categories: readonly { id: string; label: string }[];
  readonly namesUrl: string;
}

export const POE1_MARKET: MarketProfile = {
  game: 'poe1',
  baseId: CHAOS_ID,
  baseName: 'Chaos Orb',
  baseShort: 'c',
  categories: MARKET_CATEGORIES,
  namesUrl: REPOE_BASE_ITEMS_URL,
};

export const POE2_MARKET: MarketProfile = {
  game: 'poe2',
  baseId: EXALTED_ID,
  baseName: 'Exalted Orb',
  baseShort: 'ex',
  categories: POE2_MARKET_CATEGORIES,
  namesUrl: REPOE_POE2_BASE_ITEMS_URL,
};

export function marketProfile(game: Game = 'poe1'): MarketProfile {
  return game === 'poe2' ? POE2_MARKET : POE1_MARKET;
}

export interface MarketItem {
  /** GGG's internal item id, as used by the exchange digests. */
  readonly id: string;
  readonly name: string;
  /** One of the game's market category ids. */
  readonly category: string;
  /** Absolute inventory image URL, preferring the official trade catalogue. */
  readonly icon: string | null;
  /** The trade site's exchange id ("chaos", "divine", …), when known. */
  readonly tradeId: string | null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const normal = (text: string) =>
  text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

/** "CurrencyEssenceWoe6" → "Currency Essence Woe 6": an honest label for an unknown id. */
function fallbackName(id: string): string {
  const leaf = id.split('/').at(-1) ?? id;
  return leaf
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .trim();
}

// PoE 2 exchange-only items can be absent from the static trade list.
// Inventory filenames are stable even when the displayed name is different.
function exchangeArt(entry: Record<string, unknown>): string | null {
  const itemClass = entry.item_class;
  if (
    itemClass !== 'Support Skill Gem' &&
    itemClass !== 'SoulCore' &&
    itemClass !== 'MapFragment' &&
    itemClass !== 'StackableCurrency'
  )
    return null;
  const visual = entry.visual_identity;
  if (!record(visual) || typeof visual.dds_file !== 'string') return null;
  const file = /^Art\/2DItems\/(?:[a-z0-9_-]+\/)*([a-z0-9_-]+)\.dds$/i.exec(
    visual.dds_file,
  )?.[1];
  if (!file) return null;
  return `https://assets.poe.ninja/poe2/items/${itemClass.replace(/ /g, '').toLowerCase()}/${file.toLowerCase()}.webp`;
}

/** Names and categories for exchange item ids. */
export class MarketCatalog {
  private readonly names = new Map<
    string,
    { name: string; itemClass: string; art: string | null }
  >();
  private readonly byName = new Map<
    string,
    { category: string; icon: string | null; tradeId: string }
  >();
  private readonly items = new Map<string, MarketItem>();

  /**
   * @param baseItems RePoE `base_items` JSON: metadata id → { name, item_class }.
   * @param staticData GGG `/api/trade/data/static` response, of the same game.
   * @param categories The game's market categories; anything else is Other.
   */
  constructor(
    baseItems: unknown,
    staticData: unknown,
    categories: readonly { id: string }[] = MARKET_CATEGORIES,
  ) {
    if (!record(baseItems)) throw new Error('The item name table could not be read.');
    const known = new Set(categories.map((category) => category.id));
    const poe2 = known.has('LineageSupportGems');
    for (const [id, entry] of Object.entries(baseItems)) {
      if (!record(entry) || typeof entry.name !== 'string' || entry.name.trim() === '')
        continue;
      this.names.set(id, {
        name: entry.name.trim(),
        art: poe2 ? exchangeArt(entry) : null,
        itemClass: typeof entry.item_class === 'string' ? entry.item_class : '',
      });
    }
    if (record(staticData) && Array.isArray(staticData.result)) {
      for (const group of staticData.result) {
        if (
          !record(group) ||
          typeof group.id !== 'string' ||
          !Array.isArray(group.entries)
        )
          continue;
        const category = known.has(group.id) ? group.id : 'Other';
        for (const entry of group.entries) {
          if (
            !record(entry) ||
            typeof entry.text !== 'string' ||
            typeof entry.id !== 'string'
          )
            continue;
          const key = normal(entry.text);
          const existing = this.byName.get(key);
          if (existing) {
            if (!existing.icon && typeof entry.image === 'string' && entry.image)
              existing.icon = absoluteIconUrl(entry.image);
            continue;
          }
          this.byName.set(key, {
            category,
            icon:
              typeof entry.image === 'string' && entry.image !== ''
                ? absoluteIconUrl(entry.image)
                : null,
            tradeId: entry.id,
          });
        }
      }
    }
  }

  item(id: string): MarketItem {
    const cached = this.items.get(id);
    if (cached) return cached;
    const named = this.names.get(id);
    const name = named?.name ?? fallbackName(id);
    const official = this.byName.get(normal(name));
    const category =
      official?.category ??
      (named?.itemClass === 'Support Skill Gem' && id.includes('/SupportGem')
        ? 'LineageSupportGems'
        : named?.itemClass === 'DivinationCard' || id.includes('/DivinationCards/')
          ? 'Cards'
          : id.includes('/MapFragments/')
            ? 'Fragments'
            : 'Other');
    const item: MarketItem = {
      id,
      name,
      category,
      // GGG omits images for Cards. They share one inventory icon in the game.
      icon:
        official?.icon ??
        named?.art ??
        (category === 'Cards'
          ? absoluteIconUrl('/image/Art/2DItems/Divination/InventoryIcon.png')
          : null),
      tradeId: official?.tradeId ?? null,
    };
    this.items.set(id, item);
    return item;
  }
}

/**
 * Fetches one game's RePoE name table and GGG catalogue, and builds the
 * catalog. `staticData` must come from the same game's trade site.
 */
export async function loadMarketCatalog(
  fetch: FetchLike,
  userAgent: string,
  staticData: Promise<unknown>,
  game: Game = 'poe1',
): Promise<MarketCatalog> {
  const profile = marketProfile(game);
  const response = await fetch(profile.namesUrl, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Item names unavailable (${response.status}).`);
  return new MarketCatalog(
    JSON.parse(await response.text()),
    await staticData,
    profile.categories,
  );
}

/**
 * Traded volumes for one item against the base unit and against Divine over
 * some hours. `chaos` is the base-unit side (Exalted in PoE 2).
 */
interface Totals {
  chaos: number;
  itemForChaos: number;
  divine: number;
  itemForDivine: number;
}

/**
 * Volume-weighted prices for every item over a set of hourly digests, in the
 * base unit (Chaos by default; PoE 2 passes Exalted). The result's `chaos`
 * field keeps its historical name: it is the amount in `base`.
 * Trades against Divine Orbs count too, converted at the same hours' Divine
 * price, so an item traded mostly for Divines is still priced. Trades between
 * two other items cannot be valued and are left out.
 */
export function priceHours(
  digests: readonly (readonly Market[])[],
  league: string,
  base: string = CHAOS_ID,
): Map<string, { chaos: number; volume: number }> {
  const totals = new Map<string, Totals>();
  const entry = (id: string) => {
    let found = totals.get(id);
    if (!found)
      totals.set(
        id,
        (found = { chaos: 0, itemForChaos: 0, divine: 0, itemForDivine: 0 }),
      );
    return found;
  };
  for (const markets of digests) {
    for (const market of markets) {
      if (market.league !== league) continue;
      const ids = Object.keys(market.volume);
      if (ids.length !== 2) continue;
      const chaos = market.volume[base];
      const divine = market.volume[DIVINE_ID];
      const other = ids.find((id) => id !== base && id !== DIVINE_ID);
      if (chaos !== undefined && divine !== undefined) {
        const totalsForDivine = entry(DIVINE_ID);
        totalsForDivine.chaos += chaos;
        totalsForDivine.itemForChaos += divine;
      } else if (other !== undefined && chaos !== undefined) {
        const totalsForItem = entry(other);
        totalsForItem.chaos += chaos;
        totalsForItem.itemForChaos += market.volume[other]!;
      } else if (other !== undefined && divine !== undefined) {
        const totalsForItem = entry(other);
        totalsForItem.divine += divine;
        totalsForItem.itemForDivine += market.volume[other]!;
      }
    }
  }
  const divineTotals = totals.get(DIVINE_ID);
  const divineChaos =
    divineTotals && divineTotals.itemForChaos > 0
      ? divineTotals.chaos / divineTotals.itemForChaos
      : null;
  const prices = new Map<string, { chaos: number; volume: number }>();
  prices.set(base, { chaos: 1, volume: 0 });
  for (const [id, item] of totals) {
    const valuedDivine = divineChaos !== null && id !== DIVINE_ID;
    const chaos = item.chaos + (valuedDivine ? item.divine * divineChaos! : 0);
    const count = item.itemForChaos + (valuedDivine ? item.itemForDivine : 0);
    if (count <= 0 || chaos <= 0) continue;
    const price = chaos / count;
    if (Number.isFinite(price) && price > 0)
      prices.set(id, { chaos: price, volume: item.itemForChaos + item.itemForDivine });
  }
  return prices;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * The hours each point of a period's series aggregates, oldest first.
 * 24h: each hour. 7d: four hours per day (every six hours). 30d: one hour a day.
 */
export function periodBuckets(period: MarketPeriod, latestHour: number): number[][] {
  if (period === '24h') {
    return Array.from({ length: 24 }, (_, index) => [latestHour - (23 - index) * HOUR]);
  }
  if (period === '7d') {
    return Array.from({ length: 7 }, (_, index) => {
      const end = latestHour - (6 - index) * DAY;
      return [0, 6, 12, 18].map((offset) => end - offset * HOUR).reverse();
    });
  }
  return Array.from({ length: 30 }, (_, index) => [latestHour - (29 - index) * DAY]);
}

export interface MarketRow {
  readonly item: MarketItem;
  /**
   * Value of one item in the snapshot's base unit (Chaos in PoE 1, Exalted in
   * PoE 2) over the last 24 hours of completed trades.
   */
  readonly chaos: number;
  /** Items traded over those 24 hours. */
  readonly volume: number;
  /** Base-unit value per point of the period, oldest first; null where nothing traded. */
  readonly series: readonly (number | null)[];
  /** Percent change between the first and last priced points, if both exist. */
  readonly change: number | null;
}

export interface MarketSnapshot {
  readonly game: Game;
  /** Item id the rows' values are measured in. */
  readonly base: string;
  readonly league: string;
  readonly period: MarketPeriod;
  /** Start of the newest completed hour included. */
  readonly latestHour: number;
  readonly rows: readonly MarketRow[];
  /** Hours that could not be loaded; their points stay gaps. */
  readonly failedHours: number;
}

export function percentChange(series: readonly (number | null)[]): number | null {
  const priced = series.filter((value): value is number => value !== null);
  if (priced.length < 2) return null;
  const first = priced[0]!;
  const last = priced.at(-1)!;
  return first > 0 ? ((last - first) / first) * 100 : null;
}

async function loadHours(
  history: CurrencyHistoryClient,
  hours: readonly number[],
  cancelled: () => boolean,
): Promise<{ digests: Map<number, Market[]>; failed: number }> {
  const digests = new Map<number, Market[]>();
  let failed = 0;
  for (const hour of hours) {
    if (cancelled()) break;
    try {
      digests.set(hour, await history.markets(hour));
    } catch (error) {
      failed += 1;
      // Stop after repeated failures rather than hammering the feed.
      if ((error instanceof TradeError && error.code === 'rate_limited') || failed >= 3)
        break;
    }
  }
  return { digests, failed };
}

/**
 * Prices every traded item for a league of the history client's game. The
 * price and volume always cover the last 24 hours; the series covers the
 * chosen period.
 */
export async function loadMarket(
  history: CurrencyHistoryClient,
  catalog: MarketCatalog,
  league: string,
  period: MarketPeriod,
  cancelled: () => boolean = () => false,
): Promise<MarketSnapshot> {
  const latestHour = history.latestHour();
  const window = periodBuckets('24h', latestHour);
  const buckets = period === '24h' ? window : periodBuckets(period, latestHour);
  const hours = [...new Set([...window.flat(), ...buckets.flat()])].sort((a, b) => b - a);
  const { digests, failed } = await loadHours(history, hours, cancelled);
  const hoursOf = (bucket: readonly number[]) =>
    bucket.flatMap((hour) => {
      const markets = digests.get(hour);
      return markets ? [markets] : [];
    });

  const base = marketProfile(history.game).baseId;
  const current = priceHours(hoursOf(window.flat()), league, base);
  const points = buckets.map((bucket) => priceHours(hoursOf(bucket), league, base));
  const rows: MarketRow[] = [];
  for (const [id, price] of current) {
    if (id === base) continue;
    const series = points.map((point) => point.get(id)?.chaos ?? null);
    rows.push({
      item: catalog.item(id),
      chaos: price.chaos,
      volume: price.volume,
      series,
      change: percentChange(series),
    });
  }
  rows.sort((a, b) => b.chaos - a.chaos);
  return {
    game: history.game,
    base,
    league,
    period,
    latestHour,
    rows,
    failedHours: failed,
  };
}

export interface ItemHistoryPoint {
  readonly at: number;
  /** Value of one item in the chosen unit; null where either side did not trade. */
  readonly value: number | null;
  readonly volume: number | null;
}

/** One item's value in a unit (any traded item) across a period. */
export async function loadItemHistory(
  history: CurrencyHistoryClient,
  league: string,
  itemId: string,
  unitId: string,
  period: MarketPeriod,
  cancelled: () => boolean = () => false,
): Promise<{ points: ItemHistoryPoint[]; failedHours: number }> {
  const buckets = periodBuckets(period, history.latestHour());
  const { digests, failed } = await loadHours(
    history,
    [...new Set(buckets.flat())].sort((a, b) => b - a),
    cancelled,
  );
  const base = marketProfile(history.game).baseId;
  const points = buckets.map((bucket) => {
    const prices = priceHours(
      bucket.flatMap((hour) => {
        const markets = digests.get(hour);
        return markets ? [markets] : [];
      }),
      league,
      base,
    );
    const item = prices.get(itemId);
    const unit = prices.get(unitId);
    return {
      at: bucket.at(-1)!,
      value: item && unit ? item.chaos / unit.chaos : null,
      volume: item?.volume ?? null,
    };
  });
  return { points, failedHours: failed };
}

/**
 * Converts a base-unit value (Chaos unless `base` says otherwise) into a
 * unit. "auto" reads like a player would say it: Divines once the value is
 * worth at least one, the base unit below that.
 */
export function inUnit(
  chaos: number,
  unit: string,
  unitChaos: ReadonlyMap<string, number>,
  base: string = CHAOS_ID,
): { amount: number; unit: string } | null {
  if (unit === 'auto') {
    const divine = unitChaos.get(DIVINE_ID);
    return divine !== undefined && chaos >= divine
      ? { amount: chaos / divine, unit: DIVINE_ID }
      : { amount: chaos, unit: base };
  }
  const rate = unit === base ? 1 : unitChaos.get(unit);
  return rate !== undefined && rate > 0 ? { amount: chaos / rate, unit } : null;
}
