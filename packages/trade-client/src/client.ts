import type { League } from '@vaaluation/shared-types';
import { permanentLeagues } from '@vaaluation/shared-types';
import type { ParsedItem } from '@vaaluation/shared-types';
import type { FetchResult, SearchResponse, TradeQuery } from './types';
import { TradeError } from './types';
import {
  parseFetchResponse,
  parseLeagues,
  parseSearchResponse,
  parseStatGroups,
} from './validate';
import { firstAsk } from './watch';
import { TradeLimits, RateLimitPolicy } from './rateLimit';
import { StatIndex } from './stats';
import { BaseTypeIndex, parseItemCatalog } from './baseTypes';
import type { CurrencyRate, ExchangeOffer } from './exchange';
import { parseExchangeResponse, summarizeBatch, summarizeRates } from './exchange';
import { parseStaticIcons } from './icons';
import {
  canUseExchange,
  ExchangeItemIndex,
  exchangeQuantity,
  type ExchangeQuote,
} from './exchangeItems';
import type { Game } from '@vaaluation/shared-types';
import { gameProfile, tradeApiUrls, tradeExchangeUrl, type GameProfile } from './game';

/** Longest a batch caller will block waiting for rate-limit capacity. */
const MAX_WAIT_MS = 5_000;
const GLOBAL_PAUSE = 'v1-trade-pause';
const LEAGUE_TTL_MS = 15 * 60_000;
const CATALOG_TTL_MS = 6 * 3_600_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exchange rates are cached longer than searches; they move slowly. */
const EXCHANGE_CACHE_MS = 5 * 60_000;

/** Cache key and lifetime for the built-in permanent leagues. */
const FALLBACK_KEY = 'leagues-fallback';
const FALLBACK_TTL_MS = 60_000;

