import type {
  FetchResponse,
  FetchResult,
  Listing,
  ListingPrice,
  SearchResponse,
  TradeStatGroup,
} from './types';
import { TradeError } from './types';
import type { League } from '@vaaluation/shared-types';

/**
 * Boundary validation for the undocumented trade endpoints. Hand-written
 * rather than schema-library based to keep this package dependency-free —
 * it ships inside a desktop app that handles user data.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(what: string): never {
  throw new TradeError(
    'unexpected_response',
    `The trade API returned an unexpected ${what}. ExileWorth may need an update.`,
  );
}

/**
 * PC leagues for one game. PoE 1 lists PC leagues with realm "pc" (plus
 * console realms, which are skipped); PoE 2 lists its leagues with realm
 * "poe2".
 */
export function parseLeagues(body: unknown, realm: 'pc' | 'poe2' = 'pc'): League[] {
  if (!isRecord(body) || !Array.isArray(body.result)) fail('league list');
  const leagues: League[] = [];
  for (const entry of body.result) {
    if (!isRecord(entry)) continue;
    const { id, text } = entry;
    if (typeof id !== 'string') continue;
    // Console realms are not supported; PC only.
    if (entry.realm !== undefined && entry.realm !== realm) continue;
    leagues.push({ id, text: typeof text === 'string' ? text : id, realm });
  }
  if (leagues.length === 0) fail('league list');
  return leagues;
}

export function parseStatGroups(body: unknown): TradeStatGroup[] {
  if (!isRecord(body) || !Array.isArray(body.result)) fail('stat catalog');
  const groups: TradeStatGroup[] = [];
  for (const group of body.result) {
    if (!isRecord(group) || !Array.isArray(group.entries)) continue;
    const entries = group.entries.flatMap((entry) => {
      if (!isRecord(entry)) return [];
      const { id, text, type } = entry;
      if (typeof id !== 'string' || typeof text !== 'string') return [];
      return [{ id, text, type: typeof type === 'string' ? type : '' }];
    });
    groups.push({
      label: typeof group.label === 'string' ? group.label : '',
      entries,
    });
  }
  if (groups.length === 0) fail('stat catalog');
  return groups;
}

export function parseSearchResponse(body: unknown): SearchResponse {
  if (!isRecord(body)) fail('search response');
  const { id, result, total, complexity } = body;
  if (typeof id !== 'string' || !Array.isArray(result)) fail('search response');
  return {
    id,
    complexity: typeof complexity === 'number' ? complexity : null,
    result: result.filter((hash): hash is string => typeof hash === 'string'),
    total: typeof total === 'number' ? total : result.length,
  };
}

function parsePrice(value: unknown): ListingPrice | undefined {
  if (!isRecord(value)) return undefined;
  const { amount, currency, type } = value;
  if (typeof amount !== 'number' || typeof currency !== 'string') return undefined;
  return { amount, currency, type: typeof type === 'string' ? type : '' };
}

function parseListing(value: unknown): Listing | null {
  if (!isRecord(value)) return null;
  const account = isRecord(value.account) ? value.account : null;
  if (account === null || typeof account.name !== 'string') return null;

  const online = isRecord(account.online)
    ? {
        ...(typeof account.online.league === 'string'
          ? { league: account.online.league }
          : {}),
        ...(typeof account.online.status === 'string'
          ? { status: account.online.status }
          : {}),
      }
    : undefined;

  return {
    ...(typeof value.method === 'string' ? { method: value.method } : {}),
    indexed: typeof value.indexed === 'string' ? value.indexed : '',
    price: parsePrice(value.price),
    account: {
      name: account.name,
      online,
      ...(typeof account.lastCharacterName === 'string'
        ? { lastCharacterName: account.lastCharacterName }
        : {}),
    },
    ...(typeof value.whisper === 'string' ? { whisper: value.whisper } : {}),
  };
}

// Keep only the public item fields needed to compare equipment. Drop unknown
// nested fields, markup and unbounded free text at the response boundary.
function description(value: unknown): string {
  const text = isRecord(value) ? value.description : value;
  if (typeof text !== 'string' || text.length > 512) return '';
  // PoE 2's trade2 uses rich text, e.g. [Resistances|Fire Resistance].
  return text.replace(/\[(?:[^[\]|\n]*\|)?([^[\]|\n]+)\]/g, '$1').trim();
}

