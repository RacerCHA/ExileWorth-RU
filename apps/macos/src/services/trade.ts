import { NativeModules } from 'react-native';
import {
  TradeClient,
  TradeLimits,
  CurrencyHistoryClient,
  loadMarketCatalog,
  MarketCatalog,
  marketProfile,
} from '@vaaluation/trade-client';
import currencies from '../../../windows/src/runeshape-currencies.json';
import type { FetchLike } from '@vaaluation/trade-client';
import type { Game } from '@vaaluation/shared-types';

const limits = new TradeLimits();
export const APP_VERSION = '0.1.32';
export const PROJECT_URL = 'https://github.com/wild-butterfly/ExileWorth';

/**
 * GGG's developer policy requires requests to identify the application and
 * offer a contact point. Nothing user-specific is included.
 */
export const USER_AGENT = `ExileWorth-RU/${APP_VERSION} (fork of ${PROJECT_URL})`;

/** One client per game: catalogues and caches are separate. Named limits may be shared. */
const clients = new Map<Game, TradeClient>();
/** Each game's completed-trade history is a separate GGG feed and cache. */
const historyClients = new Map<Game, CurrencyHistoryClient>();

/** A fetch that gives up after 15 seconds, so a stalled request never hangs the UI. */
const timedFetch: FetchLike = async (url, options) => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options?.signal?.aborted) abort();
  options?.signal?.addEventListener('abort', abort);
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await globalThis.fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const body = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      headers: response.headers,
      text: async () => body,
    };
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', abort);
  }
};

export function getCurrencyHistoryClient(game: Game = 'poe1'): CurrencyHistoryClient {
  let client = historyClients.get(game);
  if (client === undefined) {
    client = new CurrencyHistoryClient({
      userAgent: USER_AGENT,
      fetch: timedFetch,
      game,
    });
    historyClients.set(game, client);
  }
  return client;
}

const marketCatalogs = new Map<Game | 'rewards', Promise<MarketCatalog>>();

/**
 * The full RePoE name table and GGG catalogue load once per session for
 * each game: PoE 2 has its own ids, names and trade catalogue.
 */
export function getMarketCatalog(
  game: Game = 'poe1',
  purpose: 'currency' | 'rewards' = 'currency',
): Promise<MarketCatalog> {
  // Runeshapes only need names, so trade icon cooldowns must not block the exchange.
  const key = purpose === 'rewards' && game === 'poe2' ? 'rewards' : game;
  let catalog = marketCatalogs.get(key);
  if (catalog === undefined) {
    catalog = loadMarketCatalog(
      timedFetch,
      USER_AGENT,
      key === 'rewards' ? Promise.resolve(null) : getTradeClient(game).getStaticData(),
      game,
    ).catch((error: unknown) => {
      marketCatalogs.delete(key);
      // Keep pricing common stacks from league trades if RePoE is unavailable.
      // Leave the cache empty so the next refresh retries the full catalogue.
      if (key === 'rewards')
        return new MarketCatalog(
          Object.fromEntries(
            Object.entries(currencies).map(([id, name]) => [id, { name }]),
          ),
          null,
          marketProfile(game).categories,
        );
      throw error;
    });
    marketCatalogs.set(key, catalog);
  }
  return catalog;
}

export function getTradeClient(game: Game = 'poe1'): TradeClient {
  let client = clients.get(game);
  if (client === undefined) {
    client = new TradeClient({
      limits,
      catalogs: {
        read: (key) => NativeModules.VLSettings.readCatalog(key),
        write: (key, value) => NativeModules.VLSettings.writeCatalog(key, value),
      },
      timing: (stage, ms) => {
        if (__DEV__) console.info(game, stage, ms + 'ms');
      },
      fetch: timedFetch,
      userAgent: USER_AGENT,
      game,
    });
    clients.set(game, client);
  }
  return client;
}
