import { knownTradeCategory, tradeCategory } from './category';
import type { ItemProperties, Modifier, ParsedItem } from '@vaaluation/shared-types';
import { isModifierReminder } from '@vaaluation/item-parser';
import type { StatFilter, TradeQuery } from './types';
import { TradeError } from './types';
import type { StatIndex } from './stats';
import type { BaseTypeIndex } from './baseTypes';
import type { Game, ListingStatus } from '@vaaluation/shared-types';
import { defaultListingStatus } from '@vaaluation/shared-types';
import { gameProfile } from './game';

/**
 * Builds a trade query from a parsed item.
 *
 * Nothing here contacts the network — the caller shows the resulting filters
 * to the user before anything is sent.
 */

/**
 * Trade-site filters that search an item's printed totals rather than the
 * rolls behind them. Keys are the API's own; every one was verified against
 * the live search before being listed here.
 */
export type PropertyFilterId =
  | 'ar'
  | 'ev'
  | 'es'
  | 'ward'
  | 'block'
  | 'spirit'
  | 'total_augment_sockets'
  | 'pdps'
  | 'edps'
  | 'dps'
  | 'aps'
  | 'crit'
  | 'map_packsize'
  | 'map_iiq'
  | 'map_iir'
  | 'map_revives'
  | 'map_bonus'
  | 'map_magic_monsters'
  | 'map_rare_monsters';

export interface SelectableFilter {
  /** Stable key for UI selection. */
  readonly key: string;
  readonly combinedKeys?: readonly string[];
  readonly tooltip?: string;
  /**
   * Which search this row drives: a modifier on the item, or one of the
   * item's own totals under the trade site's Armour and Weapon filters.
   */
  readonly kind: 'stat' | 'property';
  /** Set for `kind: 'property'`; the API's filter key. */
  readonly property?: PropertyFilterId;
  readonly statId: string;
  /** Human-readable text as shown on the item. */
  readonly label: string;
  readonly selected: boolean;
  readonly value: number | null;
  readonly min: number | null;
  readonly max: number | null;
  /** A categorical catalogue choice, never a rolled numeric value. */
  readonly option?: number;
  /** Passive/socket counts must match exactly, including after edits. */
  readonly exact?: boolean;
  /** Preserve checked rolls and identity filters during automatic retries. */
  readonly relaxable?: boolean;
  /**
   * How strongly this modifier argued for being searched on. Carried through
   * so a search that finds nothing can give up its weakest filter first.
   */
  readonly weight: number;
}

/**
 * Rares roll many modifiers and searching all of them returns nothing, so
 * only a small, high-signal set is preselected. The user adjusts from there.
 *
 * Each rule carries a weight because ranking, not matching, is what decides
 * the selection: an earlier version took the first three modifiers that
 * matched any pattern, so a wand's "+1 to Level of all Lightning Spell Skill
 * Gems" — the line the item is actually worth anything for — lost its place
 * to whatever happened to be printed above it.
 */
interface PreselectRule {
  readonly pattern: RegExp;
  readonly weight: number;
}

const PRESELECT_RULES: readonly PreselectRule[] = [
  // A gem level is worth more than the rest of an item put together.
  { pattern: /to Level of all .*Skill Gems/i, weight: 100 },
  { pattern: /to maximum Life/i, weight: 90 },
  { pattern: /increased Physical Damage/i, weight: 82 },
  { pattern: /increased Spell Damage/i, weight: 80 },
  { pattern: /increased Elemental Damage with Attack Skills/i, weight: 78 },
  { pattern: /to maximum Energy Shield/i, weight: 74 },
  { pattern: /Critical Strike Multiplier/i, weight: 66 },
  { pattern: /increased Attack Speed/i, weight: 62 },
  { pattern: /increased Cast Speed/i, weight: 62 },
  { pattern: /increased Movement Speed/i, weight: 60 },
  { pattern: /Adds \d+ to \d+ .*Damage/i, weight: 52 },
  // One line covering three resistances beats one covering a single one.
  { pattern: /to all Elemental Resistances/i, weight: 50 },
  { pattern: /to Chaos Resistance/i, weight: 44 },
  { pattern: /to (Fire|Cold|Lightning) Resistance/i, weight: 40 },
  { pattern: /increased Critical Strike Chance/i, weight: 34 },
  // Path of Exile 2 wording for the same families.
  { pattern: /to Level of all .*Skills$/i, weight: 100 },
  { pattern: /to Spirit$/i, weight: 70 },
  { pattern: /Critical Damage Bonus/i, weight: 66 },
  { pattern: /increased Critical Hit Chance/i, weight: 34 },
  { pattern: /increased Elemental Damage/i, weight: 32 },
  { pattern: /to maximum Mana/i, weight: 24 },
];

