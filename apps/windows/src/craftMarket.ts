import { parseItemText } from '@vaaluation/item-parser';
import { isListingStatus } from '@vaaluation/shared-types';
import {
  toPricedListings,
  type TradeClient,
  type PriceRequest,
  type StatFilter,
  type CurrencyRate,
} from '@vaaluation/trade-client';
import { windowsFilters } from './filters';
import { orbs, prepareCraft, simulateCraft } from './craft';
import type { PriceOptions } from './preferences';

const number = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
const ex = (n: number) => (n > 0 && n < 0.01 ? '<0,01 ex' : number(n) + ' ex');
const percent = (n: number) => number(n * 100) + '%';
const median = (prices: number[]) =>
  prices.length < 3
    ? null
    : (prices[Math.floor((prices.length - 1) / 2)]! +
        prices[Math.floor(prices.length / 2)]!) /
      2;
const priceLabel = (prices: number[]) => {
  const mid = median(prices);
  return mid === null
    ? 'мало данных (' + prices.length + ')'
    : ex(mid) +
        ' · ' +
        ex(prices[0]!) +
        ' – ' +
        ex(prices.at(-1)!) +
        ' (' +
        prices.length +
        ')';
};

export async function craftReport(
  client: TradeClient,
  text: string,
  league: string,
  status: unknown,
  options: PriceOptions = {},
  check?: PriceRequest,
) {
  if (client.game !== 'poe2' || !league) return 'Выберите торговую лигу PoE 2.';
  const parsed = parseItemText(text);
  if (!parsed.ok) return parsed.message;
  const plan = prepareCraft(parsed.item, options);
  if (typeof plan === 'string') return plan;
  const { item } = plan;
  const budget = options.budget ?? 10,
    threshold = options.threshold ?? 50;
  const simulation = simulateCraft(plan);
  const rates = new Map<string, CurrencyRate>();
  // The exchange returns only one page per batch. Do not mix cheap crafting
  // currency with divine orbs, or the latter can disappear from that page.
  async function loadRates(ids: string[]) {
    if (!ids.length) return;
    try {
      for (const [id, value] of await client.currencyRates(league, ids, 'exalted'))
        rates.set(id, value);
    } catch {
      /* Leave unavailable rates unknown. */
    }
    if (ids.length > 1)
      for (const id of ids) {
        if (rates.has(id)) continue;
        try {
          const quote = await client.currencyRate(league, id, 'exalted');
          if (quote) rates.set(id, quote);
        } catch {
          /* Missing prices are surfaced in the report. */
        }
      }
  }
  await loadRates(plan.steps.filter((id) => id !== 'exalted'));
  const rate = (c: string) => (c === 'exalted' ? 1 : rates.get(c)?.median);
  const steps: string[] = [];
  let expected = 0,
    maximum = 0,
    chance = 0,
    magicChance = 0;
  let limit = '';
  for (const [index, step] of simulation.entries()) {
    if (!step.attempts) break;
    const cost = rate(step.orb);
    if (!cost) {
      limit = 'Нет курса «' + orbs[step.orb] + '». Дальнейшие шаги не оценены.';
      break;
    }
    if (maximum + cost > budget) {
      limit = 'Следующий шаг превысит бюджет ' + ex(budget) + '.';
      break;
    }
    maximum += cost;
    expected += step.attempts * cost;
    chance = step.chance;
    if (step.orb === 'transmute' || step.orb === 'aug') magicChance = chance;
    steps.push(
      index +
        1 +
        '. ' +
        orbs[step.orb] +
        ' · ' +
        ex(cost) +
        ' · суммарно ' +
        percent(chance),
    );
  }
  const header = [
    '## ' + plan.label,
    'Занято мест до крафта · префиксы ' +
      plan.prefixes +
      '/3 · суффиксы ' +
      plan.suffixes +
      '/3',
  ];
  if (!steps.length || chance === 0)
    return [
      ...header,
      'Стоп. ' + (limit || 'За доступное число шагов цель не достигнута в модели.'),
      'Не расходуйте сферы.',
    ].join('\n');
  const footer = [
    '## Порядок действий',
    ...steps,
    'В среднем ' +
      ex(expected) +
      ' · до ' +
      ex(maximum) +
      ' при бюджете ' +
      ex(budget) +
      '.',
    limit,
    'Проверяйте вещь заново после каждого шага. Стоп при успехе, слабом тире той же группы или заполнении нужной стороны.',
    'Модель RePoE · 12 000 попыток. У доступных записей свойств и тиров одинаковый вес. Шансы в игре могут отличаться. Только обычные сферы, без знамений.',
  ];
  const rareChance = chance - magicChance;
  const market: string[] = [];
  let current: number | null = null,
    upside = 0,
    expensive = 0;
  let complete = true;
  try {
    await loadRates(['chaos', 'divine']);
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
      const unpriced = offers.filter((offer) => !rate(offer.currency));
      if (unpriced.length) {
        complete = false;
        market.push('Не удалось пересчитать в ex объявлений: ' + unpriced.length + '.');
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
    market.push('Сейчас · ' + priceLabel(before));
    for (const [rarity, probability, name] of [
      ['rare', rareChance, 'Редкий'],
      ['magic', magicChance, 'Волшебный'],
    ] as const) {
      if (probability <= 0) continue;
      const matches = await quote(rarity, after);
      const mid = median(matches);
      market.push(name + ' с целью · ' + priceLabel(matches));
      if (mid === null) {
        complete = false;
        continue;
      }
      // Probability of reaching a target whose comparable asking median
      // clears the threshold. Neither a sale probability nor a guaranteed price.
      if (mid >= threshold) expensive += probability;
      if (current !== null) upside += (mid - current) * probability;
    }
    market.push(
      'Та же база, ' +
        (anchors.length
          ? 'от 80% значений · ' + anchors.map((a) => a.label).join(', ')
          : 'без дополнительных свойств') +
        '.',
    );
  } catch {
    complete = false;
    market.push('Не удалось получить сопоставимые цены. Повторите расчёт позже.');
  }
  const estimate = complete && current !== null ? upside - expected : null;
  const decision =
    chance * 100 < (options.minChance ?? 0)
      ? 'Стоп. Шанс ниже выбранного минимума.'
      : current !== null && current >= threshold
        ? 'Стоп. Текущая медиана уже достигла порога.'
        : !complete || estimate === null
          ? 'Стоп. Данных для оценки выгоды недостаточно.'
          : !expensive
            ? 'Стоп. Медиана аналогов с целью ниже порога.'
            : estimate <= 0
              ? 'Стоп. Ожидаемая прибавка не покрывает затраты.'
              : 'Можно начать с первого шага. Сверьте цены перед тратой сфер.';
  return [
    ...header,
    decision,
    'Шанс получить свойство · ' + percent(chance),
    'Шанс цели с медианой от ' +
      ex(threshold) +
      ' · ' +
      (complete ? percent(expensive) : 'нет оценки'),
    ...(estimate === null
      ? []
      : [
          'Средний итог за вычетом сфер · ' +
            ex(estimate) +
            ' при неизменной цене промаха.',
        ]),
    ...footer,
    '## Объявления · ' + league,
    ...market,
    'Медиана и диапазон среди первых 10 предложений, минимум 3 разных продавца. Это ориентир по ценам объявлений. Вероятность продажи неизвестна.',
  ]
    .filter(Boolean)
    .join('\n');
}
