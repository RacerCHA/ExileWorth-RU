import type { TradeClient } from '@vaaluation/trade-client';
import currencies from '../../../windows/src/runeshape-currencies.json';
import gems from '../../../windows/src/runeshape-gems.json';
import { compareRewards } from './runeshapes';

export type Market = { name: string; rate: number }[];
type Ask = { queryId: string; amount: number; currency: string };
type Gem = { label: string; name: string; level?: number };
type Row = {
  queryId?: string;
  label: string;
  total: number | null;
  note: string;
  missingCount?: boolean;
};
export type Panel = {
  rows: Row[];
  status: string;
  summary?: string;
  partial?: boolean;
  missingCount?: boolean;
  complete: boolean;
};
const correctedTotal = 'всего · проверьте';
const unverified = 'Название не подтверждено';
const noRate = 'Нет курса';
const checking = 'Проверка…';
const possible = 'Возможно · ';

const units: Record<string, string> = {
  regal: 'Regal Orb',
  chaos: 'Chaos Orb',
  divine: 'Divine Orb',
  alch: 'Orb of Alchemy',
  mirror: 'Mirror of Kalandra',
  vaal: 'Vaal Orb',
  annul: 'Orb of Annulment',
  chance: 'Orb of Chance',
};
const cache = new Map<string, { until: number; ask: Ask | null }>();

export function gemRow(line: string): Gem | null {
  const m = /^(Support|Skill(?: Level ([1-9]|1\d|20))?):\s*(.+)$/i.exec(line.trim());
  if (!m) return null;
  const support = m[1]!.toLowerCase() === 'support';
  const names = support ? gems.supports : gems.skills;
  const key = m[3]!.toLowerCase();
  let name = names.find((n) => n.toLowerCase() === key);
  if (!name && key.length >= 8) {
    const matches = names.filter(
      (n) => n.length === key.length && oneEdit(n.toLowerCase(), key),
    );
    if (matches.length === 1) name = matches[0];
  }
  if (!name) return null;
  if (support) return { name, label: name };
  if (m[2]) return { name, level: Number(m[2]), label: 'L' + m[2] + ' · ' + name };
  return { name, label: name + ' (любой уровень)' };
}

function oneEdit(a: string, b: string): boolean {
  if (a.length > b.length) return oneEdit(b, a);
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + Number(a.length === b.length)) === b.slice(i + 1);
}