const MAX_PRESELECTED = 3;

/**
 * Item classes that never carry the item's own defences or weapon stats, so
 * their modifiers are the global forms. Inverted deliberately: the list of
 * things that do carry local stats is every armour piece and every weapon
 * type, which is long and grows with the game.
 */
const GLOBAL_ONLY_CLASSES = new Set([
  'rings',
  'amulets',
  'belts',
  'jewels',
  'abyss jewels',
  'cluster jewels',
  'life flasks',
  'mana flasks',
  'hybrid flasks',
  'utility flasks',
  'charms',
  'tinctures',
  // Path of Exile 2
  'relics',
  'tablet',
  'tablets',
]);

/**
 * The item's totals, in the order a player reads them off the tooltip. Only
 * those the item actually prints become rows.
 */
const PROPERTY_ROWS: ReadonlyArray<{
  id: PropertyFilterId;
  label: string;
  read: (properties: ItemProperties, sockets?: number) => number | undefined;
}> = [
  { id: 'ar', label: 'Armour', read: (p) => p.armour },
  { id: 'ev', label: 'Evasion Rating', read: (p) => p.evasion },
  { id: 'es', label: 'Energy Shield', read: (p) => p.energyShield },
  { id: 'ward', label: 'Ward', read: (p) => p.ward },
  { id: 'spirit', label: 'Spirit', read: (p) => p.spirit },
  {
    id: 'total_augment_sockets',
    label: 'Total Augment Sockets',
    read: (_, sockets) => sockets,
  },
  { id: 'block', label: 'Chance to Block', read: (p) => p.block },
  { id: 'pdps', label: 'Physical DPS', read: (p) => p.physicalDps },
  { id: 'edps', label: 'Elemental DPS', read: (p) => p.elementalDps },
  { id: 'dps', label: 'Total DPS', read: (p) => p.totalDps },
  { id: 'aps', label: 'Attacks per Second', read: (p) => p.attacksPerSecond },
  { id: 'crit', label: 'Critical Strike Chance', read: (p) => p.criticalChance },
];

/** Labels Path of Exile 2 prints differently for the same totals. */
const POE2_PROPERTY_LABELS: Partial<Record<PropertyFilterId, string>> = {
  ward: 'Runic Ward',
  crit: 'Critical Hit Chance',
};

// Map totals are printed separately from the individual modifiers.
// The same trade key can mean a different thing in each game.
const MAP_TOTALS: Record<Game, Record<string, PropertyFilterId>> = {
  poe1: {
    'Monster Pack Size': 'map_packsize',
    'Item Quantity': 'map_iiq',
    'Item Rarity': 'map_iir',
    'Atlas Drops': 'map_bonus',
  },
  poe2: {
    'Monster Pack Size': 'map_packsize',
    'Item Rarity': 'map_iir',
    'Revives Available': 'map_revives',
    'Waystone Drop Chance': 'map_bonus',
    'Monster Effectiveness': 'map_magic_monsters',
    'Monster Rarity': 'map_rare_monsters',
  },
};

function mapTotals(
  item: Extract<ParsedItem, { kind: 'map' }>,
  game: Game,
): SelectableFilter[] {
  const rows = new Map<PropertyFilterId, SelectableFilter>();
  for (const line of item.unknownProperties) {
    const match = /^([^:]+):\s*\+?(\d+)(%?)(?:\s+\(augmented\))?$/i.exec(line);
    if (!match) continue;
    const label = match[1]!;
    const property = MAP_TOTALS[game][label];
    const value = Number(match[2]);
    if (typeof property !== 'string' || !Number.isSafeInteger(value) || value <= 0)
      continue;
    rows.set(property, {
      key: 'property:' + property,
      kind: 'property',
      property,
      statId: '',
      label: label + (match[3] ? ' (%)' : ''),
      selected: true,
      value,
      min: value,
      max: null,
      weight: 0,
      relaxable: false,
    });
  }
  return [...rows.values()];
}

