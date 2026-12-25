import { parseItemText } from '@vaaluation/item-parser';
import { isListingStatus, type EquipmentItem } from '@vaaluation/shared-types';
import {
  toPricedListings,
  TradeError,
  type TradeClient,
  type FetchResult,
  type PriceRequest,
  type StatFilter,
} from '@vaaluation/trade-client';
import { windowsFilters } from './filters';
import {
  orbs,
  prepareCraft,
  projectedItem,
  simulateCraft,
  type CraftPlan,
} from './craft';
import type { PriceOptions } from './preferences';

export type ObserveOffers = (
  item: EquipmentItem,
  league: string,
  rows: readonly FetchResult[],
) => void;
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
export interface CraftEvaluation {
  suggested?: number;
  low?: number;
  high?: number;
  score?: number;
  confidence?: string;
  build?: string;
  source?: string;
  reason?: string;
  basis?: string;
  sample?: number;
}

export interface CraftPricing {
  rate: (orb: string) => number | undefined;
  value: (item: EquipmentItem) => CraftEvaluation | null;
}

export interface CraftView {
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
    | 'goal_hit'
    | 'goal_lost'
    | 'step_limit'
    | 'confirm_step'
    | 'uncertain'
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
  steps?: {
    id: string;
    orb: string;
    cost: number | null;
    chance: number;
    conditional: number;
  }[];
  market?: CraftQuote[];
  details?: string[];
  limit?: string;
  retryAfterMs?: number;
  rateSource?: string;
  local?: boolean;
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

// An indicative range is not a set of live orders. Never invent a sample
// size, and use both bounds when judging whether a target covers the orbs.
function quickQuote(label: string, forecast: CraftEvaluation | null): CraftQuote {
  // Replacement materials and a build fit are not a selling price.
  if (forecast?.basis !== 'listings') return quoteRow(label, []);
  const { low, high } = forecast ?? {};
  if (!low || !high || !Number.isFinite(low + high) || low <= 0 || high < low)
    return quoteRow(label, []);
  return { label, min: low, max: high, median: (low + high) / 2, count: 0 };
}

function forecastSale(
  local: CraftPricing,
  plan: CraftPlan,
  summary: Pick<
    Required<CraftView>,
    'expected' | 'threshold' | 'market' | 'details' | 'steps'
  >,
  rareChance: number,
  magicChance: number,
): CraftView {
  const { expected, threshold, market, details } = summary;
  const before = local.value(plan.item);
  const current = quickQuote('До крафта', before);
  if (current.median !== null) market.push(current);
  details.push(
    'Быстрый расчёт по модели спроса. В таблице ориентиры, без запроса объявлений.',
    'Учитываем только целевое свойство. При промахе цена условно прежняя. Занятое место может снизить стоимость.',
  );
  if (before?.build) details.push('Профиль спроса · ' + before.build);
  if (before?.source) details.push(before.source);
  let lowConfidence = !['medium', 'high'].includes(before?.confidence ?? '');
  if (!lowConfidence && current.min !== null && current.min >= threshold)
    return {
      ...summary,
      verdict: 'stop',
      reasonCode: 'already_valuable',
      reason: 'Вещь уже достигла порога по нижней границе оценки.',
    };
  let priced = current.median !== null,
    conditional = false;
  let expensive = 0,
    estimate = -expected,
    worst = -expected,
    best = -expected;
  for (const [rarity, chance, label] of [
    ['rare', rareChance, 'Редкий с целью'],
    ['magic', magicChance, 'Волшебный с целью'],
  ] as const) {
    if (chance <= 0) continue;
    const forecast = local.value(projectedItem(plan, rarity));
    const after = quickQuote(label, forecast);
    if (after.median !== null) market.push(after);
    if (after.median === null || current.median === null) {
      priced = false;
      continue;
    }
    if (after.min! >= threshold) expensive += chance;
    else if (after.max! >= threshold) conditional = true;
    if (!['medium', 'high'].includes(forecast?.confidence ?? '')) lowConfidence = true;
    if (forecast?.source) details.push(label + ' · ' + forecast.source);
    estimate += chance * (after.median - current.median);
    worst += chance * (after.min! - current.max!);
    best += chance * (after.max! - current.min!);
  }
  if (!priced)
    return {
      ...summary,
      verdict: 'unknown',
      reasonCode: 'missing_prices',
      reason:
        'Нет надёжной цены для сравнения. Проверьте объявления по кнопке «По рынку».',
    };
  if (lowConfidence)
    return {
      ...summary,
      verdict: 'unknown',
      reasonCode: 'uncertain',
      reason: 'Аналоги отличаются от предмета. Сравните объявления до траты сфер.',
    };
  const result = { ...summary, estimate, expensive: conditional ? null : expensive };
  details.push(
    'Средний итог по серединам диапазонов, за вычетом сфер. Фактический результат может отличаться.',
  );
  if (best <= 0)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'not_profitable',
      reason: 'Даже верхняя оценка прироста не покрывает расходы.',
    };
  if (!conditional && !expensive)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'below_target',
      reason: 'Даже верхняя оценка с целью ниже порога.',
    };
  if (conditional || worst <= 0 || current.max! >= threshold)
    return {
      ...result,
      verdict: 'unknown',
      reasonCode: 'uncertain',
      reason: conditional
        ? 'Порог цены внутри вилки. Уточните по рынку перед тратой сфер.'
        : worst <= 0
          ? 'С учётом разброса цен сферы могут не окупиться. Уточните по рынку.'
          : 'Нужны объявления, чтобы подтвердить выгоду. Нажмите «По рынку».',
    };
  return saleDecision(result);
}

