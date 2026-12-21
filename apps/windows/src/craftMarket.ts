import { parseItemText } from '@vaaluation/item-parser';
import { isListingStatus } from '@vaaluation/shared-types';
import {
  toPricedListings,
  TradeError,
  type TradeClient,
  type PriceRequest,
  type StatFilter,
  type CurrencyRate,
} from '@vaaluation/trade-client';
import { windowsFilters } from './filters';
import { orbs, prepareCraft, simulateCraft } from './craft';
import type { PriceOptions } from './preferences';

const median = (prices: number[]) =>
  prices.length < 3
    ? null
    : (prices[Math.floor((prices.length - 1) / 2)]! +
        prices[Math.floor(prices.length / 2)]!) /
      2;
interface CraftQuote {
  label: string;
  median: number | null;
  count: number;
  min: number | null;
  max: number | null;
}
interface CraftView {
  verdict: 'go' | 'risk' | 'stop' | 'unknown';
  reasonCode:
    | 'rate_limited'
    | 'missing_prices'
    | 'unsupported'
    | 'profitable'
    | 'over_budget'
    | 'no_chance'
    | 'min_chance'
    | 'already_valuable'
    | 'below_target'
    | 'not_profitable'
    | 'blocked'
    | 'risk';
  reason: string;
  target?: string;
  prefixes?: number;
  suffixes?: number;
  chance?: number;
  expensive?: number | null;
  expected?: number;
  maximum?: number;
  budget?: number;
  threshold?: number;
  estimate?: number | null;
  steps?: { id: string; orb: string; cost: number; chance: number }[];
  market?: CraftQuote[];
  details?: string[];
  limit?: string;
  retryAfterMs?: number;
  rateSource?: string;
}
function quoteRow(label: string, prices: number[]): CraftQuote {
  return {
    label,
    median: median(prices),
    count: prices.length,
    min: prices[0] ?? null,
    max: prices.at(-1) ?? null,
  };
}

