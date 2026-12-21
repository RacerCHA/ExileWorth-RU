import { parseItemText } from '@vaaluation/item-parser';
import {
  type ParsedItem,
  defaultListingStatus,
  isListingStatus,
  itemStateSuffix,
  resolveLeagueId,
} from '@vaaluation/shared-types';
import {
  buildQuery,
  firstAsk,
  itemIcon,
  distribution,
  relaxWeakest,
  StatIndex,
  setFilterChoice,
  skippedRussianRolls,
  toPricedListings,
  tradeSearchUrl,
  type TradeClient,
  type FetchResult,
  type ExchangeQuote,
  type PriceRequest,
} from '@vaaluation/trade-client';
import previewStats from './poe2-preview.json';
import { pricePreset, type PriceOptions } from './preferences';
import { windowsFilters, type WindowsFilter } from './filters';
import { itemIconName } from './gearValue';

/** Currencies the listing filter may restrict prices to. */
const LISTING_CURRENCIES = new Set(['alch', 'chaos', 'divine', 'exalted']);

// Edited filters can match an entirely different item. Reuse an existing
// response only when it carries the exact artwork identity of the copy.
export function matchedItemIcon(item: ParsedItem, rows: readonly FetchResult[]) {
  if (item.kind !== 'equipment') return;
  const unique = item.rarity === 'unique';
  const base = unique ? item.baseType : itemIconName(item);
  if (!base || (unique && (!item.identified || !item.name))) return;
  for (const { item: hit } of rows) {
    if (hit.baseType !== base) continue;
    const rarity = hit.rarity?.toLowerCase();
    if (
      unique
        ? rarity !== 'unique' || hit.name !== item.name
        : !rarity || !['normal', 'magic', 'rare'].includes(rarity)
    )
      continue;
    const url = itemIcon(hit.icon);
    if (
      url &&
      url.length <= 2048 &&
      /^https:\/\/web\.poecdn\.com\/gen\/image\/(?:[\w=-]+\/)*[\w-]+\.png$/.test(url)
    )
      return url;
  }
}

function displayFilters(filters: WindowsFilter[]) {
  return filters.map(
    ({
      key,
      label,
      selected,
      value,
      min,
      combinedKeys,
      tooltip,
      exact,
      choices,
      choice,
    }) => ({
      key,
      label,
      enabled: selected,
      choices,
      choice,
      value,
      min,
      combinedKeys,
      tooltip,
      exact: exact ?? false,
    }),
  );
}

let offlineIndex: StatIndex | undefined;
export class PriceCheckEngine {
  private item: ReturnType<typeof parseItemText> | null = null;
  private filters: WindowsFilter[] = [];
  private strictPreset = false;
  private tierFallback = false;
  private tierEmpty = false;
  private tierInferred = false;
  private liveIndex?: StatIndex;
  private missingTiers = false;

  constructor(
    private readonly client: TradeClient,
    private readonly observe?: (
      item: ParsedItem,
      league: string,
      rows: readonly FetchResult[],
    ) => void,
    private readonly observeBulk?: (league: string, quote: ExchangeQuote) => void,
  ) {}

  // Previewing a newly copied item or changed settings must never touch the
  // network or replace the active search. Online searches resolve IDs afresh.
  preview(text: string, options?: PriceOptions) {
    const parsed = parseItemText(text);
    if (!parsed.ok) throw new Error(parsed.message);
    const item = parsed.item;
    const itemName = (item.displayName ?? item.name) + itemStateSuffix(item, 'ru');
    const iconName = this.client.game === 'poe2' ? itemIconName(item) : undefined;
    if (this.client.game !== 'poe2' || item.kind !== 'equipment')
      return { itemName, iconName, filters: [], equipment: false };
    const stats =
      this.liveIndex ?? (offlineIndex ??= new StatIndex(previewStats, { game: 'poe2' }));
    const preset = pricePreset(item, windowsFilters(item, stats), options ?? {});
    return {
      itemName,
      iconName,
      equipment: true,
      filters: displayFilters(preset.rows),
      tierFallback: preset.tierFallback,
      tierEmpty: preset.tierEmpty,
      tierInferred: preset.tierInferred,
      missingTiers: preset.missingTiers,
    };
  }

