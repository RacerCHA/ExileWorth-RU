import { fetchNoCors } from '@decky/api';
import { parseItemText, russianItemName } from '@vaaluation/item-parser';
import {
  CurrencyHistoryClient,
  TradeClient,
  TradeError,
  TradeLimits,
} from '@vaaluation/trade-client';
import { PriceCheckEngine } from '../../windows/src/engine';
import { QuickPrice } from '../../windows/src/quickPrice';
import { itemIconName } from '../../windows/src/gearValue';
import {
  QuickMarket,
  startLeague,
  userAgent,
  type LocalStore,
  type QuickEstimate as Estimate,
} from '../../windows/src/quickMarket';
import { BulkBook } from '../../windows/src/bulk';
import { craftStep } from '../../windows/src/craftStep';
import { moneyInfo, localizeMoney } from '../../windows/src/currencyArt';
import { formatAmount, formatOffers, localRow, type Prices, type Result } from './panel';
import { feeds } from '../../windows/src/dailyData';

export type QuickEstimate = Estimate & { bulk?: { label: string; value: string }[] };
const storagePrefix = 'chapoe.price.v1.';
const storage: LocalStore = {
  read(key) {
    try {
      const raw = localStorage.getItem(storagePrefix + key);
      if (raw && raw.length < 4000000) return JSON.parse(raw);
    } catch {
      /* Pricing also works with persistence disabled. */
    }
  },
  write(key, data) {
    try {
      localStorage.setItem(storagePrefix + key, JSON.stringify(data));
    } catch {
      /* Optional cache. */
    }
  },
};
export const defaultLeague = startLeague;

type Options = {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  method?: string;
  body?: string;
};
type Transport = (url: string, options: Options) => Promise<Response>;
const pause = (ms: number) => new Error('Пауза GGG · ' + Math.ceil(ms / 1000) + ' с');
function validate(text: string) {
  if (!text.trim() || text.length > 65536)
    throw Error('Нужно полное описание одного предмета.');
  const result = parseItemText(text.trim());
  if (!result.ok) throw Error(result.message);
  return result.item;
}

