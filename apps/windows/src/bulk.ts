import { russianItemName } from '@vaaluation/item-parser';
import type { ExchangeQuote } from '@vaaluation/trade-client';
import { HOUR } from './marketSheet';
import type { LocalStore, QuickMarket } from './quickMarket';
import data from './quick-data.json';

type Side = 'WTS' | 'WTB' | 'FX';
type Offer = {
  source: 'GGG' | 'TFT';
  side: Side;
  league: string;
  trade: string;
  lot: number;
  amount: number;
  currency: string;
  at: number;
};

const file = 'bulk-v1';
const limit = 500;
const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\s_-]+/g, '');
const aliases = new Map<string, string>();
const names = new Map<string, string>();
const ids = new Map<string, string>();
const labels: Record<string, string> = { exalted: 'ex', divine: 'div', chaos: 'chaos' };
function add(trade: string, ...keys: string[]) {
  for (const k of keys) {
    const key = normalize(k);
    const old = aliases.get(key);
    aliases.set(key, old === undefined || old === trade ? trade : '');
  }
}
for (const [en, trade] of Object.values(data.items)) {
  if (!trade || !en) continue;
  const ru = russianItemName(en);
  names.set(trade, ru);
  ids.set(en, trade);
  add(trade, en, ru, trade);
}
add(
  'divine',
  'div',
  'd',
  'divines',
  'див',
  'дивы',
  'дивов',
  'дива',
  'божественных сфер',
  'божественные сферы',
  'divine orbs',
);
add('chaos', 'c', 'хаос', 'хаоса', 'хаосов', 'сфер хаоса', 'сферы хаоса', 'chaos orbs');
add(
  'exalted',
  'ex',
  'exa',
  'exalt',
  'exalts',
  'екс',
  'экз',
  'экзов',
  'экза',
  'экс',
  'возвышения',
  'сфер возвышения',
  'сферы возвышения',
  'exalted orbs',
);
add('alch', 'alchemy', 'алх', 'алхимки');
add('annul', 'аннул');
add('mirror', 'зеркало');
const id = (s: string) => aliases.get(normalize(s));
const positive = (v: number) => Number.isFinite(v) && v > 0 && v <= 1e12;
const valid = (q: Offer, now: number) =>
  !!q &&
  typeof q.league === 'string' &&
  q.league.length > 0 &&
  q.league.length <= 100 &&
  (q.source === 'TFT'
    ? q.side === 'WTS' || q.side === 'WTB'
    : q.source === 'GGG' && q.side === 'WTS') &&
  names.has(q.trade) &&
  names.has(q.currency) &&
  q.trade !== q.currency &&
  Number.isSafeInteger(q.lot) &&
  q.lot > 0 &&
  q.lot <= 1000000 &&
  positive(q.amount) &&
  Number.isSafeInteger(q.at) &&
  q.at <= now &&
  now - q.at < (q.source === 'GGG' ? 0.5 : 4) * HOUR;

function product(s: string) {
  const match = /^(\d{1,7})(?:\s*[xх×]\s*|\s+)(.+)$/iu.exec(s);
  const suffix = /^(.+?)\s*[xх×]\s*(\d{1,7})$/iu.exec(s);
  const trade = id(match?.[2] ?? suffix?.[1] ?? s);
  const lot = Number(match?.[1] ?? suffix?.[2] ?? 1);
  return trade && lot > 0 && lot <= 1000000 ? { trade, lot } : undefined;
}

// A plain amount is a calculator input only. Require an explicit side and
// separator so a Discord nickname, ratio or asking price cannot become a fill.
function parse(text: string, league: string, at: number) {
  let side: Side = 'FX',
    rejected = 0;
  const result: Offer[] = [];
  if (text.length > 64000) return { result, rejected: 1 };
  const lines = text.split(/\r?\n/);
  if (lines.length > limit) return { result, rejected: lines.length };
  for (const raw of lines) {
    let line = raw
      .normalize('NFKC')
      .replace(
        /<a?:(\w+):\d+>|:(\w+):/g,
        (_, custom, emoji) => ' ' + String(custom ?? emoji) + ' ',
      )
      .replace(/[*~\x60>|]/g, ' ')
      .replace(/^\s*[-•]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!line) continue;
    if (line.length > 300) {
      rejected++;
      continue;
    }
    const header = /^(wts|wtb|продам|куплю|продаю|покупаю)(?=$|[\s:-])[\s:-]*/iu.exec(
      line,
    );
    if (header) {
      side = /^(wtb|куплю|покупаю)$/iu.test(header[1]!) ? 'WTB' : 'WTS';
      line = line.slice(header[0].length);
      if (!line) continue;
    }
    const quote =
      /^(.+?)\s*(=|@|:|[-–—]|\sза\s|\sпо\s)\s*(\d+(?:[.,]\d{1,8})?)\s*(.+?)(\s*(?:\/шт\.?|за шт\.?|each|ea|\/ea))?$/iu.exec(
        line,
      );
    const item = product((quote?.[1] ?? line).trim());
    if (!item) {
      rejected++;
      continue;
    }
    if (!quote) {
      result.push({
        ...item,
        side: 'FX',
        at,
        league,
        source: 'GGG',
        currency: item.trade,
        amount: item.lot,
      });
      continue;
    }
    const currency = id(quote[4]!);
    const each = quote[5] || /^(по|@)$/iu.test(quote[2]!.trim());
    const amount = Number(quote[3]!.replace(',', '.')) * (each ? item.lot : 1);
    if (!currency || currency === item.trade || !positive(amount) || side === 'FX') {
      rejected++;
      continue;
    }
    result.push({ ...item, source: 'TFT', side, currency, amount, at, league });
  }
  return { result, rejected };
}