  async leagues(preferred: string | null) {
    const leagues = await this.client.getLeagues();
    return { leagues, selected: resolveLeagueId(leagues, preferred) };
  }

  async check(
    text: string | null,
    preferred: string | null,
    enabled: readonly string[] | null,
    currency?: string,
    minimums?: Readonly<Record<string, number>>,
    status?: unknown,
    check?: PriceRequest,
    options?: PriceOptions,
  ) {
    const listingStatus = isListingStatus(status)
      ? status
      : defaultListingStatus(this.client.game);
    if (text !== null) {
      this.item = parseItemText(text);
      this.filters = [];
    }
    if (!this.item?.ok)
      throw new Error(this.item?.message ?? 'Сначала скопируйте предмет.');
    const { item } = this.item;
    const displayName = item.displayName ?? item.name;
    const iconName = this.client.game === 'poe2' ? itemIconName(item) : undefined;
    const { leagues, selected } = await this.leagues(preferred);
    if (selected === null) throw new Error('Нет доступных торговых лиг для ПК.');
    const exchange = await this.client.quoteExchangeItem(item, selected, check);
    if (exchange !== null) {
      this.observeBulk?.(selected, exchange);
      this.filters = [];
      return {
        leagues,
        selected,
        itemName: displayName,
        iconName,
        exchange,
        filters: [],
        total: exchange.offers.length,
        listings: exchange.offers.slice(0, 10).map((offer) => ({
          amount: offer.wantAmount / offer.giveAmount,
          currency: exchange.unit,
          accountName: offer.accountName,
          presence: 'online' as const,
          stock: offer.stock,
          minimum: offer.giveAmount,
        })),
        typical:
          exchange.perItemChaos === null
            ? null
            : {
                amount: exchange.perItemChaos,
                currency: exchange.unit,
                chaos: null,
                base: exchange.unit,
              },
        tradeUrl: exchange.url,
      };
    }
    const [stats, baseTypes] = await Promise.all([
      this.client.getStatIndex(),
      this.client.getBaseTypeIndex(),
    ]);
    this.liveIndex = stats;
    const game = this.client.game;
    if (text !== null || this.filters.length === 0) {
      const preset = pricePreset(
        item,
        windowsFilters(item, stats),
        game === 'poe2' ? (enabled === null ? (options ?? {}) : {}) : undefined,
      );
      this.filters = preset.rows;
      this.strictPreset = preset.strict;
      this.missingTiers = preset.missingTiers;
      this.tierFallback = preset.tierFallback;
      this.tierEmpty = preset.tierEmpty;
      this.tierInferred = preset.tierInferred;
    }
    const requested = enabled === null ? null : new Set(enabled);
    let filters = this.filters;
    if (requested !== null) {
      // Every selector travels as key=option, including explicit Any.
      // Older callers send just the checkboxes, retaining copied defaults.
      for (const row of this.filters) {
        const choice = row.choices?.find((option) =>
          requested.has(row.key + '=' + option.id),
        );
        if (choice) filters = setFilterChoice(filters, row.key, choice.id);
      }
      filters = filters.map((row) =>
        row.choices ? row : { ...row, selected: requested.has(row.key) },
      );
    }
    filters = filters.map((filter) => {
      const min = minimums?.[filter.key];
      return typeof min === 'number' && Number.isFinite(min) && filter.value !== null
        ? { ...filter, min, max: filter.exact ? min : null }
        : filter;
    });
    const combined = new Set(
      filters.filter((row) => row.selected).flatMap((row) => row.combinedKeys ?? []),
    );
    if (combined.size)
      filters = filters.map((filter) =>
        combined.has(filter.key) ? { ...filter, selected: false } : filter,
      );
    const itemName = displayName + itemStateSuffix(item, 'ru');
    const details = {
      itemName,
      iconName,
      missingTiers: enabled === null && this.missingTiers,
      tierFallback: enabled === null && this.tierFallback,
      tierEmpty: enabled === null && this.tierEmpty,
      tierInferred: this.tierInferred,
      skippedRolls: skippedRussianRolls(item, filters),
    };
    // Empty tier presets should never ask the market for the price of an
    // unfiltered category. Keep editable rows for an explicit manual search.
    if (details.tierEmpty) {
      return {
        ...details,
        leagues,
        exchange: null,
        selected,
        status: listingStatus,
        total: 0,
        listings: [],
        typical: null,
        filters: displayFilters(filters),
        tradeUrl: '',
        watch: null,
      };
    }
    const makeQuery = () => {
      const query = buildQuery(item, filters, {
        baseTypes,
        game,
        status: listingStatus,
      });
      if (currency !== undefined && LISTING_CURRENCIES.has(currency)) {
        return {
          ...query,
          query: {
            ...query.query,
            filters: {
              ...query.query.filters,
              trade_filters: { filters: { price: { option: currency } } },
            },
          },
        };
      }
      return query;
    };
    let query = makeQuery();
    let search = await this.client.search(selected, query, false, check);
    // Relax only automatic searches; honor a manually chosen filter set exactly.
    for (
      let attempt = 0;
      !this.strictPreset &&
      enabled === null &&
      search.total === 0 &&
      attempt < (game === 'poe2' ? 1 : 2);
      attempt++
    ) {
      const next = relaxWeakest(filters);
      if (next === null) break;
      filters = next;
      query = makeQuery();
      search = await this.client.search(selected, query, false, check);
    }
    this.filters = filters;
    const fetched = await this.client.fetchListings(
      search.result,
      search.id,
      false,
      check,
    );
    const first = firstAsk(search.result, fetched);
    if (game === 'poe2') this.observe?.(item, selected, fetched);
    const byId = new Map(fetched.map((entry) => [entry.id, entry]));
    const listings = toPricedListings(
      search.result.slice(0, 10).flatMap((id) => {
        const entry = byId.get(id);
        return entry === undefined ? [] : [entry];
      }),
    );
    return {
      leagues,
      exchange: null,
      selected,
      status: listingStatus,
      total: search.total,
      listings,
      typical: await this.typical(selected, listings),
      ...details,
      matchedIconUrl: game === 'poe2' ? matchedItemIcon(item, fetched) : undefined,
      filters: displayFilters(filters),
      watch: first && {
        url: tradeSearchUrl(selected, search.id, game),
        name: itemName || first.item.baseType || first.item.typeLine,
        icon: itemIcon(first.item.icon),
        query,
        sellerStatus: listingStatus,
        seller: first.listing.account?.name,
        price: first.listing.price?.amount,
        currency: first.listing.price?.currency,
        checked: Date.now(),
      },
      tradeUrl: tradeSearchUrl(selected, search.id, game),
    };
  }

