import {
  CHAOS_ID,
  DIVINE_ID,
  EXALTED_ID,
  parseHistoryDigest,
  priceHours,
  type Market,
} from '@vaaluation/trade-client';

export const HOUR = 3600000;
export type Rate = [ex: number, traded: number];
export interface ExchangeSheet {
  at: number;
  leagues: Record<string, Record<string, Rate>>;
}
const round = (n: number) => Number(n.toPrecision(6));
export const makeDigest = (json: unknown, hour: number) =>
  makeSheet(parseHistoryDigest(json, hour), hour + HOUR);

// The ordinary exchange page combines completed EX and Divine transactions.
// Also value chaos-only pairs when both legs traded against EX in the same hour.
export function makeSheet(markets: readonly Market[], at: number): ExchangeSheet {
  const leagues: ExchangeSheet['leagues'] = Object.create(null);
  for (const league of new Set(markets.map((row) => row.league))) {
    if (!league || league.length > 100) continue;
    const table: Record<string, Rate> = Object.create(null);
    const direct = priceHours([markets], league, EXALTED_ID);
    for (const [id, v] of direct) table[id] = [round(v.chaos), v.volume];
    const chaos = direct.get(CHAOS_ID)?.chaos;
    if (chaos)
      for (const { league: name, volume } of markets) {
        if (league !== name || !volume[CHAOS_ID]) continue;
        const other = Object.keys(volume).find((key) => key !== CHAOS_ID);
        if (!other || table[other] || !volume[other] || other === DIVINE_ID) continue;
        table[other] = [round((chaos * volume[CHAOS_ID]) / volume[other]), volume[other]];
      }
    if (Object.keys(table).length > 1) leagues[league] = table;
  }
  return { at, leagues };
}

export const uniqueCategories = [
  'UniqueWeapons',
  'UniqueArmours',
  'UniqueAccessories',
  'UniqueFlasks',
  'UniqueCharms',
  'UniqueJewels',
  'UniqueSanctumRelics',
  'UniqueTablets',
] as const;
export type Category = (typeof uniqueCategories)[number];
export interface UniquePage {
  league: string;
  at: number;
  lines: Record<string, Rate>;
}

export const uniqueKey = (name: string, base: string, corrupted: boolean) =>
  [name, base, Number(corrupted)].join('|');
export const uniqueURL = (league: string, category: Category) =>
  'https://poe.ninja/poe2/api/economy/stash/current/item/overview?league=' +
  encodeURIComponent(league) +
  '&type=' +
  category;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function parseUniques(body: unknown, league: string, at: number): UniquePage {
  if (
    !record(body) ||
    !record(body.core) ||
    !record(body.core.rates) ||
    !Array.isArray(body.lines)
  )
    throw Error('Invalid item index');
  const converter = body.core.primary === 'exalted' ? 1 : body.core.rates.exalted;
  if (typeof converter !== 'number' || !(converter > 0) || !Number.isFinite(converter))
    throw Error('Missing conversion');
  const lines: UniquePage['lines'] = Object.create(null);
  const seen = new Set<string>();
  for (const row of body.lines) {
    if (
      !record(row) ||
      typeof row.name !== 'string' ||
      !row.name ||
      typeof row.baseType !== 'string' ||
      !row.baseType
    )
      continue;
    const key = uniqueKey(row.name, row.baseType, row.corrupted === true);
    if (seen.has(key)) {
      delete lines[key];
      continue;
    }
    seen.add(key);
    if (
      typeof row.listingCount !== 'number' ||
      !Number.isInteger(row.listingCount) ||
      row.listingCount < 3 ||
      typeof row.primaryValue !== 'number' ||
      row.primaryValue <= 0 ||
      !Number.isFinite(row.primaryValue * converter)
    )
      continue;
    lines[key] = [round(row.primaryValue * converter), row.listingCount];
  }
  if (!Object.keys(lines).length) throw Error('Empty item index');
  return { league, at, lines };
}