// These totals describe the finished weapon or defence. Keep their floors
// through automatic retries and let the player change them explicitly.
const DEFAULT_TOTALS = new Set<PropertyFilterId>([
  'pdps',
  'edps',
  'dps',
  'ar',
  'ev',
  'es',
  'ward',
  'block',
  'spirit',
  'total_augment_sockets',
]);

function propertyFilters(item: ParsedItem, game: Game): SelectableFilter[] {
  if (item.kind === 'map') return mapTotals(item, game);
  if (item.kind !== 'equipment') return [];
  const properties = item.properties ?? {};
  return PROPERTY_ROWS.flatMap((row) => {
    if (game !== 'poe2' && (row.id === 'spirit' || row.id === 'total_augment_sockets'))
      return [];
    const value = row.read(properties, item.sockets?.total);
    if (value === undefined || value <= 0) return [];
    return [
      {
        key: `property:${row.id}`,
        kind: 'property' as const,
        property: row.id,
        statId: '',
        label: (game === 'poe2' ? POE2_PROPERTY_LABELS[row.id] : undefined) ?? row.label,
        selected: DEFAULT_TOTALS.has(row.id),
        relaxable: false,
        value,
        min: value,
        max: null,
        weight: 0,
      },
    ];
  });
}

/** Whether this item's modifiers should resolve to the "(Local)" stats. */
function usesLocalStats(item: ParsedItem): boolean {
  if (item.kind !== 'equipment') return false;
  return !GLOBAL_ONLY_CLASSES.has(item.itemClass.trim().toLowerCase());
}

/** How strongly a modifier argues for being searched on. Zero means never. */
function preselectWeight(modifier: Modifier): number {
  let best = 0;
  for (const rule of PRESELECT_RULES) {
    if (rule.weight > best && rule.pattern.test(modifier.text)) best = rule.weight;
  }
  return best;
}

/**
 * Select rolled unique stats and map modifiers before ranking ordinary gear.
 */