  /**
   * The headline price: the median asking price, restated in the largest
   * currency it is worth at least one of (Divine Orbs on PoE 1; Chaos or
   * Divine Orbs on PoE 2, where prices are compared in exalted). The exchange
   * rate is cached by the client, so repeated checks do not each spend a
   * request; if it fails, the base figure stands on its own.
   *
   * `chaos` keeps its historical name: it is the amount in `base`, the game's
   * everyday unit, shown under a restated headline.
   */
  private async typical(
    league: string,
    listings: ReturnType<typeof toPricedListings>,
  ): Promise<{
    amount: number;
    currency: string;
    chaos: number | null;
    base: string;
  } | null> {
    const spread = distribution(listings);
    if (spread === null) return null;
    const { baseCurrency, quoteCurrencies } = this.client.profile;
    if (spread.currency !== baseCurrency) {
      return {
        amount: spread.median,
        currency: spread.currency,
        chaos: null,
        base: baseCurrency,
      };
    }
    // Never wait on a conversion. Use fresh rates from a prior lookup and
    // populate the cache at background priority when there is no quote yet.
    const rates = this.client.cachedRates(league, quoteCurrencies, baseCurrency);
    if (!rates) {
      void this.client
        .currencyRates(league, quoteCurrencies, baseCurrency, { background: true })
        .catch(() => {});
    } else {
      let best: { currency: string; rate: number } | null = null;
      for (const currency of quoteCurrencies) {
        const rate = rates?.get(currency)?.median ?? 0;
        if (rate > 0 && spread.median >= rate && rate > (best?.rate ?? 0))
          best = { currency, rate };
      }
      if (best !== null) {
        return {
          amount: spread.median / best.rate,
          currency: best.currency,
          chaos: spread.median,
          base: baseCurrency,
        };
      }
    }
    return {
      amount: spread.median,
      currency: baseCurrency,
      chaos: null,
      base: baseCurrency,
    };
  }
}
