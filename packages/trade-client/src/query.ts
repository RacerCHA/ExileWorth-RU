import { knownTradeCategory, tradeCategory } from './category';
import type { ItemProperties, Modifier, ParsedItem } from '@vaaluation/shared-types';
import { isModifierReminder } from '@vaaluation/item-parser';
import type { StatFilter, TradeQuery } from './types';
import { TradeError } from './types';
import type { StatIndex } from './stats';
import type { BaseTypeIndex } from './baseTypes';
import type { Game, ListingStatus } from '@vaaluation/shared-types';
import { defaultListingStatus } from '@vaaluation/shared-types';
import { conditionRows, itemConditions, type FilterChoice } from './conditions';
import { gameProfile } from './game';
import { russianFilter } from './russianFilters';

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
  | 'r'
  | 'g'
  | 'b'
  | 'w'
  | 'base_defence_percentile'
  | 'ilvl_max'
  | 'quality_max'
  | 'map_packsize'
  | 'map_iir'
  | 'map_iiq'
  | 'map_bonus'
  | 'map_revives'
  | 'map_magic_monsters'
  | 'map_rare_monsters'
  | 'area_level'
  | 'unidentified_tier'
  | 'sanctum_gold'
  | 'stack_size'
  | 'ilvl'
  | 'quality'
  | 'sockets'
  | 'links'
  | 'total_augment_sockets'
  | 'gem_sockets'
  | 'gem_level'
  | 'map_tier'
  | 'spirit'
  | 'ar'
  | 'ev'
  | 'es'
  | 'ward'
  | 'block'
  | 'pdps'
  | 'edps'
  | 'dps'
  | 'aps'
  | 'crit';

export interface SelectableFilter {
  /** Stable key for UI selection. */
  readonly key: string;
  readonly choices?: readonly FilterChoice[];
  readonly choice?: string;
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
  /** Keep positive roll values in the editor and invert only at the API boundary. */
  readonly inverted?: boolean;
  /** Send both bounds for exact counts, tiers, and direction-sensitive rolls. */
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
    if (typeof property !== 'string' || !Number.isSafeInteger(value) || value < 0)
      continue;
    rows.set(property, {
      key: 'base:' + property,
      kind: 'property',
      property,
      statId: '',
      label: label + (match[3] ? ' (%)' : ''),
      selected: value > 0,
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
  'block',
  'spirit',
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
        key:
          row.id === 'total_augment_sockets'
            ? 'base:total_augment_sockets'
            : `property:${row.id}`,
        kind: 'property' as const,
        property: row.id,
        statId: '',
        label: (game === 'poe2' ? POE2_PROPERTY_LABELS[row.id] : undefined) ?? row.label,
        // In PoE 2 both Runic Ward and augment sockets are optional comparisons.
        selected: DEFAULT_TOTALS.has(row.id) || (game === 'poe1' && row.id === 'ward'),
        relaxable: false,
        value,
        min: value,
        max: null,
        weight: 0,
      },
    ];
  });
}