export function buildFilters(
  item: ParsedItem,
  stats: StatIndex,
  options: { game?: Game } = {},
): SelectableFilter[] {
  const game = options.game ?? stats.game;
  if (item.kind !== 'equipment' && item.kind !== 'map' && item.kind !== 'catalogue')
    return [];

  const catalogueItem = item.kind === 'catalogue';
  const isMap = item.kind === 'map';
  const unique = !catalogueItem && item.rarity === 'unique';
  const normalItem = item.kind === 'equipment' && item.rarity === 'normal';
  const implicitCatalogue =
    (catalogueItem || normalItem) && /^Viscera$/i.test(item.itemClass);
  const preselectAllowed =
    !catalogueItem && (item.rarity === 'rare' || item.rarity === 'magic');
  const local = usesLocalStats(item);
  const staff =
    game === 'poe2' &&
    item.kind === 'equipment' &&
    /^(?:staves|staffs?)$/i.test(item.itemClass.trim());
  const cluster =
    item.kind === 'equipment' &&
    item.rarity !== 'unique' &&
    /(?:^|\s)(?:Small|Medium|Large) Cluster Jewel(?:\s|$)/.test(item.baseType);
  if (cluster && item.modifiers.length === 0) {
    throw new TradeError(
      'not_searchable',
      'No cluster-jewel modifiers were recognized. Copy the item again or check it on the trade site.',
    );
  }

  const candidates: {
    key: string;
    statId: string;
    attackSpeed: boolean;
    label: string;
    value: number | null;
    weight: number;
    option?: number;
    exact?: boolean;
  }[] = [];

  item.modifiers.forEach((modifier, index) => {
    // Also protect callers passing a previously parsed item to the matcher.
    if (isModifierReminder(modifier.text)) return;
    // Attack speed modifies the item's own attack rate only on weapons.
    // Gloves can have local defences and a global attack speed roll together.
    const attackSpeed =
      item.kind === 'equipment' &&
      /^\d+(?:\.\d+)?% increased Attack Speed$/i.test(modifier.text);
    const localRoll = attackSpeed
      ? (knownTradeCategory(game, item.itemClass, item.baseType)?.startsWith('weapon.') ??
        item.properties?.attacksPerSecond !== undefined)
      : local;
    const match = stats.match(
      implicitCatalogue && modifier.type === 'explicit' && !modifier.annotation
        ? { ...modifier, type: 'implicit' }
        : modifier,
      { local: localRoll, staff },
    );
    if (match === null) {
      if (catalogueItem) {
        throw new TradeError(
          'not_searchable',
          `This item's modifier is not supported yet: “${modifier.text}”. Check this item on the trade site.`,
        );
      }
      if (cluster)
        throw new TradeError(
          'not_searchable',
          `This cluster-jewel modifier is not supported yet: “${modifier.text}”. Check this item on the trade site.`,
        );
      return;
    }
    candidates.push({
      key: `${index}:${match.id}`,
      statId: match.id,
      attackSpeed,
      label: modifier.text,
      value: match.values[0] ?? null,
      // PoE 2 runes and soul cores are socketed by the player and can be
      // swapped at will, so they never argue for a search on their own.
      weight:
        preselectAllowed && !(game === 'poe2' && modifier.type === 'rune')
          ? preselectWeight(modifier)
          : 0,
      ...(match.option !== undefined ? { option: match.option } : {}),
      ...(cluster &&
      /^(?:Adds \d+ Passive Skills|\d+ Added Passive Skills? (?:is a Jewel Socket|are Jewel Sockets))$/.test(
        modifier.text,
      )
        ? { exact: true }
        : {}),
    });
  });

  // Rank first, then pick: the strongest few modifiers get searched on
  // regardless of where they sit on the item.
  const chosen = new Set(
    [...candidates]
      .filter((candidate) => candidate.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, MAX_PRESELECTED)
      .map((candidate) => candidate.key),
  );

  // The item's own totals come first, matching the tooltip: the game prints
  // armour and energy shield above the modifiers that produced them.
  return [
    ...propertyFilters(item, game),
    ...candidates.map((candidate) => {
      const selected =
        catalogueItem ||
        normalItem ||
        isMap ||
        (unique && candidate.value !== null) ||
        (cluster ? preselectAllowed : chosen.has(candidate.key));
      return {
        key: candidate.key,
        statId: candidate.statId,
        label: candidate.label,
        selected,
        value: candidate.value,
        // Default to "at least what this item rolled", the usual intent.
        min: selected && candidate.value !== null ? candidate.value : null,
        max: candidate.exact ? candidate.value : null,
        ...(candidate.option !== undefined ? { option: candidate.option } : {}),
        ...(candidate.exact ? { exact: true } : {}),
        ...(candidate.attackSpeed ||
        isMap ||
        unique ||
        cluster ||
        catalogueItem ||
        normalItem
          ? { relaxable: false }
          : {}),
        weight: candidate.weight,
        kind: 'stat' as const,
      };
    }),
  ];
}

export interface QueryOptions {
  readonly onlineOnly?: boolean;
  /**
   * Which sellers to count: Instant Buyout, In Person, or both. Defaults to
   * the game's default; `onlineOnly: false` (any status) takes precedence.
   */
  readonly status?: ListingStatus;
  /**
   * Catalog of searchable base types. Magic items carry affixes in their name
   * ("Nitrate Greater Mana Flask"), which the API rejects, so the base is
   * resolved through this index when available.
   */
  readonly baseTypes?: BaseTypeIndex | undefined;
  /** Which trade site the query is for. Defaults to Path of Exile 1. */
  readonly game?: Game;
}

/**
 * Picks the value to send as `type`. Falls back to the parsed base type when
 * no catalog is loaded, and throws when the catalog is loaded but recognizes
 * nothing — better a clear message than an HTTP 400 from the API.
 */
function resolveType(rawType: string, { baseTypes, game }: QueryOptions): string {
  if (baseTypes === undefined) return rawType;
  const resolved = baseTypes.resolve(rawType);
  if (resolved !== null) return resolved;
  throw new TradeError(
    'not_searchable',
    `"${rawType}" is not a base type in ${game === 'poe2' ? 'PoE 2' : 'PoE 1'}. Check the game selector and try again.`,
  );
}