function saleDecision(
  result: Omit<CraftView, 'reason' | 'reasonCode' | 'verdict'> & {
    estimate: number;
    expensive: number | null;
  },
): CraftView {
  if (!result.expensive)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'below_target',
      reason: 'Медиана аналогов с целью ниже порога.',
    };
  if (result.estimate <= 0)
    return {
      ...result,
      verdict: 'stop',
      reasonCode: 'not_profitable',
      reason: 'Средняя прибавка не покрывает затраты.',
    };
  if (result.expensive < 0.5)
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

export async function craftReport(
  client: TradeClient,
  text: string,
  league: string,
  status: unknown,
  options: PriceOptions = {},
  check?: PriceRequest,
  offline = false,
  route?: {
    plan: CraftPlan;
    observe?: ObserveOffers | undefined;
    local?: CraftPricing;
    cachedRate?: CraftPricing['rate'];
  },
): Promise<CraftView> {
  const unknown = (
    reason: string,
    reasonCode: CraftView['reasonCode'] = 'unsupported',
  ): CraftView => ({ verdict: 'unknown', reason, reasonCode });
  const local = route?.local;
  if (client.game !== 'poe2' || (!league && !offline && !local))
    return unknown('Выберите торговую лигу PoE 2.');
  const parsed = parseItemText(text);
  if (!parsed.ok) return unknown(parsed.message);
  const plan = route?.plan ?? prepareCraft(parsed.item, options);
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
  const rates = new Map<string, number>();
  const targetInfo = {
    target: plan.label,
    prefixes: plan.prefixes,
    suffixes: plan.suffixes,
    budget,
    threshold,
  };
  const details = [
    '12 000 симуляций по RePoE. У доступных записей одинаковый вес. Шансы в игре могут отличаться.',
    'Шанс дорогой вещи учитывает только попадание в цель при достаточной цене аналогов. Продажа не гарантирована.',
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
  const rate = (c: string) => {
    if (c === 'exalted') return 1;
    const value = rates.get(c) ?? local?.rate(c) ?? route?.cachedRate?.(c);
    if (value === undefined || !Number.isFinite(value) || value <= 0) return;
    rates.set(c, value);
    return value;
  };
  // Never send follow-up probes to recover a missing rate. Do not query
  // exchange at all when every price is already denominated in ex.
  const tried = new Set<string>();
  async function loadRates(ids: string[]) {
    const batch = [...new Set(ids)].filter((id) => !rate(id) && !tried.has(id));
    if (!batch.length || local || offline || limited || check?.signal.aborted) return;
    batch.forEach((id) => tried.add(id));
    try {
      for (const [id, value] of await client.currencyRates(league, batch, 'exalted'))
        if (value.median > 0 && Number.isFinite(value.median))
          rates.set(id, value.median);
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
    if (!cost || cost < 0 || !Number.isFinite(cost)) {
      limit = 'Нет курса «' + orbs[step.orb] + '».';
      break;
    }
    if (maximum + cost > budget + 1e-10) {
      limit = 'Следующий шаг превысит бюджет.';
      break;
    }
    maximum = Math.min(maximum + cost, budget);
    expected += step.attempts * cost;
    chance = step.chance;
    if (step.orb === 'transmute' || step.orb === 'aug') magicChance = chance;
    steps.push({
      id: step.orb,
      orb: orbs[step.orb],
      cost,
      chance,
      conditional: step.conditional,
    });
  }
  const summary = { ...targetInfo, steps, details, limit, local: !!local };
  if (!steps.length || chance === 0) {
    const missingRate = limit.startsWith('Нет курса');
    if (local && missingRate) {
      // The first magic roll can have zero chance, e.g. Augmentation
      // cannot roll a second prefix. Do not duplicate its cost or step.
      for (const step of simulation.slice(steps.length)) {
        if (!step.attempts) break;
        const price = rate(step.orb);
        chance = step.chance;
        steps.push({
          id: step.orb,
          orb: orbs[step.orb],
          cost: price && price > 0 ? price : null,
          chance,
          conditional: step.conditional,
        });
      }
      return {
        ...summary,
        chance,
        verdict: 'unknown',
        reasonCode: 'missing_prices',
        reason: limit + ' Бюджет и выгода не проверены.',
      };
    }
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
  let complete = true,
    conservativeNet = -expected;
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
  if (local) return forecastSale(local, plan, summaryWithCosts, rareChance, magicChance);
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
    // Keep the third high-impact affix on both sides. A two-stat search can
    // underprice a good three-stat base enough to suggest an unnecessary roll.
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
      .slice(0, 3);
    const filters: StatFilter[] = anchors.map((row) => ({
      id: row.statId,
      value: { min: Math.ceil(row.value! * 0.9) },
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
      const rows = await client.fetchListings(search.result, search.id, false, check);
      route?.observe?.(item, league, rows);
      const offers = toPricedListings(rows);
      await loadRates(
        offers.map((o) => o.currency).filter((c) => c === 'chaos' || c === 'divine'),
      );
      if (limited) throw limited;
      const unpriced = offers.filter((offer) => !rate(offer.currency));
      if (unpriced.length) {
        complete = false;
        details.push('Без курса обмена · объявлений ' + unpriced.length + '.');
      }
      // The order returned by trade can differ from our exchange sheet,
      // particularly for mixed chaos/divine offers by the same seller.
      const sellers = new Map<string, number>();
      for (const offer of offers) {
        const conversion = rate(offer.currency);
        const seller = offer.accountName.trim().toLowerCase();
        if (!conversion || !seller) continue;
        const amount = offer.amount * conversion;
        if (!Number.isFinite(amount) || amount <= 0) continue;
        sellers.set(seller, Math.min(amount, sellers.get(seller) ?? Infinity));
      }
      return [...sellers.values()].sort((a, b) => a - b);
    }
    details.push(
      'Лига · ' + league,
      'Отдельный поиск аналогов. Та же база, ' +
        (anchors.length
          ? 'от 90% значений · ' + anchors.map((a) => a.label).join(', ')
          : 'без дополнительных свойств') +
        '.',
      'До 10 дешёвых объявлений. Минимум 3 разных продавца, по одной самой низкой цене. При промахе цена считается неизменной.',
    );
    function showRates() {
      for (const [id, value] of rates)
        details.push(
          '1 ' +
            id +
            ' ≈ ' +
            value.toLocaleString('ru-RU', {
              maximumSignificantDigits: 5,
            }) +
            ' ex.',
        );
    }
    const before = await quote(item.rarity, filters);
    current = median(before);
    market.push(quoteRow('Аналоги до крафта', before));
    if (complete && current !== null && current >= threshold) {
      showRates();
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
    }
    for (const [rarity, probability, name] of [
      ['rare', rareChance, 'Редкий'],
      ['magic', magicChance, 'Волшебный'],
    ] as const) {
      // Another search cannot repair an unpriced baseline or a missing
      // previous branch. Leave the remaining trade budget for the user.
      if (!complete || current === null) break;
      if (probability <= 0) continue;
      const matches = await quote(rarity, after);
      const mid = median(matches);
      market.push(quoteRow(name + ' с целью', matches));
      if (mid === null) {
        complete = false;
        break;
      }
      // Probability of reaching a target whose comparable asking median
      // clears the threshold. Neither a sale probability nor a guaranteed price.
      if (mid >= threshold) expensive += probability;
      upside += (mid - current) * probability;
      conservativeNet += (matches[0]! - before.at(-1)!) * probability;
    }
    showRates();
  } catch (error) {
    failed(error);
    complete = false;
  }
  const estimate = complete && current !== null ? upside - expected : null;
  const result = {
    ...summaryWithCosts,
    ...waitInfo(),
    estimate,
    expensive: complete && current !== null ? expensive : null,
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
  if (expensive > 0 && estimate > 0 && conservativeNet <= 0)
    return {
      ...result,
      ...unknown('При разбросе цен на рынке сферы могут не окупиться.', 'uncertain'),
    };
  return saleDecision({ ...result, estimate });
}
