import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import currencies from './runeshape-currencies.json';
import sizes from './inventory-sizes.json';
import gems from './runeshape-gems.json';
import { gunzipSync } from 'node:zlib';
import { parseItemText, russianItemName } from '@vaaluation/item-parser';
import { lookupWatch, atTarget, type WatchItem } from '@vaaluation/trade-client';
import { createInterface } from 'node:readline';
import {
  tradeSearchUrl,
  russianTradeMessage,
  currencyBatches,
  TRACKED_CURRENCIES,
  TradeClient,
  TradeLimits,
  CurrencyHistoryClient,
  TradeError,
  loadItemHistory,
  loadMarket,
  loadMarketCatalog,
  marketProfile,
  MarketCatalog,
  type MarketPeriod,
  type HistoryPeriod,
  type CurrencyRate,
} from '@vaaluation/trade-client';
import {
  describeRequest,
  inviteCommand,
  kickCommand,
  parseTradeWhisper,
  sameTradeLeague,
  thanksCommand,
  tradeCommand,
  whisperCommand,
} from '@vaaluation/trade-whispers';
import { isGame, type Game } from '@vaaluation/shared-types';
import { craftReport } from './craftMarket';
import { craftStep } from './craftStep';
import { BulkBook } from './bulk';
import { QuickPrice } from './quickPrice';
import { itemSlot } from './gearDemand';
import { LocalStore } from './localStore';
import { QuickMarket, userAgent } from './quickMarket';
import type { PriceOptions } from './preferences';
import { PriceCheckEngine } from './engine';
import { checkUpdate } from './update';

// Keep requests bounded so a stalled connection does not freeze the UI.
const limits = new TradeLimits();
const cacheDir =
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Vaaluation', 'Catalogs');
function tradeClient(game: Game) {
  return new TradeClient({
    limits,
    ...(cacheDir
      ? {
          catalogs: {
            read: (key: string) => readFile(join(cacheDir, key + '.json'), 'utf8'),
            async write(key: string, data: string) {
              await mkdir(cacheDir, { recursive: true });
              const path = join(cacheDir, key + '.json');
              const temp = path + '.' + process.pid + '.tmp';
              await writeFile(temp, data);
              await rename(temp, path);
            },
          },
        }
      : {}),
    timing: (stage, ms) => {
      if (process.env.EW_PRICE_TIMINGS === '1') console.error(game, stage, ms + 'ms');
    },
    fetch: (url, options) =>
      fetch(url, {
        ...options,
        signal: options?.signal
          ? AbortSignal.any([AbortSignal.timeout(15_000), options.signal])
          : AbortSignal.timeout(15_000),
      }),
    userAgent,
    game,
  });
}
// One client, engine, market history and catalogue per game: leagues,
// catalogues, caches, completed-trade history and the copied item are all
// separate, so the two games never mix.
const clients: Record<Game, TradeClient> = {
  poe1: tradeClient('poe1'),
  poe2: tradeClient('poe2'),
};
const client = clients.poe1;
const quickStore = new LocalStore(cacheDir ? join(cacheDir, 'Quick') : undefined);
const rates = new QuickMarket(quickStore);
const quick = new QuickPrice(rates, quickStore);
const bulk = new BulkBook(quickStore, rates);
const engines: Record<Game, PriceCheckEngine> = {
  poe1: new PriceCheckEngine(clients.poe1),
  poe2: new PriceCheckEngine(
    clients.poe2,
    (item, league, rows) => quick.observe(item, league, rows),
    (league, quote) => bulk.observe(league, quote),
  ),
};
const engine = engines.poe1;
/** Requests from older app builds carry no game; they are PoE 1. */
const gameOf = (game: unknown): Game => (isGame(game) ? game : 'poe1');
const engineFor = (game: unknown) => engines[gameOf(game)];
const historyClient = (game: Game) =>
  new CurrencyHistoryClient({
    userAgent,
    fetch: (url, options) =>
      fetch(url, { ...options, signal: AbortSignal.timeout(15_000) }),
    game,
  });