/** Injected so tests and the mock development mode use the same seam. */
export type FetchLike = (
  url: string,
  init?: {
    signal?: AbortSignal;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface CatalogStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export interface PriceRequest {
  signal: AbortSignal;
  preview?: (message: string) => void;
}

export interface TradeClientOptions {
  readonly catalogs?: CatalogStore;
  readonly timing?: (stage: string, ms: number) => void;
  readonly fetch: FetchLike;
  /**
   * Identifies the app to GGG, as their developer policy requires.
   * Include a contact so they can reach the project if it misbehaves.
   */
  readonly userAgent: string;
  readonly now?: () => number;
  readonly limits?: TradeLimits;
  /** How long identical searches are reused. Defaults to 60s. */
  readonly cacheTtlMs?: number;
  /**
   * Which game's trade site to use. Defaults to Path of Exile 1. A client is
   * bound to one game for its lifetime: catalogues and caches differ.
   */
  readonly game?: Game;
}

interface CacheEntry {
  readonly at: number;
  readonly value: unknown;
}

export class TradeClient {
  private readonly searchPolicy: RateLimitPolicy;
  private readonly fetchPolicy: RateLimitPolicy;
  private readonly exchangePolicy: RateLimitPolicy;
  private readonly dataPolicy: RateLimitPolicy;
  private readonly cataloguePolicies = new Map<string, RateLimitPolicy>();
  private readonly limits: TradeLimits;
  private readonly bindings = new Map<RateLimitPolicy, RateLimitPolicy>();
  private readonly pending = new Map<
    string,
    { task: Promise<unknown>; signal?: AbortSignal }
  >();
  private readonly loading = new Map<string, Promise<unknown>>();
  private async timed<T>(stage: string, task: Promise<T>): Promise<T> {
    const start = this.now();
    try {
      return await task;
    } finally {
      this.options.timing?.(stage, this.now() - start);
    }
  }
  private readonly recent = new Map<string, NonNullable<TradeError['cachedPrice']>>();
  private readonly queries = new Map<string, string>();
  private policyFor(route: RateLimitPolicy) {
    return this.bindings.get(route) ?? route;
  }
  private delay(route: RateLimitPolicy, reserve = 0) {
    return Math.max(
      this.limits.remaining(),
      route.retryAfterMs(reserve),
      this.policyFor(route).retryAfterMs(reserve),
    );
  }
  private limited(route: RateLimitPolicy, waitMs: number) {
    const server = Math.max(
      this.limits.remaining(),
      route.serverRetryAfterMs(),
      this.policyFor(route).serverRetryAfterMs(),
    );
    return new TradeError(
      'rate_limited',
      `Rate limited by the trade API. Try again in ${Math.ceil(waitMs / 1000)}s.`,
      waitMs,
      undefined,
      server > 0 ? 'server' : 'local',
    );
  }

  // The Windows price checker, market and icon loader have separate workers.
  // Share an unscoped HTTP 429 across them and across restarts. Store only
  // the absolute deadline, never the request, item, account or response.
  private async restorePause() {
    if (!this.options.catalogs || this.limits.remaining() > 0) return;
    try {
      const saved = await this.options.catalogs.read(GLOBAL_PAUSE);
      if (saved) {
        const until: unknown = JSON.parse(saved)?.until;
        if (typeof until === 'number' && Number.isSafeInteger(until))
          this.limits.pauseUntil(until);
      }
    } catch {
      // The in-memory limit still applies without a readable cache.
    }
  }
  private reserveUntil = 0;
  private lastRequest = -Infinity;

  canFetchExtraPage(): boolean {
    return this.delay(this.fetchPolicy, 1) === 0;
  }

  // Slow background work leaves spare search and fetch capacity for shortcuts.
  backgroundDelayMs(): number {
    return Math.max(
      0,
      this.reserveUntil - this.now(),
      this.pending.size ? 1000 : 0,
      this.lastRequest + 15000 - this.now(),
      this.delay(this.searchPolicy, 2),
      this.delay(this.fetchPolicy, 2),
    );
  }
  private readonly cache = new Map<string, CacheEntry>();
  private statIndex: StatIndex | null = null;
  private baseTypeIndex: BaseTypeIndex | null = null;
  /** Search id → exact lowercased name, for free-text term searches. */
  private readonly termSearches = new Map<string, string>();
  private currencyIcons: Map<string, string> | null = null;
  private staticData: Promise<unknown> | null = null;
  private exchangeItems: ExchangeItemIndex | null = null;
  private readonly exchangeUrls = new Map<string, string>();
  private readonly now: () => number;
  private readonly cacheTtlMs: number;
  readonly profile: GameProfile;
  private readonly urls: ReturnType<typeof tradeApiUrls>;

  constructor(private readonly options: TradeClientOptions) {
    this.profile = gameProfile(options.game);
    this.urls = tradeApiUrls(this.profile.game);
    this.now = options.now ?? Date.now;
    this.limits = options.limits ?? new TradeLimits(this.now);
    this.cacheTtlMs = options.cacheTtlMs ?? 60_000;
    this.searchPolicy = new RateLimitPolicy(this.now);
    this.fetchPolicy = new RateLimitPolicy(this.now);
    this.exchangePolicy = new RateLimitPolicy(this.now);
    this.dataPolicy = new RateLimitPolicy(this.now);
  }

  private cached<T>(key: string, ttlMs = this.cacheTtlMs): T | null {
    const entry = this.cache.get(key);
    if (entry === undefined) return null;
    if (this.now() - entry.at > ttlMs) {
      this.cache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  private store(key: string, value: unknown, at = this.now()): void {
    this.cache.delete(key);
    this.cache.set(key, { at, value });
    if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
  }

  private async request(
    url: string,
    init: { method?: string; body?: string } | undefined,
    policy: RateLimitPolicy,
    options: {
      waitForCapacity?: boolean;
      background?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<unknown> {
    if (policy === this.dataPolicy) {
      // A catalogue and the league list need not share their server policy.
      const endpoint = url.split('?')[0]!;
      policy = this.cataloguePolicies.get(endpoint) ?? new RateLimitPolicy(this.now);
      this.cataloguePolicies.set(endpoint, policy);
    }
    const key = JSON.stringify([url, init?.method, init?.body]);
    const send = async () => {
      const existing = this.pending.get(key);
      if (
        existing &&
        !existing.signal?.aborted &&
        (!existing.signal || !options.signal || existing.signal === options.signal)
      )
        return existing.task;
      const background = options.background || options.waitForCapacity;
      const controller =
        background && !options.signal ? new AbortController() : undefined;
      const signal = options.signal ?? controller?.signal;
      const task = this.limits.schedule(
        async () => {
          if (this.options.catalogs) await this.restorePause();
          if (signal?.aborted) throw new Error('Price check superseded.');
          const timeout = controller
            ? setTimeout(() => controller.abort(), MAX_WAIT_MS)
            : undefined;
          try {
            return await this.send(url, init, policy, background, signal);
          } finally {
            if (timeout !== undefined) clearTimeout(timeout);
          }
        },
        background,
        controller,
      );
      this.pending.set(key, { task, ...(signal ? { signal } : {}) });
      try {
        return await task;
      } finally {
        if (this.pending.get(key)?.task === task) this.pending.delete(key);
      }
    };
    // Sleeping currency batches must not hold up an interactive request.
    const delay = this.delay(policy);
    if (options.waitForCapacity && delay > 0 && delay <= MAX_WAIT_MS)
      await sleep(delay + 100);
    return send();
  }

  private async send(
    url: string,
    init: { method?: string; body?: string } | undefined,
    route: RateLimitPolicy,
    background = false,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const waitMs = this.delay(route, background ? 2 : 0);
    if (waitMs > 0) throw this.limited(route, waitMs);
    this.lastRequest = this.now();
    let response;
    try {
      response = await this.options.fetch(url, {
        ...(signal ? { signal } : {}),
        ...(init?.method !== undefined ? { method: init.method } : {}),
        ...(init?.body !== undefined ? { body: init.body } : {}),
        headers: {
          'User-Agent': this.options.userAgent,
          Accept: 'application/json',
          ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch (error) {
      throw new TradeError(
        'network',
        `Could not reach the trade API: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }

    const policy = this.limits.observe(
      response.headers,
      this.policyFor(route),
      response.status === 429,
    );
    this.bindings.set(route, policy);
    if (response.status === 429) {
      const pause = this.limits.remaining();
      if (pause > 0 && this.options.catalogs) {
        try {
          await this.options.catalogs.write(
            GLOBAL_PAUSE,
            JSON.stringify({ until: Math.ceil(this.now() + pause) }),
          );
        } catch {
          // A disk error must not obscure the rate-limit response.
        }
      }
      throw this.limited(route, this.delay(route));
    }

    if (!response.ok) {
      // GGG returns a descriptive body; surfacing it beats a bare status code.
      let detail = '';
      try {
        const parsed: unknown = JSON.parse(await response.text());
        const message = (parsed as { error?: { message?: unknown } } | null)?.error
          ?.message;
        if (typeof message === 'string') detail = ` ${message}.`;
      } catch {
        // Body was not JSON; the status alone will have to do.
      }
      throw new TradeError(
        'http_error',
        `The trade API rejected the search (HTTP ${response.status}).${detail}`,
      );
    }

    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new TradeError('unexpected_response', 'The trade API returned invalid JSON.');
    }
  }

  get game(): Game {
    return this.profile.game;
  }

  /** The unit prices are compared in for this game: chaos or exalted. */
  get baseCurrency(): string {
    return this.profile.baseCurrency;
  }

  async getLeagues(): Promise<League[]> {
    const key = 'leagues';
    const hit =
      this.cached<League[]>(key, LEAGUE_TTL_MS) ??
      this.cached<League[]>(FALLBACK_KEY, FALLBACK_TTL_MS);
    if (hit !== null) return hit;

    const diskKey = 'v1-' + this.game + '-leagues';
    const saved = await this.readCatalog(diskKey, LEAGUE_TTL_MS, (result) =>
      parseLeagues({ result }, this.profile.realm),
    );
    if (saved) {
      this.store(key, saved.value, saved.at);
      return saved.value;
    }

    const leagues = await this.timed('leagues', this.loadLeagues());
    if (leagues !== null) {
      this.cache.delete(FALLBACK_KEY);
      this.store(key, leagues);
      await this.writeCatalog(diskKey, leagues);
      return leagues;
    }
    // The list is empty or unreadable, but the permanent leagues always
    // exist. Kept only briefly, so a league GGG starts appears within a
    // minute of the list naming it.
    const fallback = permanentLeagues(this.profile.realm);
    this.store(FALLBACK_KEY, fallback);
    return fallback;
  }

  /**
   * The trade site's league list, or null when it is empty or unreadable.
   * The CDN has served a stale empty PoE 2 list for hours while the same
   * request with `?realm=` was current, so that variant is asked next.
   * Network and rate-limit failures are still thrown.
   */
  private async loadLeagues(): Promise<League[] | null> {
    const realm = this.profile.realm;
    try {
      const body = await this.request(this.urls.leagues, undefined, this.dataPolicy);
      return parseLeagues(body, realm);
    } catch (cause) {
      if (!(cause instanceof TradeError) || cause.code !== 'unexpected_response')
        throw cause;
    }
    try {
      const body = await this.request(
        `${this.urls.leagues}?realm=${realm}`,
        undefined,
        this.dataPolicy,
      );
      return parseLeagues(body, realm);
    } catch (error) {
      if (error instanceof TradeError && error.code === 'rate_limited') throw error;
      return null;
    }
  }

  /** Prepare the selected game's catalogues while the player chooses an item.
   * A failed warm-up leaves the usual interactive lookup available. */
  async preparePriceCheck(): Promise<void> {
    await Promise.allSettled([this.getStatIndex(true), this.getBaseTypeIndex(true)]);
  }

  // Only validated public reference data goes to disk. Do not persist searches,
  // player information, listings or rates. A bad cache never blocks a live load.
  private async readCatalog<T>(
    key: string,
    ttl: number,
    parse: (data: unknown) => T,
  ): Promise<{ value: T; at: number } | null> {
    try {
      const raw = await this.options.catalogs?.read(key);
      if (raw) {
        const { key: storedKey, at, data } = JSON.parse(raw);
        const age = this.now() - at;
        if (storedKey === key && Number.isFinite(at) && age >= 0 && age < ttl)
          return { value: parse(data), at };
      }
    } catch {
      // Missing or incompatible cache.
    }
    return null;
  }

  private async writeCatalog(key: string, data: unknown) {
    try {
      await this.options.catalogs?.write(
        key,
        JSON.stringify({ key, at: this.now(), data }),
      );
    } catch {
      // The live response is still usable.
    }
  }

  private async catalog<T>(
    name: 'stats' | 'items' | 'static',
    background: boolean,
    parse: (data: unknown) => T,
  ): Promise<T> {
    const key = 'v1-' + this.game + '-' + name;
    const existing = this.loading.get(key);
    if (existing) return existing as Promise<T>;
    const load = async () => {
      const saved = await this.readCatalog(key, CATALOG_TTL_MS, parse);
      if (saved) return saved.value;
      const data = await this.request(this.urls[name], undefined, this.dataPolicy, {
        background,
      });
      const result = parse(data);
      await this.writeCatalog(key, data);
      return result;
    };
    const task = this.timed(name, load());
    this.loading.set(key, task);
    try {
      return await task;
    } finally {
      this.loading.delete(key);
    }
  }

  async getStatIndex(background = false): Promise<StatIndex> {
    return (this.statIndex ??= await this.catalog(
      'stats',
      background,
      (body) => new StatIndex(parseStatGroups(body), { game: this.profile.game }),
    ));
  }

  async getBaseTypeIndex(background = false): Promise<BaseTypeIndex> {
    return (this.baseTypeIndex ??= await this.catalog(
      'items',
      background,
      (body) => new BaseTypeIndex(parseItemCatalog(body)),
    ));
  }

  /**
   * Currency icon URLs, keyed by the same ids used for exchange queries.
   * Cached for the process: the catalog only changes between game patches.
   */
  async getCurrencyIcons(): Promise<Map<string, string>> {
    if (this.currencyIcons !== null) return this.currencyIcons;
    const body = await this.getStaticData(true);
    this.currencyIcons = parseStaticIcons(body);
    return this.currencyIcons;
  }

  /** GGG's static exchange catalogue: categories, names and icon URLs. */
  getStaticData(background = false): Promise<unknown> {
    this.staticData ??= this.catalog('static', background, (body) => {
      if (!Array.isArray((body as { result?: unknown } | null)?.result))
        throw new TradeError(
          'unexpected_response',
          'The exchange catalogue could not be read. Try again later.',
        );
      return body;
    }).catch((error) => {
      this.staticData = null;
      throw error;
    });
    return this.staticData;
  }

  /** Returns null only when this item is not an exact exchange-catalogue match. */
  async quoteExchangeItem(
    item: ParsedItem,
    league: string,
    check?: PriceRequest,
  ): Promise<ExchangeQuote | null> {
    if (item.language === 'ru' && this.game !== 'poe2')
      throw new TradeError(
        'not_searchable',
        'Для предметов из русского клиента выберите PoE 2.',
      );
    if (!canUseExchange(item)) return null;
    this.exchangeItems ??= new ExchangeItemIndex(await this.getStaticData());
    const entry = this.exchangeItems.resolve(item);
    if (!entry) return null;
    const quantity = exchangeQuantity(item);
    const unit = this.profile.baseCurrency;
    const key = `exchange:${league}:${entry.id}:${unit}`;
    const offers =
      entry.id === unit
        ? []
        : (
            await this.exchange(
              league,
              entry.id,
              unit,
              check ? { signal: check.signal } : {},
            )
          )
            .filter(
              (offer) =>
                offer.giveCurrency === entry.id &&
                offer.wantCurrency === unit &&
                offer.online &&
                Number.isFinite(offer.giveAmount) &&
                offer.giveAmount > 0 &&
                Number.isFinite(offer.wantAmount) &&
                offer.wantAmount > 0 &&
                Number.isFinite(offer.stock) &&
                offer.stock >= offer.giveAmount,
            )
            .sort((a, b) => a.wantAmount / a.giveAmount - b.wantAmount / b.giveAmount)
            // Compare the best normalized offers, not a tail of overpriced
            // listings or nominal lot prices sorted without unit conversion.
            .slice(0, 10);
    const rate = summarizeRates(offers, entry.id, unit);
    const perItemChaos = entry.id === unit ? 1 : (rate?.median ?? null);
    return {
      item: entry,
      source: 'bulk-exchange',
      unit,
      quantity,
      perItemChaos,
      stackChaos:
        perItemChaos === null || !Number.isFinite(perItemChaos * quantity)
          ? null
          : perItemChaos * quantity,
      offers,
      rate,
      updatedAt: this.cache.get(key)?.at ?? this.now(),
      url: this.exchangeUrls.get(key) ?? tradeExchangeUrl(league, undefined, this.game),
    };
  }

  // Keep a small, display-only snapshot, never feed stale listings to watch alerts.
  private async withRecent(key: string | undefined, task: Promise<unknown>) {
    try {
      return await task;
    } catch (error) {
      if (error instanceof TradeError && error.code === 'rate_limited') {
        this.reserveUntil = Math.max(
          this.reserveUntil,
          this.now() + (error.retryAfterMs ?? 0) + 2000,
        );
        const price = key ? this.recent.get(key) : undefined;
        if (price && this.now() - price.at < 5 * 60000)
          throw new TradeError(
            error.code,
            error.message,
            error.retryAfterMs,
            price,
            error.rateSource,
          );
      }
      throw error;
    }
  }

  async search(
    league: string,
    query: TradeQuery,
    background = false,
    check?: PriceRequest,
  ): Promise<SearchResponse> {
    const body = JSON.stringify(query);
    const key = `search:${league}:${body}`;
    if (check?.signal.aborted) throw new Error('Price check superseded.');
    const last = this.recent.get(key);
    if (last && check?.preview && this.now() - last.at < 300000) {
      const age = Math.max(0, Math.floor((this.now() - last.at) / 1000));
      check.preview(`Cached first ask · ${last.amount} ${last.currency} · ${age}s ago`);
    }
    const hit = this.cached<SearchResponse>(key);
    if (hit !== null) {
      this.rememberTerm(hit.id, query);
      return hit;
    }

    const response = await this.timed(
      'search',
      this.withRecent(
        key,
        this.request(
          this.urls.search(league),
          { method: 'POST', body },
          this.searchPolicy,
          { background, ...(check ? { signal: check.signal } : {}) },
        ),
      ),
    );
    const parsed = parseSearchResponse(response);
    this.store(key, parsed);
    if (!parsed.result.length) {
      this.recent.delete(key);
      if (last) check?.preview?.('');
    }
    this.queries.set(parsed.id, key);
    if (this.queries.size > 100) this.queries.delete(this.queries.keys().next().value!);
    this.rememberTerm(parsed.id, query);
    return parsed;
  }

  /** Term searches are free text; their listings must match the name exactly. */
  private rememberTerm(queryId: string, query: TradeQuery): void {
    const term = query.query.term;
    if (term === undefined) return;
    this.termSearches.set(queryId, term.toLowerCase());
    if (this.termSearches.size > 50) {
      const oldest = this.termSearches.keys().next().value;
      if (oldest !== undefined) this.termSearches.delete(oldest);
    }
  }

  /**
   * Bulk-exchange offers for one currency pair. Uses its own rate-limit
   * policy: the endpoint is metered separately from item search.
   */
  async exchange(
    league: string,
    give: string,
    want: string,
    options: { waitForCapacity?: boolean; signal?: AbortSignal } = {},
  ): Promise<ExchangeOffer[]> {
    const key = `exchange:${league}:${give}:${want}`;
    // Rates move slowly, so exchange results are held far longer than a
    // search: re-opening the page should not re-spend the request budget.
    const hit = this.cached<ExchangeOffer[]>(key, EXCHANGE_CACHE_MS);
    if (hit !== null) return hit;

    const body = JSON.stringify({
      query: { status: { option: 'online' }, have: [want], want: [give] },
      sort: { have: 'asc' },
      engine: 'new',
    });
    const response = await this.timed(
      'exchange',
      this.request(
        this.urls.exchange(league),
        { method: 'POST', body },
        this.exchangePolicy,
        options,
      ),
    );
    const offers = parseExchangeResponse(response);
    const id = (response as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && id)
      this.exchangeUrls.set(key, tradeExchangeUrl(league, id, this.game));
    this.store(key, offers);
    return offers;
  }

  /**
   * Rates for several currencies in one request.
   *
   * Batching is what makes a table of eighteen currencies practical against an
   * endpoint capped at five requests per fifteen seconds: eighteen separate
   * calls would take roughly a minute, six batched ones take a few seconds.
   * Callers should pass currencies of comparable value — see `TrackedCurrency`
   * on why mixing tiers loses the expensive ones.
   */
  cachedRates(league: string, gives: readonly string[], want: string) {
    const key = `exchange-batch:${league}:${want}:${[...gives].sort().join(',')}`;
    const hit = this.cached<ExchangeOffer[]>(key, EXCHANGE_CACHE_MS);
    return hit ? summarizeBatch(hit, want) : null;
  }

  async currencyRates(
    league: string,
    gives: readonly string[],
    want = 'chaos',
    options: { waitForCapacity?: boolean; background?: boolean } = {},
  ): Promise<Map<string, CurrencyRate>> {
    if (gives.length === 0) return new Map();

    const key = `exchange-batch:${league}:${want}:${[...gives].sort().join(',')}`;
    const hit = this.cachedRates(league, gives, want);
    if (hit !== null) return hit;

    const body = JSON.stringify({
      query: { status: { option: 'online' }, have: [want], want: [...gives] },
      sort: { have: 'asc' },
      engine: 'new',
    });
    const response = await this.timed(
      'exchange',
      this.request(
        this.urls.exchange(league),
        { method: 'POST', body },
        this.exchangePolicy,
        options,
      ),
    );
    const offers = parseExchangeResponse(response);
    this.store(key, offers);
    return summarizeBatch(offers, want);
  }

  /** Median asking rate for one unit of `give`, priced in `want`. */
  async currencyRate(
    league: string,
    give: string,
    want = 'chaos',
    options: { waitForCapacity?: boolean } = {},
  ): Promise<CurrencyRate | null> {
    const offers = await this.exchange(league, give, want, options);
    return summarizeRates(offers, give, want);
  }

  /**
   * Fetches listing details. The endpoint accepts at most 10 hashes per
   * request, so callers should pass a single page.
   */
  async fetchListings(
    hashes: readonly string[],
    queryId: string,
    background = false,
    check?: PriceRequest,
  ): Promise<FetchResult[]> {
    if (hashes.length === 0) return [];
    const page = hashes.slice(0, 10);
    const key = `fetch:${queryId}:${page.join(',')}`;
    const hit = this.cached<FetchResult[]>(key);
    if (hit !== null) return hit;

    const queryKey = this.queries.get(queryId);
    const body = await this.timed(
      background ? 'extra-listings' : 'listings',
      this.withRecent(
        queryKey,
        this.request(this.urls.fetch(page, queryId), undefined, this.fetchPolicy, {
          background,
          ...(check ? { signal: check.signal } : {}),
        }),
      ),
    );
    const term = this.termSearches.get(queryId);
    const results = parseFetchResponse(body).result.filter(
      (entry): entry is FetchResult =>
        entry !== null &&
        (term === undefined ||
          (entry.item.baseType ?? entry.item.typeLine ?? '').toLowerCase() === term),
    );
    if (
      queryKey &&
      (this.cache.get(queryKey)?.value as SearchResponse | undefined)?.result[0] ===
        page[0]
    ) {
      const price = firstAsk(page, results)?.listing.price;
      this.recent.delete(queryKey);
      if (price)
        this.recent.set(queryKey, {
          amount: price.amount,
          currency: price.currency,
          at: this.now(),
        });
      if (this.recent.size > 50) this.recent.delete(this.recent.keys().next().value!);
    }
    this.store(key, results);
    return results;
  }
}