// Base properties stay editable but never disappear during automatic retries.
function baseFilters(item: ParsedItem, game: Game): SelectableFilter[] {
  const rows: SelectableFilter[] = [];
  function add(
    property: PropertyFilterId,
    label: string,
    value: number | undefined,
    selected = true,
    exact = false,
  ) {
    if (value === undefined || (value <= 0 && property !== 'base_defence_percentile'))
      return;
    rows.push({
      key: 'base:' + property,
      ...(property === 'base_defence_percentile' && !selected
        ? {
            tooltip:
              'The copy has no base percentile. Set your own minimum from 0 to 100.',
          }
        : {}),
      kind: 'property',
      property,
      label,
      statId: '',
      value,
      selected,
      min: value,
      max: exact ? value : null,
      exact,
      relaxable: false,
      weight: 0,
    });
  }
  if (item.kind === 'gem') {
    add('gem_level', 'Gem level', item.level, true, true);
    if (game === 'poe2') add('gem_sockets', 'Gem sockets', item.sockets?.total);
  } else if (item.kind === 'equipment' || item.kind === 'map') {
    // Crafting bases depend on item level. Rolled items usually sell for their modifiers.
    add(
      'ilvl',
      'Item level',
      item.itemLevel,
      item.kind === 'equipment' &&
        (item.rarity === 'normal' || item.rarity === 'magic' || item.fractured),
    );
    if (item.kind === 'map') {
      add(
        'map_tier',
        item.itemClass === 'Waystones' ? 'Waystone tier' : 'Map tier',
        item.mapTier ?? Number(/\(Tier (\d+)\)/i.exec(item.baseType)?.[1] ?? 0),
        true,
        true,
      );
    } else if (item.sockets) {
      const { total, maxLinks } = item.sockets;
      if (game === 'poe1') {
        add('sockets', 'Sockets', total, total >= 5);
        if (maxLinks > 1) add('links', 'Linked sockets', maxLinks, maxLinks >= 5);
      }
    }
  } else return rows;
  add('quality', 'Quality (%)', item.quality);
  if (item.kind === 'equipment' && game === 'poe1') {
    const colours = item.sockets?.groups.flatMap((group) => group.sockets) ?? [];
    for (const [id, name] of [
      ['w', 'White'],
      ['r', 'Red'],
      ['g', 'Green'],
      ['b', 'Blue'],
    ] as const) {
      const count = colours.filter((colour) => colour === id.toUpperCase()).length;
      add(id, name + ' sockets', count, id === 'w');
    }
    const p = item.properties;
    if (
      item.baseDefencePercentile !== undefined ||
      p?.armour ||
      p?.evasion ||
      p?.energyShield ||
      p?.ward
    ) {
      // An augmented defence total alone cannot determine a base percentile.
      const percentile = item.baseDefencePercentile;
      add(
        'base_defence_percentile',
        percentile === undefined
          ? 'Base percentile target (%)'
          : 'Base defence percentile',
        percentile ?? 90,
        percentile !== undefined,
      );
    }
  }
  // Optional properties are filled from the copied tooltip without narrowing
  // ordinary searches to one map roll or stack size.
  const optional: SelectableFilter[] = [];
  function extra(
    property: PropertyFilterId,
    label: string,
    value: number | undefined,
    selected = false,
  ) {
    if (value === undefined) return;
    optional.push({
      key: 'base:' + property,
      kind: 'property',
      property,
      label,
      statId: '',
      value,
      selected,
      min: value,
      max: null,
      exact: false,
      relaxable: false,
      weight: 0,
    });
  }
  const properties = new Map<string, number>();
  for (const line of (item.normalizedText ?? item.rawText)?.split(/\r?\n/) ?? []) {
    const match = /^([A-Za-z ]+):\s*\+?(\d+)/.exec(line.trim());
    if (match) properties.set(match[1]!.toLowerCase(), Number(match[2]));
  }
  if (item.kind !== 'gem') {
    extra('ilvl_max', 'Item level maximum', item.itemLevel);
    const tier = properties.get('unidentified tier');
    if (!item.identified || tier !== undefined)
      extra(
        'unidentified_tier',
        'Unidentified tier',
        tier ?? 1,
        tier !== undefined && !item.identified,
      );
  }
  if (!item.quality) extra('quality', 'Quality minimum (%)', 20);
  extra('quality_max', 'Quality maximum (%)', item.quality || 20);
  extra('stack_size', 'Stack size', item.stackSize?.current);
  extra('area_level', 'Area level', properties.get('area level'));
  if (game === 'poe2')
    extra(
      'sanctum_gold',
      'Barya sacred water',
      properties.get('sacred water') ?? properties.get('barya sacred water'),
    );
  return [...rows, ...conditionRows(item, game), ...optional];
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

// Prefer high rolls within a known range. With a plain copy, prioritise
// explicit, single-valued bonuses over implicits and fixed effect text.
function directionSensitive(text: string, value: number): boolean {
  return (
    value < 0 ||
    /\b(?:reduced|less|damage taken|lose|loses|cost of|increased .*cost|increased .*taken)\b/i.test(
      text,
    )
  );
}

function uniqueWeight(mod: Modifier, values: readonly number[]): number {
  if (!['explicit', 'implicit', 'desecrated'].includes(mod.type) || values.length !== 1)
    return 0;
  const value = values[0]!;
  if (directionSensitive(mod.text, value)) {
    // A higher number can be worse. Only auto-match a known variable roll,
    // and use equality instead of treating it as a minimum.
    return mod.range && mod.range.min !== mod.range.max ? 150 : 0;
  }
  if (value === 0 || /(?:per \d|for \d+ seconds)/i.test(mod.text)) return 0;
  const priority =
    preselectWeight(mod) ||
    (/to (?:all Attributes|Dexterity|Strength|Intelligence)|rarity of items|quantity of items/i.test(
      mod.text,
    )
      ? 85
      : 1);
  const bonus = mod.type === 'implicit' ? 0 : 100;
  if (!mod.range) return priority + bonus;
  const { min, max } = mod.range;
  if (max <= min) return 0;
  return (
    200 + 300 * Math.max(0, Math.min(1, (value - min) / (max - min))) + priority + bonus
  );
}

/** Turns an item's modifiers into editable trade filters. */
export function buildFilters(
  item: ParsedItem,
  stats: StatIndex,
  options: { game?: Game } = {},
): SelectableFilter[] {
  const game = options.game ?? stats.game;
  const rows = itemFilters(item, stats, game);
  return item.language === 'ru' ? rows.map(russianFilter) : rows;
}

function itemFilters(item: ParsedItem, stats: StatIndex, game: Game): SelectableFilter[] {
  if (item.kind === 'gem') return baseFilters(item, game);
  if (item.kind !== 'equipment' && item.kind !== 'map' && item.kind !== 'catalogue')
    return [];

  const unique = item.kind === 'equipment' && item.rarity === 'unique' && item.identified;
  const catalogueItem = item.kind === 'catalogue';
  const isMap = item.kind === 'map';

  const normalItem = item.kind === 'equipment' && item.rarity === 'normal';
  const implicitCatalogue =
    (catalogueItem || normalItem) && /^Viscera$/i.test(item.itemClass);
  const preselectAllowed =
    !catalogueItem && (item.rarity === 'rare' || item.rarity === 'magic');
  // Like maps, tablets are priced by the combination of rolls. Keep those
  // filters intact until the player chooses to broaden the search.
  const tablet =
    game === 'poe2' &&
    item.kind === 'equipment' &&
    preselectAllowed &&
    knownTradeCategory(game, item.itemClass, item.baseType) === 'map.tablet';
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
    inverted?: boolean;
    attackSpeed: boolean;
    label: string;
    value: number | null;
    weight: number;
    option?: number;
    exact?: boolean;
    tooltip?: string;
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
      ...(match.inverted ? { inverted: true } : {}),
      attackSpeed,
      label: modifier.displayText ?? modifier.text,
      value: match.values[0] ?? null,
      ...(match.values.length === 0 &&
      /^(?:Map|Area) contains \d+ additional /i.test(modifier.text)
        ? { tooltip: 'Trade checks for this modifier without a minimum count.' }
        : {}),
      ...(unique && modifier.range
        ? { tooltip: 'Roll range ' + modifier.range.min + '–' + modifier.range.max }
        : {}),
      // PoE 2 runes and soul cores are socketed by the player and can be
      // swapped at will, so they never argue for a search on their own.
      weight:
        unique && match.option === undefined
          ? uniqueWeight(modifier, match.values)
          : preselectAllowed && !(game === 'poe2' && modifier.type === 'rune')
            ? preselectWeight(modifier)
            : 0,
      ...(match.option !== undefined ? { option: match.option } : {}),
      ...(unique &&
      match.values.length === 1 &&
      directionSensitive(modifier.text, match.values[0]!)
        ? { exact: true }
        : {}),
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
        tablet ||
        (unique &&
          !item.modifiers.some((mod) => mod.range) &&
          candidate.value !== null) ||
        (cluster ? preselectAllowed : chosen.has(candidate.key));
      return {
        key: candidate.key,
        statId: candidate.statId,
        ...(candidate.inverted ? { inverted: true } : {}),
        label: candidate.label,
        selected,
        value: candidate.value,
        // Default to "at least what this item rolled", the usual intent.
        min: selected && candidate.value !== null ? candidate.value : null,
        max: candidate.exact ? candidate.value : null,
        ...(candidate.tooltip ? { tooltip: candidate.tooltip } : {}),
        ...(candidate.option !== undefined ? { option: candidate.option } : {}),
        ...(candidate.exact ? { exact: true } : {}),
        ...(candidate.attackSpeed ||
        isMap ||
        tablet ||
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
    ...baseFilters(item, game),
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
  if (item.language === 'ru') {
    if (options.game !== 'poe2')
      throw new TradeError(
        'not_searchable',
        'Для предметов из русского клиента выберите PoE 2.',
      );
    // Never submit an untranslated identity to the English API, or let a
    // missing unique name turn into a price for every unique of that base.
    const identities =
      'baseType' in item
        ? [item.baseType, ...(item.rarity === 'unique' ? [item.name] : [])]
        : [item.name];
    const missing = identities.find((name) => /[а-яё]/i.test(name));
    if (missing)
      throw new TradeError(
        'not_searchable',
        'Не удалось однозначно определить «' +
          missing +
          '». Проверьте предмет на сайте торговли.',
      );
    if (
      'rarity' in item &&
      item.rarity === 'rare' &&
      item.identified &&
      item.modifiers.length &&
      !filters.some((row) => row.kind === 'stat' && !row.key.startsWith('combined:')) &&
      !filters.some((row) => row.key.startsWith('property:') && row.selected)
    )
      throw new TradeError(
        'not_searchable',
        'Не удалось распознать свойства редкого предмета. Сравните его на сайте торговли.',
      );
  }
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
      // At least 22% reduced Tribute means at most -22% increased Tribute.
      if (filter.inverted) {
        if (filter.min !== null) value.max = -filter.min;
        if (filter.max !== null) value.min = -filter.max;
      } else {
        if (filter.min !== null) value.min = filter.min;
        if (filter.max !== null) value.max = filter.max;
      }
      return Object.keys(value).length > 0
        ? { id: filter.statId, value }
        : { id: filter.statId };
    });

  const game = options.game ?? 'poe1';
  const conditions = itemConditions(item, game, filters).filter(
    (row) => row.choice !== 'any',
  );
  const rarity = conditions.find((row) => row.id === 'rarity')?.choice;
  for (const { id } of conditions) {
    if (id.startsWith('pseudo.')) stats.push({ id });
  }
  const base = {
    status: {
      option: onlineOnly
        ? (options.status ?? defaultListingStatus(options.game ?? 'poe1'))
        : ('any' as const),
    },
    stats: [{ type: 'and' as const, filters: stats }],
    ...queryFilterGroups(item, filters, game, conditions, baseTypes),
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
      if (item.rarity === 'unique' && (rarity === 'unique' || rarity === 'uniquefoil')) {
        const identity = baseTypes?.identity(item.name);
        const named = item.name !== item.baseType;
        const hasBase =
          !item.identified ||
          identity?.type === item.baseType ||
          baseTypes?.isKnown(item.baseType);
        return {
          query: {
            ...base,
            ...(named ? { name: item.name } : {}),
            ...(hasBase ? { type: resolveType(item.baseType, options) } : {}),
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
      const resolved = resolveType(item.baseType, options);
      // A crafting base and every belt must match the actual type as well as rarity.
      const exactBase = matchBase(item);
      return {
        query: { ...base, ...(exactBase ? { type: resolved } : {}) },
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
 * Item state and selected totals. Totals use `armour_filters`
 * and `weapon_filters` on PoE 1, a single `equipment_filters` on PoE 2.
 */
function matchBase(item: Extract<ParsedItem, { kind: 'equipment' | 'map' }>): boolean {
  if (item.kind === 'map') return false;
  if (item.rarity === 'unique' || item.fractured || /^Belts?$/i.test(item.itemClass))
    return true;
  if (/cluster jewel|flask/i.test(item.baseType)) return false;
  return item.rarity === 'normal' || item.rarity === 'magic';
}
function queryFilterGroups(
  item: ParsedItem,
  filters: readonly SelectableFilter[],
  game: Game,
  conditions: ReturnType<typeof itemConditions>,
  baseTypes: BaseTypeIndex | undefined,
): {
  filters?: Record<string, unknown>;
} {
  const profile = gameProfile(game);
  const groups: Record<string, { filters: Record<string, unknown> }> = {};
  const add = (group: string, values: Record<string, unknown>) => {
    if (Object.keys(values).length === 0) return;
    groups[group] = { filters: { ...groups[group]?.filters, ...values } };
  };
  for (const { id, choice } of conditions) {
    if (id.startsWith('pseudo.')) continue;
    const group =
      id === 'rarity'
        ? 'type_filters'
        : id === 'ultimatum_hint'
          ? 'map_filters'
          : 'misc_filters';
    add(group, { [id]: { option: choice } });
  }
  if (
    (item.kind === 'map' || item.kind === 'equipment') &&
    !matchBase(item) &&
    item.rarity !== 'unique'
  ) {
    add('type_filters', {
      category: {
        option: tradeCategory(
          game,
          item.itemClass,
          resolveType(item.baseType, { game, baseTypes }),
        ),
      },
    });
  }
  if (item.kind === 'map') {
    const tier = item.mapTier ?? Number(/\(Tier (\d+)\)/i.exec(item.baseType)?.[1] ?? 0);
    if (!tier && item.rarity !== 'unique')
      throw new TradeError(
        'not_searchable',
        'Missing map or waystone tier. Copy the complete item again.',
      );
    if (tier && !filters.some((row) => row.property === 'map_tier'))
      add('map_filters', { map_tier: { min: tier, max: tier } });
  }
  const sockets: Record<string, number> = {};
  for (const filter of filters) {
    if (!filter.selected || filter.kind !== 'property' || filter.property === undefined) {
      continue;
    }
    const bound: { min?: number; max?: number } = {};
    if (filter.min !== null) bound.min = filter.min;
    if (filter.max !== null) bound.max = filter.max;
    if (Object.keys(bound).length === 0) continue;

    const property = filter.property;
    switch (property) {
      case 'ilvl_max':
      case 'quality_max':
      case 'ilvl':
      case 'quality': {
        const group = game === 'poe2' ? 'type_filters' : 'misc_filters';
        const name = property.replace(/_max$/, '');
        const previous = groups[group]?.filters[name] as
          { min?: number; max?: number } | undefined;
        const limits = {
          ...previous,
          ...(property.endsWith('_max') ? { max: bound.min } : bound),
        };
        if (
          limits.min !== undefined &&
          limits.max !== undefined &&
          limits.min > limits.max
        )
          throw new TradeError(
            'not_searchable',
            (name === 'ilvl' ? 'Item level' : 'Quality') +
              ' minimum exceeds the maximum. Lower the minimum or untick the maximum.',
          );
        add(group, { [name]: limits });
        break;
      }
      case 'map_magic_monsters':
      case 'map_rare_monsters':
      case 'map_revives':
        if (game === 'poe2') add('map_filters', { [property]: bound });
        break;
      case 'map_iiq':
        if (game === 'poe1') add('map_filters', { [property]: bound });
        break;
      case 'map_packsize':
      case 'map_bonus':
      case 'map_iir':
        add('map_filters', { [property]: bound });
        break;
      case 'area_level':
        add(game === 'poe1' ? 'map_filters' : 'misc_filters', { [property]: bound });
        break;
      case 'sanctum_gold':
        if (game === 'poe2') add('misc_filters', { [property]: bound });
        break;
      case 'unidentified_tier':
      case 'stack_size':
        add('misc_filters', { [property]: bound });
        break;
      case 'base_defence_percentile':
        if (game === 'poe1') add('armour_filters', { [property]: bound });
        break;
      case 'r':
      case 'g':
      case 'b':
      case 'w':
        if (filter.min !== null) sockets[property] = filter.min;
        break;
      case 'sockets':
        Object.assign(sockets, bound);
        break;
      case 'links':
        if (game === 'poe1') add('socket_filters', { [property]: bound });
        break;
      case 'spirit':
      case 'total_augment_sockets':
        if (game === 'poe2') add('equipment_filters', { [property]: bound });
        break;
      case 'gem_sockets':
        if (game === 'poe2') add('misc_filters', { [property]: bound });
        break;
      case 'gem_level':
        add('misc_filters', { [property]: bound });
        break;
      case 'map_tier':
        add('map_filters', { [property]: bound });
        break;
      default:
        add(
          ARMOUR_PROPERTIES.has(property)
            ? profile.armourFilterGroup
            : profile.weaponFilterGroup,
          { [property]: bound },
        );
    }
  }

  if (game === 'poe1' && Object.keys(sockets).length) add('socket_filters', { sockets });
  return Object.keys(groups).length > 0 ? { filters: groups } : {};
}

const ARMOUR_PROPERTIES = new Set<PropertyFilterId>(['ar', 'ev', 'es', 'ward', 'block']);