const histories: Record<Game, CurrencyHistoryClient> = {
  poe1: historyClient('poe1'),
  poe2: historyClient('poe2'),
};
// Item names (RePoE, GGG-owned game data) and GGG's catalogue load once per
// worker and game, only when the Currency page asks for them.
const catalogs = new Map<Game | 'rewards', Promise<MarketCatalog>>();
function marketCatalog(game: Game, rewards = false): Promise<MarketCatalog> {
  const key = rewards ? 'rewards' : game;
  let catalog = catalogs.get(key);
  if (catalog === undefined) {
    catalog = loadMarketCatalog(
      (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(20_000) }),
      userAgent,
      rewards ? Promise.resolve(null) : clients[game].getStaticData(),
      game,
    ).catch((error: unknown) => {
      catalogs.delete(key);
      // A name-service outage need not block pricing common currency stacks.
      // Only names are bundled. Prices still require actual league trades.
      if (rewards)
        return new MarketCatalog(
          Object.fromEntries(
            Object.entries(currencies).map(([id, name]) => [id, { name }]),
          ),
          null,
          marketProfile(game).categories,
        );
      throw error;
    });
    catalogs.set(key, catalog);
  }
  return catalog;
}
const isPeriod = (value: unknown): value is MarketPeriod =>
  value === '24h' || value === '7d' || value === '30d';
/** GGG item ids look like Metadata/Items/…; nothing else is accepted. */
const isItemId = (value: unknown): value is string =>
  typeof value === 'string' && /^Metadata\/[A-Za-z0-9/_]+$/.test(value);

const historyCurrencies = [
  { id: 'chaos', label: 'Chaos Orb' },
  ...TRACKED_CURRENCIES.map(({ id, label }) => ({ id, label })),
];

// Keep structured codes, retry intervals and any server-supplied details intact.
function errorMessage(error: unknown) {
  if (!(error instanceof Error)) return 'Поиск не удался.';
  if (error.name === 'TimeoutError') return 'Время ожидания ответа истекло.';
  return russianTradeMessage(error.message);
}