export async function craftReport(
  client: TradeClient,
  text: string,
  league: string,
  status: unknown,
  options: PriceOptions = {},
  check?: PriceRequest,
  offline = false,
): Promise<CraftView> {
  const unknown = (
    reason: string,
    reasonCode: CraftView['reasonCode'] = 'unsupported',
  ): CraftView => ({ verdict: 'unknown', reason, reasonCode });
  if (client.game !== 'poe2' || (!league && !offline))
    return unknown('Выберите торговую лигу PoE 2.');
  const parsed = parseItemText(text);
  if (!parsed.ok) return unknown(parsed.message);
  const plan = prepareCraft(parsed.item, options);
  if (typeof plan === 'string')
    return {
      verdict: plan.startsWith('Стоп.') ? 'stop' : 'unknown',
      reasonCode: plan.startsWith('Стоп.') ? 'blocked' : 'unsupported',
      reason: plan.replace(/^Стоп\. /, ''),
    };
  const { item } = plan;
  const budget = options.budget ?? 10,
    threshold = options.threshold ?? 50;
  const simulation = simulateCraft(plan);
  const rates = new Map<string, CurrencyRate>();
  const targetInfo = {
    target: plan.label,
    prefixes: plan.prefixes,
    suffixes: plan.suffixes,
    budget,
    threshold,
  };
  const details = [
    '12 000 симуляций по RePoE. У доступных записей одинаковый вес. Шансы в игре могут отличаться.',
    'Шанс дорогой вещи учитывает только достижение цели с медианой аналогов выше или на уровне порога. Это не вероятность продажи.',
    'После каждого шага оцените вещь заново. Остановитесь при успехе, слабом тире этой группы или заполнении нужной стороны.',
  ];
  let limited: TradeError | undefined;
  function failed(error: unknown) {
    if (error instanceof TradeError && error.code === 'rate_limited') limited = error;
  }
  function waitInfo() {
    return limited?.retryAfterMs
      ? { retryAfterMs: limited.retryAfterMs, rateSource: limited.rateSource ?? 'local' }
      : {};
  }
  const rate = (c: string) => (c === 'exalted' ? 1 : rates.get(c)?.median);
  // Never send follow-up probes to recover a missing rate. Do not query
  // exchange at all when every price is already denominated in ex.
  const tried = new Set<string>();
  async function loadRates(ids: string[]) {
    const batch = [...new Set(ids)].filter((id) => id !== 'exalted' && !tried.has(id));
    if (!batch.length || offline || limited || check?.signal.aborted) return;
    batch.forEach((id) => tried.add(id));
    try {
      for (const [id, value] of await client.currencyRates(league, batch, 'exalted'))
        rates.set(id, value);
    } catch (error) {
      failed(error);
    }
  }
  await loadRates(plan.steps);
  const steps: NonNullable<CraftView['steps']> = [];
  let expected = 0,
    maximum = 0,
    chance = 0,
    magicChance = 0;
  let limit = '';
  for (const step of simulation) {
    if (!step.attempts) break;
    const cost = rate(step.orb);
    if (!cost) {
      limit = 'Нет курса «' + orbs[step.orb] + '».';
      break;
    }
    if (maximum + cost > budget) {
      limit = 'Следующий шаг превысит бюджет.';
      break;
    }
    maximum += cost;
    expected += step.attempts * cost;
    chance = step.chance;
    if (step.orb === 'transmute' || step.orb === 'aug') magicChance = chance;
    steps.push({ id: step.orb, orb: orbs[step.orb], cost, chance });
  }
  const summary = { ...targetInfo, steps, details, limit };
  if (!steps.length || chance === 0) {
    const missingRate = limit.startsWith('Нет курса');
    return {
      ...summary,
      ...waitInfo(),
      limit: '',
      verdict: missingRate ? 'unknown' : 'stop',
      reasonCode: missingRate
        ? offline || limited
          ? 'rate_limited'
          : 'missing_prices'
        : limit
          ? 'over_budget'
          : 'no_chance',
      reason: limit || 'В пределах выбранных шагов модель не достигла цели.',
    };
  }
  const rareChance = chance - magicChance;
  const market: CraftQuote[] = [];
  let current: number | null = null,
    upside = 0,
    expensive = 0;
  let complete = true;
  const summaryWithCosts = { ...summary, expected, maximum, chance, market };
  // An explicit player constraint can rule the route out locally. In that case
  // there is no reason to spend up to three search + fetch pairs on prices.
  if (chance * 100 < (options.minChance ?? 0))
    return {
      ...summaryWithCosts,
      ...waitInfo(),
      verdict: 'stop',
      reasonCode: 'min_chance',
      reason: 'Шанс ниже вашего минимума ' + options.minChance + '%.',
    };
  if (offline || limited)
    return {
      ...summaryWithCosts,
      ...waitInfo(),
      ...unknown('Лимит торговли. Доступен расчёт без цен.', 'rate_limited'),
    };
  try {
    const stats = await client.getStatIndex();
    // Use the ordinary price checker's local/global and staff disambiguation.
    const target = windowsFilters(
      { ...item, modifiers: [{ type: 'explicit', text: plan.text }] },
      stats,
    ).find((row) => row.key.startsWith('0:explicit.'));
    if (!target || target.value === null || target.inverted) throw new Error('target');
    const anchors = windowsFilters(item, stats)
      .filter(
        (row) =>
          /^\d+:explicit\./.test(row.key) &&
          row.statId !== target.statId &&
          row.value !== null &&
          row.value > 0 &&
          !row.inverted &&
          row.option === undefined,
      )
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 2);
    const filters: StatFilter[] = anchors.map((row) => ({
      id: row.statId,
      value: { min: Math.floor(row.value! * 0.8) },
    }));
    const after = [...filters, { id: target.statId, value: { min: target.value } }];
    async function quote(rarity: string, modifiers: StatFilter[]) {
      const search = await client.search(
        league,
        {
          query: {
            status: { option: isListingStatus(status) ? status : 'securable' },
            type: item.baseType,
            stats: [{ type: 'and', filters: modifiers }],
            filters: {
              type_filters: { filters: { rarity: { option: rarity } } },
              misc_filters: {
                filters: {
                  corrupted: { option: 'false' },
                  mirrored: { option: 'false' },
                },
              },
            },
          },
          sort: { price: 'asc' },
        },
        false,
        check,
      );
      const offers = toPricedListings(
        await client.fetchListings(search.result, search.id, false, check),
      );
      await loadRates(
        offers.map((o) => o.currency).filter((c) => c === 'chaos' || c === 'divine'),
      );
      if (limited) throw limited;
      const unpriced = offers.filter((offer) => !rate(offer.currency));
      if (unpriced.length) {
        complete = false;
        details.push('Без курса обмена · объявлений ' + unpriced.length + '.');
      }
      const sellers = new Set<string>();
      return offers
        .flatMap((offer) => {
          const conversion = rate(offer.currency);
          if (!conversion || offer.amount <= 0 || sellers.has(offer.accountName))
            return [];
          sellers.add(offer.accountName);
          return [offer.amount * conversion];
        })
        .sort((a, b) => a - b);
    }
    const before = await quote(item.rarity, filters);
    current = median(before);
    market.push(quoteRow('Сейчас', before));
    if (complete && current !== null && current >= threshold)
      return {
        ...summaryWithCosts,
        verdict: 'stop',
        reasonCode: 'already_valuable',
        reason: 'Цена похожих вещей уже достигла вашего порога.',
        details: [
          ...details,
          'Порог достигнут до крафта. Цены после улучшения не запрашивались.',
        ],
      };
    for (const [rarity, probability, name] of [
      ['rare', rareChance, 'Редкий'],
      ['magic', magicChance, 'Волшебный'],
    ] as const) {
      if (probability <= 0) continue;
      const matches = await quote(rarity, after);
      const mid = median(matches);
      market.push(quoteRow(name + ' с целью', matches));
      if (mid === null) {
        complete = false;
        continue;
      }
      // Probability of reaching a target whose comparable asking median
      // clears the threshold. Neither a sale probability nor a guaranteed price.
      if (mid >= threshold) expensive += probability;
      if (current !== null) upside += (mid - current) * probability;
    }
    details.push(
      'Лига · ' + league,
      'Та же база, ' +
        (anchors.length
          ? 'от 80% значений · ' + anchors.map((a) => a.label).join(', ')
          : 'без дополнительных свойств') +
        '.',
    );
  } catch (error) {
    failed(error);
    complete = false;
  }
  details.push(
    'До 10 дешёвых объявлений, минимум 3 разных продавца. При промахе цена считается неизменной.',
  );
  const estimate = complete && current !== null ? upside - expected : null;
  const result = {
    ...summaryWithCosts,
    ...waitInfo(),
    estimate,
    expensive: complete ? expensive : null,
  };
  if (!complete || estimate === null)
    return {
      ...result,
      ...unknown(
        limited
          ? 'Торговля временно ограничена.'
          : 'Мало сопоставимых цен для оценки выгоды.',
        limited ? 'rate_limited' : 'missing_prices',
      ),
    };
  if (!expensive)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'below_target',
      reason: 'Медиана аналогов с целью ниже порога.',
    };
  if (estimate <= 0)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'not_profitable',
      reason: 'Средняя прибавка не покрывает затраты.',
    };
  // A positive expectation is not a typical outcome for a single item.
  if (expensive < 0.5)
    return {
      ...result,
      verdict: 'risk',
      reasonCode: 'risk',
      reason: 'Средняя выгода положительна, но чаще цель не достигается.',
    };
  return {
    ...result,
    verdict: 'go',
    reasonCode: 'profitable',
    reason: 'После первого шага оцените вещь заново.',
  };
}