/**
 * Exact catalogue identity, or a term search for a tiered name GGG's static
 * catalogue omits. Anything else is refused rather than priced as another item.
 */
function catalogueIdentity(
  name: string,
  baseTypes: BaseTypeIndex | undefined,
): { type: string; name?: string } | { term: string } {
  const identity = baseTypes?.identity(name);
  if (identity) return identity;
  const tiered = baseTypes?.tieredName(name);
  if (tiered) return { term: tiered };
  throw new TradeError(
    'not_searchable',
    `“${name}” is not an exact item name in the trade catalogue. Copy the complete item again.`,
  );
}

/**
 * Assembles the request body. Throws `not_searchable` for item kinds the
 * trade search cannot express, rather than sending a query that silently
 * matches nothing.
 */
export function buildQuery(
  item: ParsedItem,
  filters: readonly SelectableFilter[],
  options: QueryOptions = {},
): TradeQuery {
  const baseTypes = options.baseTypes;
  const onlineOnly = options.onlineOnly ?? true;
  const replaced = new Set(
    filters
      .filter((filter) => filter.selected)
      .flatMap((filter) => filter.combinedKeys ?? []),
  );
  const stats: StatFilter[] = filters
    .filter(
      (filter) =>
        filter.selected && !replaced.has(filter.key) && filter.kind !== 'property',
    )
    .map((filter) => {
      const value: { min?: number; max?: number; option?: number } = {};
      if (filter.option !== undefined) value.option = filter.option;
      if (filter.min !== null) value.min = filter.min;
      if (filter.max !== null) value.max = filter.max;
      return Object.keys(value).length > 0
        ? { id: filter.statId, value }
        : { id: filter.statId };
    });

  const base = {
    status: {
      option: onlineOnly
        ? (options.status ?? defaultListingStatus(options.game ?? 'poe1'))
        : ('any' as const),
    },
    stats: [{ type: 'and' as const, filters: stats }],
    ...propertyQuery(filters, options.game ?? 'poe1', item),
  };

  switch (item.kind) {
    case 'catalogue':
      return {
        query: { ...base, ...catalogueIdentity(item.name, baseTypes) },
        sort: { price: 'asc' },
      };
    case 'currency':
    case 'divinationCard':
      return { query: { ...base, type: item.name }, sort: { price: 'asc' } };

    case 'gem':
      return { query: { ...base, type: item.name }, sort: { price: 'asc' } };

    case 'map':
    case 'equipment': {
      const map = item.kind === 'map';
      const unique = item.rarity === 'unique';
      const comparisonFilters =
        map || unique
          ? {
              ...base.filters,
              misc_filters: {
                filters: {
                  corrupted: { option: String(item.corrupted) },
                  ...(item.twiceCorrupted ? { twice_corrupted: { option: 'true' } } : {}),
                },
              },
            }
          : base.filters;
      if (unique) {
        // The trade site's picker needs the catalogue name/base pair to
        // display the unique. Never guess a base for an alternate variant.
        const identity = baseTypes?.identity(item.name);
        return {
          query: {
            ...base,
            ...(item.identified
              ? identity?.name && identity.type === item.baseType
                ? identity
                : { name: item.name }
              : { type: resolveType(item.baseType, options) }),
            filters: {
              ...comparisonFilters,
              type_filters: { filters: { rarity: { option: 'unique' } } },
            },
          },
          sort: { price: 'asc' },
        };
      }
      // Viscera names are whole identities: "Greater Smuggler's Hand" must
      // never shrink to the different, cheaper "Smuggler's Hand".
      if (item.rarity === 'normal' && /^Viscera$/i.test(item.itemClass))
        return {
          query: { ...base, ...catalogueIdentity(item.baseType, baseTypes) },
          sort: { price: 'asc' },
        };
      // Validate the game when we have a catalogue, without restricting
      // comparable gear to the same base in the request or trade website.
      const resolved = resolveType(item.baseType, options);
      const category = tradeCategory(options.game ?? 'poe1', item.itemClass, resolved);
      return {
        query: {
          ...base,
          filters: {
            ...comparisonFilters,
            type_filters: {
              filters: {
                category: { option: category },
                rarity: { option: map ? item.rarity : 'nonunique' },
              },
            },
          },
        },
        sort: { price: 'asc' },
      };
    }

    default: {
      const exhaustive: never = item;
      throw new TradeError(
        'not_searchable',
        `Cannot build a trade search for this item (${JSON.stringify(exhaustive)}).`,
      );
    }
  }
}