export class BulkBook {
  private offers: Offer[] = [];
  constructor(
    private store: LocalStore,
    private market: QuickMarket,
    private now: () => number = Date.now,
  ) {
    const stored = store.read(file);
    if (Array.isArray(stored))
      this.offers = stored.slice(-limit).filter((q) => valid(q, this.now()));
  }
  private commit() {
    this.offers = this.offers.filter((q) => valid(q, this.now())).slice(-limit);
    this.store.write(file, this.offers);
  }
  observe(league: string, quote: ExchangeQuote) {
    const trade = quote.item.id;
    if (
      !names.has(trade) ||
      trade === quote.unit ||
      quote.unit !== 'exalted' ||
      !quote.offers.length
    )
      return;
    const sellers = new Set<string>(),
      batch: Offer[] = [];
    for (const offer of quote.offers) {
      const seller = offer.accountName.trim().toLowerCase();
      if (
        !offer.online ||
        !seller ||
        sellers.has(seller) ||
        offer.giveCurrency !== trade ||
        offer.wantCurrency !== quote.unit ||
        !(offer.stock >= offer.giveAmount)
      )
        continue;
      const row: Offer = {
        league,
        source: 'GGG',
        side: 'WTS',
        trade,
        lot: offer.giveAmount,
        amount: offer.wantAmount,
        currency: offer.wantCurrency,
        at: quote.updatedAt,
      };
      if (!valid(row, this.now())) continue;
      batch.push(row);
      sellers.add(seller);
      if (batch.length >= 10) break;
    }
    this.offers = this.offers
      .filter((q) => q.source !== 'GGG' || q.league !== league || q.trade !== trade)
      .concat(batch);
    this.commit();
  }
  private describe(q: Offer) {
    const rate = (t: string) => this.market.rate(q.league, t);
    const fx = rate(q.currency),
      ref = rate(q.trade),
      d = rate('divine'),
      c = rate('chaos');
    const exalted = fx && q.amount * fx;
    const unit = exalted && exalted / q.lot;
    return {
      name: names.get(q.trade)!,
      source: q.source,
      side: q.side,
      lot: q.lot,
      price:
        q.side === 'FX'
          ? 'Биржа'
          : Number(q.amount.toPrecision(9)) +
            ' ' +
            (labels[q.currency] ?? names.get(q.currency)),
      unit,
      exalted,
      divine: exalted && d ? exalted / d : undefined,
      chaos: exalted && c ? exalted / c : undefined,
      delta: ref && unit && q.side !== 'FX' ? (unit / ref - 1) * 100 : undefined,
      minutes: Math.floor((this.now() - q.at) / 60000),
    };
  }
  run(league: string, command: string | undefined, text = '') {
    const now = this.now();
    this.offers = this.offers.filter((q) => valid(q, now));
    const { result, rejected } = parse(
      command === 'preview' || command === 'save' ? text : '',
      league,
      now,
    );
    if (command === 'clear') {
      this.offers = this.offers.filter((q) => q.league !== league);
      this.commit();
    } else if (command === 'save') {
      for (const row of result) {
        if (!valid(row, now)) continue;
        this.offers = this.offers.filter(
          (q) =>
            q.source !== row.source ||
            q.league !== league ||
            q.trade !== row.trade ||
            q.side !== row.side ||
            q.lot !== row.lot ||
            q.amount !== row.amount ||
            q.currency !== row.currency,
        );
        this.offers.push(row);
      }
      this.commit();
    }
    const saved = this.offers.filter((q) => q.league === league).reverse();
    const rows = (command === 'preview' || command === 'save' ? result : saved).map((q) =>
      this.describe(q),
    );
    return { rows, rejected, stored: saved.length };
  }
  compare(league: string, name: string, quantity: number) {
    const trade = ids.get(name);
    if (!trade) return [];
    const matches = this.offers.filter(
      (q) => q.league === league && q.trade === trade && valid(q, this.now()),
    );
    const rows = [];
    for (const group of ['WTB', 'WTS', 'GGG']) {
      const candidates = matches.filter(
        (q) => (q.source === 'GGG' ? 'GGG' : q.side) === group,
      );
      if (!candidates.length) continue;
      // Show a real quoted lot nearest to the stack, never project a small
      // offer onto the whole stack. Within that lot take the central ask.
      const distance = (lot: number) => Math.abs(Math.log(lot / quantity));
      const lot = candidates.reduce((a, b) =>
        distance(a.lot) <= distance(b.lot) ? a : b,
      ).lot;
      const options = candidates
        .filter((q) => q.lot === lot)
        .map((q) => this.describe(q))
        .sort((a, b) => (a.unit ?? Infinity) - (b.unit ?? Infinity));
      const row = options[Math.floor((options.length - 1) / 2)]!;
      const other = options[Math.floor(options.length / 2)]!;
      const mean =
        row.exalted && other.exalted && row !== other && row.price !== other.price
          ? '≈ ' + Number(((row.exalted + other.exalted) / 2).toPrecision(6)) + ' ex'
          : undefined;
      rows.push({
        label:
          (group === 'GGG' ? 'Опт GGG' : group === 'WTB' ? 'Купят TFT' : 'Продажа TFT') +
          ' · ' +
          lot,
        value:
          mean ??
          row.price +
            (row.exalted && !row.price.endsWith(' ex')
              ? ' ≈ ' + Number(row.exalted.toPrecision(5)) + ' ex'
              : ''),
      });
    }
    return rows;
  }
}