// A hybrid can appear once per stat line. A merged stat can expose several
// underlying affixes. A raw line count is therefore not a free-slot count.
function occupiedGroups(item: Record<string, unknown>): [number, number] | undefined {
  const sides = [new Set<string>(), new Set<string>()] as const;
  for (const key of ['explicitMods', 'fracturedMods', 'desecratedMods', 'craftedMods']) {
    const lines = item[key];
    if (!Array.isArray(lines)) continue;
    if (lines.length > 24) return;
    for (const line of lines) {
      if (
        !isRecord(line) ||
        !Array.isArray(line.mods) ||
        !line.mods.length ||
        line.mods.length > 6
      )
        return;
      for (const mod of line.mods) {
        if (
          !isRecord(mod) ||
          typeof mod.name !== 'string' ||
          !mod.name ||
          mod.name.length > 120 ||
          typeof mod.tier !== 'string' ||
          !/^[PS]\d{1,2}$/.test(mod.tier)
        )
          return;
        const side = sides[mod.tier[0] === 'P' ? 0 : 1];
        side.add(mod.name + '|' + mod.tier);
        if (side.size > 3) return;
      }
    }
  }
  if (sides[0].size + sides[1].size > 0) return [sides[0].size, sides[1].size];
}

function comparableFields(item: Record<string, unknown>) {
  const fields: Record<string, string[]> = {};
  const occupied = occupiedGroups(item);
  let incomplete = !!(
    item.veiled ||
    item.twiceCorrupted ||
    item.duplicated ||
    item.synthesised ||
    (item.desecrated &&
      !(Array.isArray(item.desecratedMods) && item.desecratedMods.length)) ||
    (item.fractured &&
      !(Array.isArray(item.fracturedMods) && item.fracturedMods.length)) ||
    (Array.isArray(item.scourgeMods) && item.scourgeMods.length)
  );
  for (const name of [
    'implicitMods',
    'explicitMods',
    'enchantMods',
    'desecratedMods',
    'fracturedMods',
    'craftedMods',
    'runeMods',
  ]) {
    const lines = item[name];
    if (Array.isArray(lines)) {
      fields[name] = lines.slice(0, 24).map(description).filter(Boolean);
      if (fields[name].length !== lines.length) incomplete = true;
    } else if (lines != null) incomplete = true;
  }
  if (Array.isArray(item.properties)) {
    fields.properties = item.properties.slice(0, 24).flatMap((p) => {
      if (
        !isRecord(p) ||
        typeof p.name !== 'string' ||
        !/^(?:Armour|Evasion Rating|Energy Shield|Physical Damage|Elemental Damage|Attacks per Second|Critical Hit Chance|Critical Strike Chance|Block Chance|Spirit|Quality)$/.test(
          description(p.name),
        ) ||
        !Array.isArray(p.values)
      )
        return [];
      const values = p.values
        .slice(0, 6)
        .flatMap((pair) =>
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          /^[+%., 0-9-]{1,48}$/.test(pair[0])
            ? [pair[0]]
            : [],
        );
      return values.length ? [description(p.name) + ': ' + values.join(', ')] : [];
    });
  }
  return {
    ...fields,
    ...(occupied ? { occupied } : {}),
    ...(incomplete ? { incompleteMods: true } : {}),
    ...(Array.isArray(item.sockets) && item.sockets.length <= 24
      ? { socketCount: item.sockets.length }
      : {}),
    ...(typeof item.rarity === 'string'
      ? { rarity: item.rarity }
      : typeof item.frameType === 'number' &&
          Number.isInteger(item.frameType) &&
          item.frameType >= 0 &&
          item.frameType <= 3
        ? { rarity: ['Normal', 'Magic', 'Rare', 'Unique'][item.frameType]! }
        : {}),
    ...(typeof item.mirrored === 'boolean' ? { mirrored: item.mirrored } : {}),
    ...(typeof item.sanctified === 'boolean' ? { sanctified: item.sanctified } : {}),
  };
}

export function parseFetchResponse(body: unknown): FetchResponse {
  if (!isRecord(body) || !Array.isArray(body.result)) fail('listing response');
  const results: (FetchResult | null)[] = body.result.map((entry) => {
    if (!isRecord(entry)) return null;
    const listing = parseListing(entry.listing);
    if (listing === null || typeof entry.id !== 'string') return null;
    const item = isRecord(entry.item) ? entry.item : {};
    return {
      id: entry.id,
      listing,
      item: {
        ...comparableFields(item),
        ...(typeof item.name === 'string' ? { name: item.name } : {}),
        ...(typeof item.typeLine === 'string' ? { typeLine: item.typeLine } : {}),
        ...(typeof item.baseType === 'string' ? { baseType: item.baseType } : {}),
        ...(typeof item.icon === 'string' ? { icon: item.icon } : {}),
        ...(typeof item.ilvl === 'number' ? { ilvl: item.ilvl } : {}),
        ...(typeof item.corrupted === 'boolean' ? { corrupted: item.corrupted } : {}),
        ...(typeof item.identified === 'boolean' ? { identified: item.identified } : {}),
      },
    };
  });
  return { result: results };
}