/**
 * Loosens the search by one step, weakest modifier first.
 *
 * A rare or magic item searched on three exact rolls routinely matches
 * nothing — the item is one of a kind, which is the point of it. Rather than
 * report no listings and leave the player to guess which checkbox to clear,
 * the search relaxes itself and asks again.
 *
 * A bound is given up before the filter that carries it: "some fire
 * resistance" still describes the item, while dropping the modifier outright
 * stops describing it at all. Only once a filter has no bound left does it
 * come off, so the search degrades toward a looser description of the same
 * item rather than collapsing to the bare base type. Returns `null` when
 * nothing is left to relax.
 */
export function relaxWeakest(
  filters: readonly SelectableFilter[],
): SelectableFilter[] | null {
  const bounded = filters.filter(
    (filter) =>
      filter.selected &&
      filter.relaxable !== false &&
      (filter.min !== null || filter.max !== null),
  );
  const pool =
    bounded.length > 0
      ? bounded
      : filters.filter((f) => f.selected && f.relaxable !== false);
  if (pool.length === 0) return null;

  let weakest = pool[0] as SelectableFilter;
  for (const filter of pool) {
    if (filter.weight < weakest.weight) weakest = filter;
  }

  const target = weakest;
  const dropBound = bounded.length > 0;
  return filters.map((filter) =>
    filter.key === target.key
      ? dropBound
        ? { ...filter, min: null, max: null }
        : { ...filter, selected: false }
      : filter,
  );
}

/**
 * The filter groups a query needs for item totals, if any: `armour_filters`
 * and `weapon_filters` on PoE 1, `equipment_filters` on PoE 2, and
 * `map_filters` for tier and map totals on both.
 */
function propertyQuery(
  filters: readonly SelectableFilter[],
  game: Game,
  item: ParsedItem,
): {
  filters?: Record<string, unknown>;
} {
  const profile = gameProfile(game);
  const armour: Record<string, { min?: number; max?: number }> = {};
  const weapon: Record<string, { min?: number; max?: number }> = {};

  const map: Record<string, { min?: number; max?: number }> = {};
  if (item.kind === 'map') {
    // The catalogue may reduce "Map (Tier 16)" to "Map".
    const printed = /\(Tier (\d+)\)/i.exec(item.baseType);
    const tier = item.mapTier ?? (printed ? Number(printed[1]) : undefined);
    if (tier !== undefined && Number.isSafeInteger(tier) && tier > 0)
      map.map_tier = { min: tier, max: tier };
    else if (item.rarity !== 'unique')
      throw new TradeError(
        'not_searchable',
        'Missing map or waystone tier. Copy the complete item again.',
      );
  }
  for (const filter of filters) {
    if (!filter.selected || filter.kind !== 'property' || filter.property === undefined) {
      continue;
    }
    if (
      game !== 'poe2' &&
      (filter.property === 'spirit' || filter.property === 'total_augment_sockets')
    )
      continue;
    const bound: { min?: number; max?: number } = {};
    if (filter.min !== null) bound.min = filter.min;
    if (filter.max !== null) bound.max = filter.max;
    if (Object.keys(bound).length === 0) continue;

    const group = filter.property.startsWith('map_')
      ? map
      : ARMOUR_PROPERTIES.has(filter.property)
        ? armour
        : weapon;
    group[filter.property] = bound;
  }

  const groups: Record<string, { filters: Record<string, unknown> }> = {};
  const add = (group: string, values: Record<string, unknown>) => {
    if (Object.keys(values).length === 0) return;
    groups[group] = { filters: { ...groups[group]?.filters, ...values } };
  };
  add('map_filters', map);
  add(profile.armourFilterGroup, armour);
  add(profile.weaponFilterGroup, weapon);
  return Object.keys(groups).length > 0 ? { filters: groups } : {};
}

const ARMOUR_PROPERTIES = new Set<PropertyFilterId>(['ar', 'ev', 'es', 'ward', 'block']);