// No Steam cookies or arbitrary proxy destination. The shared trade client
// sends only a structured query. Currency history has its own rate budget.
const transport: Transport = async (address, options) => {
  const u = new URL(address);
  if (!(
    (u.origin === 'https://www.pathofexile.com' &&
      u.pathname.startsWith('/api/trade2/')) ||
    (u.origin === 'https://web.poecdn.com' &&
      u.pathname.startsWith('/api/currency-exchange/poe2/')) ||
    u.href === feeds.builds ||
    u.href === feeds.market ||
    (u.origin === 'https://poe.ninja' && u.pathname.startsWith('/poe2/api/economy/'))
  ))
    throw Error('Недоступный источник цен');
  const excludedHeaders = [
    'cookie',
    'Cookie',
    'authorization',
    'Authorization',
    'origin',
    'Origin',
    'referer',
    'Referer',
    'X-Auth-Token',
    'x-auth-token',
  ];
  // DailyData streams these responses with per-file byte limits and a total timeout.
  if (u.href === feeds.builds || u.href === feeds.market)
    return fetchNoCors(address, { ...options, excludedHeaders });
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  const timer = setTimeout(onAbort, 15000);
  options.signal?.addEventListener('abort', onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  try {
    const response = await fetchNoCors(address, {
      ...options,
      signal: controller.signal,
      excludedHeaders,
    });
    // Keep timeout active through the entire body, not just the HTTP headers.
    const bytes = await response.arrayBuffer();
    return new Response(
      response.status === 204 || response.status === 304 ? null : bytes,
      { status: response.status, headers: response.headers },
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onAbort);
  }
};

export function createPricing(
  store: LocalStore,
  request: Transport,
  clock: () => number = Date.now,
  daily = false,
) {
  const limits = new TradeLimits(clock);
  const savedLimit = store.read('pause');
  if (typeof savedLimit === 'number' && Number.isFinite(savedLimit))
    limits.pauseUntil(savedLimit);
  const rates = new QuickMarket(store, clock, request);
  const quick = new QuickPrice(rates, store, clock);
  const bulk = new BulkBook(store, rates, clock);
  const options = {
    game: 'poe2' as const,
    userAgent,
    now: clock,
    fetch: (url: string, init?: Options) => request(url, init ?? {}),
  };
  const history = new CurrencyHistoryClient(options);
  const client = new TradeClient({ ...options, limits });
  const leagues = rates.leagues().leagues.map((l) => l.id);
  let current: AbortController | undefined;
  const refreshMarket = async () => {
    await Promise.all([
      daily ? rates.refreshDaily() : undefined,
      limits.remaining() <= 0 ? rates.refresh(history) : undefined,
    ]);
    leagues.splice(0, leagues.length, ...rates.leagues().leagues.map((l) => l.id));
  };
  return {
    leagues,
    refreshMarket,
    async estimateItem(text: string, league: string): Promise<Result> {
      const item = validate(text);
      const online = limits.remaining() <= 0;
      const estimate: QuickEstimate = quick.quote(item, league, online);
      if (estimate.basis === 'exchange')
        estimate.bulk = bulk.compare(league, item.name, estimate.quantity ?? 1);
      const info = moneyInfo(item.name);
      return {
        name: info.icon ? info.name : (item.displayName ?? russianItemName(item.name)),
        icon: moneyInfo(itemIconName(item)).icon,
        estimate,
      };
    },
    cancelTrade() {
      current?.abort();
    },
    async checkTrade(text: string, league: string): Promise<Prices> {
      validate(text);
      if (limits.remaining() > 0) throw pause(limits.remaining());
      current?.abort();
      const controller = (current = new AbortController());
      try {
        const engine = new PriceCheckEngine(
          client,
          (item, scope, rows) => quick.observe(item, scope, rows),
          (scope, quote) => bulk.observe(scope, quote),
        );
        const active = await engine.leagues(league);
        if (active.selected !== league)
          throw Error('Лига недоступна. Выберите другую лигу.');
        const result = await engine.check(
          text,
          league,
          null,
          undefined,
          undefined,
          undefined,
          { signal: controller.signal },
        );
        const quote = result.typical;
        if ((!quote && !result.listings.length) || result.selected !== league)
          throw Error('Нет подходящих предложений GGG');
        const quantity = result.exchange?.quantity ?? 1;
        return {
          ...(quote
            ? {
                price: {
                  amount: formatAmount(quote.amount * quantity),
                  currency: quote.currency,
                },
              }
            : {}),
          unitPrice: !!result.exchange,
          quantity,
          offers: formatOffers(result.listings, !!result.exchange),
          total: result.total,
        };
      } catch (error) {
        if (error instanceof TradeError && error.code === 'rate_limited') {
          const delay = Math.max(limits.remaining(), error.retryAfterMs ?? 30000);
          limits.pauseUntil(clock() + delay);
          store.write('pause', clock() + delay);
          throw pause(delay);
        }
        if (controller.signal.aborted) throw Error('Проверка отменена.');
        if (
          error instanceof Error &&
          !(error instanceof TradeError) &&
          /^(Лига|Нет подходящих)/.test(error.message)
        )
          throw error;
        throw Error('GGG недоступен. Показана локальная оценка.');
      } finally {
        if (current === controller) current = undefined;
      }
    },
    async craftItem(text: string, league: string) {
      validate(text);
      const report = await craftStep(client, text, league, undefined, {}, undefined, {
        ...quick.context(league, true),
        mode: 'quick',
      });
      const steps = report.steps ?? [];
      const step = steps[0];
      return {
        verdict: report.verdict,
        reasonCode: report.reasonCode,
        reason: report.reason.includes('По рынку')
          ? 'Выгода пока не подтверждена. Сравните цены на вкладке «Цена» или нажмите «Уточнить на GGG» в Decky.'
          : localizeMoney(report.reason.replace(' Смените цель в настройках.', '')),
        ...(report.target ? { target: report.target } : {}),
        ...(report.chance != null ? { chance: report.chance } : {}),
        // A simulation without reliable prices is a preview, not a recommendation.
        ...(step && report.verdict !== 'stop'
          ? {
              stepCount: steps.length,
              next: step.orb,
              nextId: step.id,
              firstCost: step.cost,
              firstChance: step.conditional,
            }
          : {}),
        ...(report.estimate != null ? { estimate: report.estimate } : {}),
        ...(report.expensive != null && report.threshold != null
          ? { expensive: report.expensive, threshold: report.threshold }
          : {}),
        ...(report.maximum != null ? { cost: report.maximum } : {}),
      };
    },
    importBulk(text: string, league: string, save: boolean) {
      const response = bulk.run(league, save ? 'save' : 'preview', text);
      return {
        rejected: response.rejected,
        rows: response.rows.map((r) => {
          const info = moneyInfo(r.name);
          const side =
            r.side === 'WTB' ? 'Купят' : r.side === 'WTS' ? 'Продажа' : 'Биржа';
          const prices = [
            r.side === 'FX' ? '' : r.price,
            r.exalted && !r.price.endsWith(' ex') ? formatAmount(r.exalted) + ' ex' : '',
            r.divine && !r.price.endsWith(' div') ? formatAmount(r.divine) + ' div' : '',
          ].filter(Boolean);
          return {
            label: side + ' · ' + r.lot + ' × ' + (info.icon ? info.name : r.name),
            icon: info.icon,
            prices: prices.map((value, i) =>
              localRow({ label: i === 0 ? 'Лот' : '≈', value }),
            ),
          };
        }),
      };
    },
  };
}
export const {
  leagues,
  refreshMarket,
  estimateItem,
  checkTrade,
  cancelTrade,
  craftItem,
  importBulk,
} = createPricing(storage, transport, Date.now, true);