async function currency(preferred: string | null) {
  const { selected } = await engine.leagues(preferred);
  if (!selected) throw new Error('Нет доступных торговых лиг для ПК.');
  const rows: { id: string; rate: CurrencyRate | null; error: string | null }[] = [];
  for (const batch of currencyBatches()) {
    try {
      // The Windows worker has a single pipe. Never sleep on it while a shortcut waits.
      const rates = await client.currencyRates(selected, batch, 'chaos');
      for (const id of batch) rows.push({ id, rate: rates.get(id) ?? null, error: null });
    } catch (error) {
      const message = errorMessage(error);
      for (const id of batch) rows.push({ id, rate: null, error: message });
    }
  }
  return {
    selected,
    rows: TRACKED_CURRENCIES.filter(({ id }) => id !== 'chaos').map(({ id, label }) => ({
      label,
      ...(rows.find((row) => row.id === id) ?? { id, rate: null, error: null }),
    })),
  };
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

// A control line can interrupt a slow request even while the iterator awaits
// its result. It produces no extra reply on the single-response pipe.
let active: AbortController | undefined;
let deferWatch = false;
lines.on('line', (line) => {
  if (line === '!cancel') active?.abort();
  if (line === '!priority') {
    deferWatch = true;
    limits.interruptBackground();
  }
});
async function run() {
  for await (const line of lines) {
    if (line === '!cancel' || line === '!priority') continue;
    let backgroundWatch = false;
    try {
      deferWatch = false;
      const request = JSON.parse(line) as {
        action: string;
        command?: string;
        progress?: boolean;
        watch?: WatchItem;
        background?: boolean;
        preferred: string | null;
        text?: string;
        enabled?: string[];
        give?: string;
        want?: string;
        period?: HistoryPeriod;
        options?: PriceOptions;
        offline?: boolean;
        mode?: 'quick' | 'trade';
        confirm?: boolean;
        previous?: unknown;
        refreshMarket?: boolean;
        minimums?: Record<string, number>;
        currency?: string;
        lines?: string[];
        thanks?: string;
        replies?: string[];
        item?: unknown;
        unit?: unknown;
        game?: unknown;
        status?: unknown;
        currentVersion?: unknown;
        manual?: unknown;
        refresh?: unknown;
        cachePath?: unknown;
      };
      if (request.action === 'runeshapeGem') {
        const league = request.preferred;
        const match =
          /^(Support|Skill \(any\)|Skill Level ([1-9]|1[0-9]|20)): (.+)$/.exec(
            request.text ?? '',
          );
        const type =
          match &&
          (match[1] === 'Support' ? gems.supports : gems.skills).find(
            (name) => name === match[3],
          );
        if (!league || request.game !== 'poe2' || !match || !type)
          throw new Error('Не удалось определить камень в награде.');
        const level = Number(match[2]);
        const result = await clients.poe2.search(league, {
          query: {
            status: { option: 'available' },
            type,
            stats: [],
            ...(level
              ? {
                  filters: {
                    misc_filters: { filters: { gem_level: { min: level, max: level } } },
                  },
                }
              : {}),
          },
          sort: { price: 'asc' },
        });
        const url = tradeSearchUrl(league, result.id, 'poe2');
        const listings = await clients.poe2.fetchListings(result.result, result.id);
        const asks = listings.flatMap(({ listing: { price } }) =>
          price && price.amount > 0
            ? [{ amount: price.amount, currency: price.currency }]
            : [],
        );
        const prices = listings
          .map((row) => row.listing.price)
          .filter((p) => p && p.amount > 0)
          .slice(0, 5)
          .map((p) => p!.amount + ' ' + p!.currency);
        const text = prices.length
          ? 'Цены продавцов · ' + prices.join('  /  ')
          : 'Нет предложений с ценой.';
        process.stdout.write(JSON.stringify({ result: { text, url, asks } }) + '\n');
        continue;
      }
      if (request.action === 'watch') {
        backgroundWatch = request.background === true;
        if (!isGame(request.game) || !request.preferred || !request.watch)
          throw new Error('Выберите игру и лигу.');
        const api = clients[request.game];
        const delay = request.background ? api.backgroundDelayMs() : 0;
        if (delay > 0) {
          process.stdout.write(JSON.stringify({ result: { delay } }) + '\n');
          continue;
        }
        const item = await lookupWatch(
          api,
          async (token) => {
            try {
              return gunzipSync(Buffer.from(token, 'base64url'), {
                maxOutputLength: 65536,
              }).toString('utf8');
            } catch {
              throw new Error('Скопируйте полную ссылку на поиск на сайте торговли.');
            }
          },
          request.game,
          request.preferred,
          request.watch,
          request.background === true,
        );
        process.stdout.write(
          JSON.stringify({ result: { item, hit: atTarget(item) } }) + '\n',
        );
        continue;
      }
      if (request.action === 'update') {
        process.stdout.write(
          JSON.stringify({
            result: await checkUpdate(
              request.currentVersion,
              request.cachePath,
              request.manual === true || request.refresh === true,
            ),
          }) + '\n',
        );
        continue;
      }
      if (request.action === 'market' || request.action === 'rewardMarket') {
        // The Currency page follows the game switch: its leagues, items,
        // completed-trade history and base unit are the chosen game's.
        const game = gameOf(request.game);
        // Scans already have a league. The exchange CDN and item names
        // work independently of trade league and icon API cooldowns.
        const rewards = request.action === 'rewardMarket';
        if (rewards && game !== 'poe2')
          throw new Error('Для этого запроса выберите PoE 2.');
        const selected = rewards
          ? request.preferred?.trim()
          : (await engines[game].leagues(request.preferred)).selected;
        if (!selected) throw new Error('Нет доступных торговых лиг для ПК.');
        const period = request.period ?? '24h';
        if (!isPeriod(period)) throw new Error('Выбран неподдерживаемый период.');
        const items = await marketCatalog(game, rewards);
        const deadline = Date.now() + 35000;
        const snapshot = await loadMarket(
          histories[game],
          items,
          selected,
          period,
          () => rewards && Date.now() >= deadline,
        );
        const profile = marketProfile(game);
        process.stdout.write(
          JSON.stringify({
            result: {
              game,
              league: snapshot.league,
              period: snapshot.period,
              latestHour: snapshot.latestHour,
              failedHours: snapshot.failedHours,
              baseId: profile.baseId,
              baseName: profile.baseName,
              baseShort: profile.baseShort,
              baseIcon: items.item(profile.baseId).icon,
              categories: profile.categories,
              rows: snapshot.rows.map((row) => ({
                id: row.item.id,
                name: row.item.name,
                ...(game === 'poe2' && !rewards
                  ? { displayName: russianItemName(row.item.name) }
                  : {}),
                category: row.item.category,
                icon: row.item.icon,
                chaos: row.chaos,
                volume: row.volume,
                series: row.series,
                change: row.change,
              })),
            },
          }) + '\n',
        );
        continue;
      }
      if (request.action === 'itemHistory') {
        const game = gameOf(request.game);
        const { selected } = await engines[game].leagues(request.preferred);
        if (!selected) throw new Error('Нет доступных торговых лиг для ПК.');
        const period = request.period ?? '7d';
        if (!isPeriod(period)) throw new Error('История за этот период недоступна.');
        if (!isItemId(request.item) || !isItemId(request.unit))
          throw new Error('Этот предмет не поддерживается.');
        process.stdout.write(
          JSON.stringify({
            result: await loadItemHistory(
              histories[game],
              selected,
              request.item,
              request.unit,
              period,
            ),
          }) + '\n',
        );
        continue;
      }
      if (request.action === 'historyCurrencies') {
        process.stdout.write(JSON.stringify({ result: historyCurrencies }) + '\n');
        continue;
      }
      if (request.action === 'history') {
        const { selected } = await engineFor(request.game).leagues(request.preferred);
        if (!selected) throw new Error('Нет доступных торговых лиг для ПК.');
        const give = request.give ?? 'divine',
          want = request.want ?? 'chaos';
        if (
          ![give, want].every((id) =>
            historyCurrencies.some((currency) => currency.id === id),
          )
        )
          throw new Error('Эта валюта не поддерживается.');
        const period = request.period ?? '7d';
        if (!['24h', '7d', '30d'].includes(period))
          throw new Error('История за этот период недоступна.');
        process.stdout.write(
          JSON.stringify({
            result: await histories[gameOf(request.game)].history(
              selected,
              give,
              want,
              period,
            ),
          }) + '\n',
        );
        continue;
      }
      if (request.action === 'icons') {
        const icons = await clients[gameOf(request.game)].getCurrencyIcons();
        process.stdout.write(
          JSON.stringify({ result: Object.fromEntries(icons) }) + '\n',
        );
        continue;
      }
      if (request.action === 'trades') {
        const league = request.preferred;
        const requestThanks = request.thanks?.trim() || null;
        const requestReplies = (request.replies ?? [])
          .map((reply) => reply.trim())
          .filter((reply) => reply.length > 0)
          .slice(0, 8);
        const result = (request.lines ?? [])
          .flatMap((line) => {
            const request = parseTradeWhisper(line);
            if (!request || (league && !sameTradeLeague(request.league, league)))
              return [];
            return [
              {
                character: request.character,
                direction: request.direction,
                summary: describeRequest(request),
                receivedAt: request.receivedAt,
                raw: request.raw,
                reply: thanksCommand(request, requestThanks ?? 'Thanks!').text,
                invite: inviteCommand(request).text,
                trade: tradeCommand(request).text,
                kick: kickCommand(request).text,
                replies: requestReplies.map(
                  (reply) => whisperCommand(request, reply).text,
                ),
              },
            ];
          })
          .slice(-30)
          .reverse();
        process.stdout.write(JSON.stringify({ result }) + '\n');
        continue;
      }
      if (request.action === 'currency') {
        process.stdout.write(
          JSON.stringify({ result: await currency(request.preferred) }) + '\n',
        );
        continue;
      }
      const target = engineFor(request.game);
      active = new AbortController();
      // Refresh on startup and timer ticks, never ahead of classifying a copy.
      if (
        request.game === 'poe2' &&
        request.refreshMarket === true &&
        request.action !== 'preview'
      ) {
        void rates.refreshDaily().catch(() => {});
        void rates.refresh(histories.poe2);
      }
      if (request.action === 'bulk') {
        if (request.game !== 'poe2') throw Error('Для опта нужна PoE 2.');
        const result = bulk.run(
          rates.leagues(request.preferred).selected,
          request.command,
          request.text,
        );
        process.stdout.write(JSON.stringify({ result }) + '\n');
        continue;
      }
      if (request.action === 'ticker' && request.game === 'poe2') {
        const { selected } = rates.leagues(request.preferred);
        process.stdout.write(
          JSON.stringify({ result: { ticker: rates.ticker(selected) } }) + '\n',
        );
        continue;
      }
      if (request.action === 'localLeagues' && request.game === 'poe2') {
        process.stdout.write(
          JSON.stringify({ result: rates.leagues(request.preferred) }) + '\n',
        );
        continue;
      }
      if (request.action === 'preview') {
        const text = request.text ?? '';
        const result = target.preview(text, request.options ?? {});
        const parsed = request.game === 'poe2' ? parseItemText(text) : null;
        if (parsed?.ok) {
          const league = rates.leagues(request.preferred).selected;
          const estimate = quick.quote(
            parsed.item,
            league,
            request.refreshMarket === true,
          );
          if (estimate.basis === 'exchange')
            Object.assign(estimate, {
              bulk: bulk.compare(league, parsed.item.name, estimate.quantity ?? 1),
            });
          const item = parsed.item;
          // Magic names include affixes. The icon lookup already resolved
          // their base. For uniques keep the base rather than the unique name.
          const base =
            item.kind === 'map' || (item.kind === 'equipment' && item.rarity !== 'magic')
              ? item.baseType
              : (result.iconName ?? item.name);
          const cells = Object.hasOwn(sizes, base)
            ? sizes[base as keyof typeof sizes]
            : estimate.exchangeOnly
              ? [1, 1]
              : undefined;
          Object.assign(result, {
            estimate,
            exchangeOnly: estimate.exchangeOnly === true,
            ...(estimate.exchangeOnly ? { equipment: false, filters: [] } : {}),
            cells,
            canSalvage:
              item.kind === 'equipment' &&
              item.identified &&
              item.rarity === 'rare' &&
              // The belt sample is still biased low in both validation rounds.
              itemSlot(item) !== 'belt' &&
              !item.veiled &&
              item.influences.length === 0 &&
              !item.modifiers.some((m) =>
                /(?:\blevel\b.*\bskills?\b|\bspirit\b|\bprojectiles?\b|уров[еня]|дух|снаряд)/i.test(
                  m.text,
                ),
              ) &&
              !item.mirrored &&
              !item.fractured &&
              !item.sanctified &&
              !item.corrupted &&
              !item.desecrated,
          });
        }
        process.stdout.write(JSON.stringify({ result }) + '\n');
        continue;
      }
      if (request.action === 'craftStep') {
        const league = rates.leagues(request.preferred).selected;
        const result = await craftStep(
          clients[gameOf(request.game)],
          request.text ?? '',
          league,
          request.status,
          request.options ?? {},
          { signal: active.signal },
          {
            ...quick.context(league, true),
            ...(request.mode === 'trade' ? {} : { preview: quick.context(league).value }),
            observe: (item, league, rows) => quick.observe(item, league, rows),
            mode: request.mode,
            previous: request.previous,
            confirm: request.confirm === true,
          },
        );
        process.stdout.write(JSON.stringify({ result }) + '\n');
        continue;
      }
      if (request.action === 'craft') {
        const report = await craftReport(
          clients[gameOf(request.game)],
          request.text ?? '',
          request.preferred ?? '',
          request.status,
          request.options ?? {},
          { signal: active.signal },
          request.offline === true,
        );
        process.stdout.write(JSON.stringify({ result: report }) + '\n');
        continue;
      }
      const result =
        request.action === 'leagues'
          ? await target.leagues(request.preferred)
          : await target.check(
              request.text ?? null,
              request.preferred,
              request.enabled ?? null,
              request.currency,
              request.minimums,
              request.status,
              {
                signal: active.signal,
                preview: (message) => {
                  if (request.progress)
                    process.stdout.write(
                      JSON.stringify({ progress: russianTradeMessage(message) }) + '\n',
                    );
                },
              },
              request.options,
            );
      process.stdout.write(JSON.stringify({ result }) + '\n');
    } catch (error) {
      if (
        deferWatch &&
        error instanceof TradeError &&
        error.code === 'network' &&
        backgroundWatch
      ) {
        process.stdout.write(JSON.stringify({ result: { delay: 30000 } }) + '\n');
        continue;
      }
      process.stdout.write(
        JSON.stringify({
          error: errorMessage(error),
          ...(error instanceof TradeError
            ? {
                code: error.code,
                retryAfterMs: error.retryAfterMs,
                rateSource: error.rateSource,
                cachedPrice: error.cachedPrice,
              }
            : {}),
        }) + '\n',
      );
    } finally {
      active = undefined;
    }
  }
}

void run();
