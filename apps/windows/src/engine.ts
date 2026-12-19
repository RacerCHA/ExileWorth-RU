import { parseItemText } from '@vaaluation/item-parser';
import {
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
  setFilterChoice,
  toPricedListings,
  tradeSearchUrl,
  type TradeClient,
} from '@vaaluation/trade-client';
import { windowsFilters, type WindowsFilter } from './filters';

/** Currencies the listing filter may restrict prices to. */
const LISTING_CURRENCIES = new Set(['alch', 'chaos', 'divine', 'exalted']);

export class PriceCheckEngine {
  private item: ReturnType<typeof parseItemText> | null = null;
  private filters: WindowsFilter[] = [];

  constructor(private readonly client: TradeClient) {}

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
  ) {
    const listingStatus = isListingStatus(status)
      ? status
      : defaultListingStatus(this.client.game);
    if (text !== null) {
      this.item = parseItemText(text);
      this.filters = [];
    }
    if (!this.item?.ok) throw new Error(this.item?.message ?? 'Copy an item first.');
    const { item } = this.item;
    const { leagues, selected } = await this.leagues(preferred);
    if (selected === null) throw new Error('No PC trade leagues are available.');
    const exchange = await this.client.quoteExchangeItem(item, selected);
    if (exchange !== null) {
      this.filters = [];
      return {
        leagues,
        selected,
        itemName: item.name,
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
    const game = this.client.game;
    if (text !== null || this.filters.length === 0)
      this.filters = windowsFilters(item, stats);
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
    let search = await this.client.search(selected, query);
    // Relax only automatic searches; honor a manually chosen filter set exactly.
    for (
      let attempt = 0;
      enabled === null && search.total === 0 && attempt < 2;
      attempt++
    ) {
      const next = relaxWeakest(filters);
      if (next === null) break;
      filters = next;
      query = makeQuery();
      search = await this.client.search(selected, query);
    }
    this.filters = filters;
    const fetched = await this.client.fetchListings(search.result, search.id);
    const itemName = item.name + itemStateSuffix(item);
    const first = firstAsk(search.result, fetched);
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
      itemName,
      filters: filters.map(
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
      ),
      watch: first && {
        url: tradeSearchUrl(selected, search.id, game),
        name: itemName || first.item.baseType || first.item.typeLine,
        icon: itemIcon(first.item.icon),
        query,
        sellerStatus: listingStatus,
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
    // Do not hold the listings behind a slow optional exchange quote. A late
    // response still fills the client's normal rate cache for the next check.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const rates = await Promise.race([
        this.client.currencyRates(league, quoteCurrencies, baseCurrency),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), 150);
        }),
      ]);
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
    } catch {
      // The base-currency median is still usable.
    } finally {
      clearTimeout(timer);
    }
    return {
      amount: spread.median,
      currency: baseCurrency,
      chaos: null,
      base: baseCurrency,
    };
  }
}