const shape = /^(greater |lesser |perfect |)([a-z]{4,})( rune|'s saga)$/;
const normalize = (line: string) =>
  line.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');

// Vision can drop the apostrophe from a possessive currency name.
const possessives = new Map(
  Object.values(currencies)
    .filter((name) => name.includes("'s "))
    .map((name) => [normalize(name).replace("'s ", 's '), normalize(name)]),
);

// Keep OCR recovery separate from manual price checks. Only complete,
// uniquely correctable names with a known quantity can enter the ranking.
export function scanExchange(lines: string[], rates: Market): Row[] {
  const catalog = new Set(rates.map((r) => normalize(r.name)));
  const names = Array.from(catalog);
  const rows = new Map<string, Row>();
  const confirmed = new Set<string>();
  const hints = new Set<string>();
  const missingCounts = new Set<string>();
  const clipped: { key: string; line: string }[] = [];
  for (const line of lines) {
    const m = /^([1-9]\d{0,3}|[Il?])\s*[xX×]\s*(.+)$/.exec(line);
    const raw = normalize(m?.[2] ?? line);
    const key = m && !catalog.has(raw) ? (possessives.get(raw) ?? raw) : raw;
    let name = key;
    if (!catalog.has(key)) {
      // Small text can turn m into rn and t into i or l. Only accept
      // one remaining edit in a full, uniquely matched quality currency.
      if (m && /^(?:black|arcan|ar[mr])/.test(key)) {
        const stem = key.replace(/['’]/g, '').replace(/rn/g, 'm');
        const matches = [...possessives].filter(
          ([plain, full]) => catalog.has(full) && oneEdit(stem, plain),
        );
        if (matches.length === 1) name = matches[0]![1];
      }
      // Vision can read the panel edge as a trailing I, or lose the possessive.
      // Only repair complete names and keep the original tier and stack count.
      if (m) {
        const repaired = key
          // Bright parchment can hide the gap in "of the". Require the
          // entire repaired market name, preserving the original count.
          .replace(/^rune ofthe ([a-z ]+)$/, 'rune of the $1')
          .replace(/^([a-z]{4,})(?:'s| s)? saga(?: [il])?$/, "$1's saga")
          .replace(/^((?:greater|lesser|perfect) [a-z]{4,}) rene$/, '$1 rune');
        if (catalog.has(repaired)) name = repaired;
      }
      // A panel at the right edge can clip the final letter. Require one
      // market match and never infer a stack, tier or level from a prefix.
      if (
        m &&
        /^(?:rune of [a-z ]{3,}|(?:(?:perfect|greater|lesser) )?[a-z]+ or)$/.test(key)
      ) {
        const matches = names.filter((n) => n.startsWith(key));
        if (
          matches.length === 1 &&
          matches[0]!.length === key.length + 1 &&
          (key.startsWith('rune of ') || matches[0]!.endsWith(' orb'))
        )
          name = matches[0]!;
      }
      // Vision often confuses i and t. Only repair a single substituted
      // character in a long Rune of … name with one possible market match.
      if (m && /^rune of [a-z ]{6,}$/.test(key) && name === key) {
        const candidates = names.filter(
          (n) => n.startsWith('rune of ') && n.length === key.length && oneEdit(n, key),
        );
        if (candidates.length === 1) name = candidates[0]!;
      }
      // Require the full Thane name and a unique catalogue match. A
      // single OCR substitution in the final word can then be verified.
      const thane = m && /^(thane [a-z]+)'?s rune of ([a-z]{5,})$/.exec(key);
      if (thane) {
        const prefix = thane[1] + "'s rune of ";
        const matches = names.filter(
          (n) =>
            n.startsWith(prefix) &&
            n.length === prefix.length + thane[2]!.length &&
            oneEdit(n.slice(prefix.length), thane[2]!),
        );
        if (matches.length === 1) name = matches[0]!;
      }
      const parts = shape.exec(key);
      if (parts) {
        const candidates = names.filter((n) => {
          const other = shape.exec(n);
          return (
            other &&
            other[1] === parts[1] &&
            other[3] === parts[3] &&
            oneEdit(parts[2]!, other[2]!)
          );
        });
        if (candidates.length === 1) name = candidates[0]!;
      }
    }
    if (!catalog.has(name)) {
      rows.set(line, {
        label: line,
        total: null,
        note: names.some((n) => n !== 'exalted orb') ? unverified : noRate,
      });
      if (m) clipped.push({ key, line });
      continue;
    }
    if (m?.[1] === '?' || (!m && key.startsWith('thane '))) {
      missingCounts.add(name);
      hints.add(name);
      continue;
    }
    const reward = compareRewards((m ? m[1] + 'x ' : '') + name, rates)[0]!;
    const corrected = name !== key;
    if (!corrected || !rows.has(reward.label))
      rows.set(reward.label, {
        ...reward,
        note: reward.total === null ? 'Нет цены' : corrected ? correctedTotal : 'всего',
      });
    confirmed.add(name);
  }
  const sagas = [...confirmed].filter((n) => n.endsWith("'s saga")).length;
  for (const { key, line } of clipped) {
    if (sagas >= 2 && /^[a-z]{5,}('s)?$/.test(key)) {
      const saga = key.replace(/'s$/, '') + "'s saga";
      if (catalog.has(saga)) hints.add(saga);
    }
    let matches = names.filter((n) => n.startsWith(key));
    if (/^(greater|lesser|perfect) [a-z]{3,}$/.test(key)) {
      if (!matches.length && key.split(' ')[1]!.length >= 6)
        matches = names.filter((n) => n.startsWith(key.slice(0, -1)));
      if (matches.length === 1 && matches[0]!.endsWith(' rune')) hints.add(matches[0]!);
    } else if (
      /^[a-z]{8,}$/.test(key) &&
      matches.length === 2 &&
      matches[0]!.split(' ')[0] === matches[1]!.split(' ')[0]
    ) {
      if (matches.some((n) => confirmed.has(n) || hints.has(n))) {
        rows.delete(line);
      } else matches.forEach((n) => hints.add(n));
    }
  }
  for (const hint of hints) {
    if (confirmed.has(hint)) continue;
    const reward = compareRewards(hint, rates)[0]!;
    if (reward.each)
      rows.set('?' + hint, {
        label:
          (missingCounts.has(hint) ? '' : possible) + reward.label.replace(/^1× /, ''),
        missingCount: missingCounts.has(hint),
        total: null,
        note: Number(reward.each.toPrecision(4)) + ' ex за шт.',
      });
  }
  return [...rows.values()];
}

export async function scanPrices(
  lines: string[],
  league: string,
  client: Pick<TradeClient, 'search' | 'fetchListings'>,
  loadRates: () => Promise<Market>,
  update: (panel: Panel) => void,
  cancelled: () => boolean,
) {
  const queue = new Map<string, Gem>();
  const plain: string[] = [];
  let missed = 0;
  let detected = 0;
  const scans = lines.find((line) => line.startsWith('#scans='))?.slice(7);
  const retry = lines.includes('#retry');
  for (const line of new Set(lines)) {
    if (line.startsWith('#scans=') || line === '#retry') continue;
    if (/^#visible=\d{1,2}$/.test(line)) {
      detected = Number(line.slice(9));
      continue;
    }
    const gem = gemRow(line);
    if (gem) queue.set(gem.label, gem);
    else if (/^(skill|support)\b/i.test(line)) {
      // A second OCR pass can return the cropped beginning of the same label.
      const prefix = line.toLowerCase().trim();
      if (
        !lines.some(
          (other) =>
            other.length > line.length &&
            other.toLowerCase().startsWith(prefix) &&
            gemRow(other),
        )
      )
        missed++;
    } else plain.push(line);
  }
  if (cancelled()) return;
  update({
    rows: [...plain, ...queue.keys()]
      .slice(0, 10)
      .map((label) => ({ label, total: null, note: checking })),
    status: 'Загрузка курсов обмена…',
    complete: false,
    partial: false,
  });
  const rates = await loadRates().catch(() => []);
  if (cancelled()) return;
  const rows = scanExchange(plain, rates);
  const missingCount = rows.some((r) => r.missingCount);
  const uncertain = rows.some((r) => r.total === null || r.note === correctedTotal);
  const waiting = new Map<string, Row>();
  for (const label of queue.keys()) {
    const row = { label, total: null, note: checking };
    waiting.set(label, row);
    rows.push(row);
  }
  const show = (status: string, complete = false) => {
    if (cancelled()) return;
    const counted = rows.filter((r) => !r.label.startsWith(possible));
    const priced = counted.filter((r) => r.total !== null).length;
    const seen = Math.max(detected, counted.length + missed);
    const unread =
      seen - counted.length + counted.filter((r) => r.note === unverified).length;
    const unavailable = counted.filter(
      (r) => r.total === null && ![unverified, checking].includes(r.note),
    ).length;
    update({
      summary: !complete
        ? 'Проверка цен наград…'
        : [
            retry
              ? 'Новых строк нет · прежние предложения'
              : scans
                ? 'сканирований — ' + scans
                : '',
            priced + '/' + seen + ' наград оценено',
            unread ? unread + ' не распознано' : '',
            unavailable ? unavailable + ' без аналогов' : '',
          ]
            .filter(Boolean)
            .join(' · '),
      rows: rows
        .filter((r) => complete || r.total !== null)
        .map((r) => ({ ...r }))
        .sort((a, b) => (b.total ?? -1) - (a.total ?? -1)),
      missingCount,
      status:
        complete && missingCount
          ? 'Проверьте количество. Цены за штуку не участвуют в сравнении.'
          : status,
      complete,
      partial:
        complete && (unread > 0 || uncertain || rows.some((r) => r.total === null)),
    });
  };
  if (queue.size) show('Проверка цен камней…');
  let stopped = false;
  const cachedFirst = (gem: Gem) =>
    Number((cache.get(JSON.stringify([league, gem.label]))?.until ?? 0) > Date.now());
  for (const gem of [...queue.values()].sort((a, b) => cachedFirst(b) - cachedFirst(a))) {
    if (cancelled()) return;
    const row = waiting.get(gem.label)!;
    const key = JSON.stringify([league, gem.label]);
    const cached = cache.get(key);
    let ask = cached && cached.until > Date.now() ? cached.ask : undefined;
    for (let attempt = 0; ask === undefined && attempt < 2 && !stopped; attempt++) {
      if (cancelled()) return;
      show('Проверка · ' + gem.name + '…');
      try {
        const q = await client.search(league, {
          query: {
            status: { option: 'available' },
            type: gem.name,
            stats: [],
            ...(gem.level
              ? {
                  filters: {
                    misc_filters: {
                      filters: { gem_level: { min: gem.level, max: gem.level } },
                    },
                  },
                }
              : {}),
          },
          sort: { price: 'asc' },
        });
        if (cancelled()) return;
        const listings = await client.fetchListings(q.result.slice(0, 10), q.id);
        if (cancelled()) return;
        const first = listings
          .map((entry) => entry.listing.price)
          .find((price) => price && price.amount > 0);
        ask = first
          ? { queryId: q.id, amount: first.amount, currency: first.currency }
          : null;
        cache.set(key, { ask, until: Date.now() + 120000 });
        if (cache.size > 100) cache.delete(cache.keys().next().value!);
      } catch (error) {
        const e = error as { code?: string; retryAfterMs?: number };
        if (e?.code !== 'rate_limited') break;
        const ms = e.retryAfterMs;
        if (attempt || !ms || ms < 0 || ms > 30000) {
          stopped = true;
          break;
        }
        show('Лимит запросов · повтор через ' + Math.ceil(ms / 1000) + ' с');
        await new Promise<void>((resolve) => setTimeout(resolve, ms + 250));
      }
    }
    if (!ask) {
      row.note = ask === null ? 'Нет предложений' : 'Недоступно';
      continue;
    }
    row.queryId = ask.queryId;
    const unit = units[ask.currency];
    const rate =
      ask.currency === 'exalted'
        ? 1
        : unit
          ? compareRewards(unit, rates)[0]?.total
          : null;
    row.total = rate ? rate * ask.amount : null;
    row.note = row.total
      ? 'цена продавца'
      : ask.amount + ' ' + ask.currency + ' · вне сравнения';
    show('Проверка цен наград…');
  }
  show(
    stopped
      ? 'Лимит запросов · результаты неполные'
      : rows.some((r) => r.note === noRate)
        ? 'Курсы недоступны. Попробуйте позже.'
        : missed ||
            detected > rows.filter((r) => !r.label.startsWith(possible)).length ||
            rows.some((r) => r.total === null)
          ? 'Список неполный. Проверьте названия и количество. Сомнительные совпадения исключены из сравнения.'
          : uncertain
            ? 'Перед выбором проверьте исправленные названия.'
            : 'Лучшее из оценённых предложений. Для любого уровня цена приблизительная.',
    true,
  );
}

// One loader per active league. Never reuse an empty or failed exchange response.
export function rewardRates(load: () => Promise<{ rates: Market; partial: boolean }>) {
  let pending: Promise<Market> | undefined;
  let saved: Market = [];
  let expires = 0;
  return () => {
    if (Date.now() < expires) return Promise.resolve(saved);
    return (pending ??= load()
      .then(({ rates, partial }) => {
        if (rates.length) {
          saved = rates;
          expires = Date.now() + (partial ? 60000 : 300000);
        }
        return rates;
      })
      .catch(() => [])
      .finally(() => {
        pending = undefined;
      }));
  };
}
