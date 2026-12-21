import { isListingStatus, type ListingStatus, type Game } from '@vaaluation/shared-types';
import type { TradeQuery } from './types';
import type { TradeClient } from './client';
import { tradeSearchUrl } from './game';

export interface WatchItem {
  url: string;
  seller?: string | undefined;
  sellerStatus?: ListingStatus;
  resultUrl?: string;
  name: string;
  icon?: string | undefined;
  price?: number;
  currency: string;
  target?: number;
  targetCurrency?: string | undefined;
  alerted?: boolean;
  query?: TradeQuery;
  firstAsk?: boolean;
  checked?: number;
  autoChecked?: number;
}

export function tradeLink(raw: string, game: Game, league: string) {
  const match =
    /^https:\/\/(?:(?:www|ru)\.)?(pathofexile2\.com\/trade\/search\/poe2|pathofexile\.com\/trade2\/search\/poe2|pathofexile\.com\/trade\/search)\/([^/?#]+)\/([a-zA-Z0-9_-]{1,16384})={0,2}(?:\/live)?\/?(?:[?#].*)?$/.exec(
      raw.trim(),
    );
  if (!match || (match[1]! === 'pathofexile.com/trade/search') !== (game === 'poe1'))
    return null;
  try {
    if (decodeURIComponent(match[2]!) !== league) return null;
    return match[1]!.startsWith('pathofexile2.')
      ? 'https://pathofexile2.com/trade/search/poe2/' +
          encodeURIComponent(league) +
          '/' +
          match[3]!
      : tradeSearchUrl(league, match[3]!, game);
  } catch {
    return null;
  }
}
export function itemIcon(raw?: string) {
  if (!raw) return undefined;
  const url = raw.startsWith('/') ? 'https://web.poecdn.com' + raw : raw;
  return /^https:\/\/(?:web|web2|web3)\.poecdn\.com\/(?:gen\/)?image\//.test(url)
    ? url
    : undefined;
}

export function refreshable(item: WatchItem) {
  return !!item.query || !!item.url.split('/').pop()?.startsWith('H4sI');
}
export function atTarget(item: WatchItem) {
  return (
    item.target !== undefined &&
    item.price !== undefined &&
    item.currency === (item.targetCurrency ?? item.currency) &&
    item.price <= item.target
  );
}
export function shareQuery(json: string): TradeQuery {
  const decoded = JSON.parse(json);
  const query = decoded?.query ?? decoded;
  if (
    !query ||
    !['online', 'onlineleague', 'any', 'securable', 'available'].includes(
      query.status?.option,
    ) ||
    (query.stats !== undefined && !Array.isArray(query.stats)) ||
    (query.term !== undefined && typeof query.term !== 'string')
  ) {
    throw new Error('Unsupported search filters. Copy a listed item search.');
  }
  return { query, sort: { price: 'asc' } };
}

export async function lookupWatch(
  client: Pick<TradeClient, 'search' | 'fetchListings'>,
  decodeSearch: (token: string) => Promise<string>,
  game: Game,
  league: string,
  item: WatchItem,
  background = false,
): Promise<WatchItem> {
  const url = tradeLink(item.url, game, league);
  if (!url)
    throw new Error('Copy the full search address for the selected game and league.');
  const token = url.slice(url.lastIndexOf('/') + 1);
  const source =
    item.query ??
    (token.startsWith('H4sI') ? shareQuery(await decodeSearch(token)) : null);
  if (!source)
    throw new Error(
      'This short link contains no filters. Use the full trade search URL or Watch item in Price Check.',
    );

  const option = item.sellerStatus ?? source.query.status.option;
  const sellerStatus = isListingStatus(option)
    ? option
    : option === 'onlineleague'
      ? 'online'
      : 'available';
  const query: TradeQuery = {
    query: { ...source.query, status: { option: sellerStatus } },
    sort: { price: 'asc' },
  };
  const search = await client.search(league, query, background);
  // Keep the original URL as the watch key even when the filtered search ID changes.
  const resultUrl = tradeSearchUrl(league, search.id, game);
  if (!search.result.length) {
    const empty = {
      ...item,
      url,
      resultUrl,
      sellerStatus,
      checked: Date.now(),
      firstAsk: true,
      name:
        item.name.trim() ||
        query.query.name ||
        query.query.type ||
        query.query.term ||
        'Trade search',
    };
    delete empty.price;
    delete empty.seller;
    return empty;
  }
  const listings = await client.fetchListings(
    search.result.slice(0, 10),
    search.id,
    background,
  );
  const first = firstAsk(search.result, listings);
  const price = first?.listing.price;
  if (!first || !price)
    throw new Error(
      'No priced listings found. Try again later or adjust the search filters.',
    );
  const name = [
    query.query.name,
    query.query.type,
    query.query.term,
    first.item.baseType,
    first.item.typeLine,
    first.item.name,
  ].find((x) => typeof x === 'string' && x.trim());
  return {
    ...item,
    url,
    resultUrl,
    sellerStatus,
    name: item.name.trim() || name || 'Trade search',
    icon: itemIcon(first.item.icon) ?? item.icon,
    seller: first.listing.account?.name,
    currency: price.currency,
    price: price.amount,
    firstAsk: true,
    checked: Date.now(),
    targetCurrency: item.targetCurrency ?? (item.target ? item.currency : undefined),
  };
}

export function firstAsk(
  ids: readonly string[],
  listings: Awaited<ReturnType<TradeClient['fetchListings']>>,
) {
  const priced = listings.filter((r) => r.listing.price && r.listing.price.amount > 0);
  const byId = new Map(priced.map((r) => [r.id, r]));
  return (
    ids
      .slice(0, 10)
      .map((id) => byId.get(id))
      .find(Boolean) ?? priced[0]
  );
}
