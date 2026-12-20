import type { Game, Modifier, ModifierType } from '@vaaluation/shared-types';
import type { TradeStatEntry, TradeStatGroup } from './types';

/**
 * Maps parsed modifier text onto trade stat ids.
 *
 * The catalog stores display text with `#` placeholders ("+# to maximum
 * Life"), so a parsed modifier is normalized the same way before lookup.
 */

/** Group labels in the catalog, keyed by the modifier type we parsed. */
const GROUP_FOR_TYPE: Partial<Record<ModifierType, string>> = {
  explicit: 'Explicit',
  implicit: 'Implicit',
  crafted: 'Crafted',
  enchant: 'Enchant',
  fractured: 'Fractured',
  rune: 'Rune',
  scourge: 'Scourge',
  desecrated: 'Desecrated',
};

/**
 * Path of Exile 2 renamed some catalogue groups: rune and soul-core lines
 * ("(rune)" on the item) are listed under "Augment".
 */
const POE2_GROUP_FOR_TYPE: Partial<Record<ModifierType, string>> = {
  ...GROUP_FOR_TYPE,
  rune: 'Augment',
};

/**
 * Replaces rolled numbers with the catalog's `#` placeholder while keeping
 * any sign, because the catalog itself is written that way ("+# to maximum
 * Life", not "# to maximum Life").
 */
export function normalizeStatText(text: string): string {
  return text
    .replace(/\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Signed stats are catalogued in their positive form, so a negative roll
 * ("-5% to Fire Resistance") must also be looked up as "+#% …".
 */
function positiveForm(key: string): string | null {
  return key.includes('-#') ? key.replace(/-#/g, '+#') : null;
}

export interface StatMatch {
  readonly id: string;
  readonly text: string;
  /** Numeric values pulled from the modifier, in order. */
  readonly values: readonly number[];
  readonly option?: number;
  /** The catalogue expresses a displayed reduction as a negative increase. */
  readonly inverted?: boolean;
}

/**
 * Path of Exile 2's catalogue drops the sign the item prints: the item reads
 * "+34 to maximum Life", the catalogue "# to maximum Life".
 */
function unsignedForm(key: string): string | null {
  return /(^|\s)[+-]#/.test(key) ? key.replace(/(^|\s)[+-]#/g, '$1#') : null;
}

export class StatIndex {
  /** group label → normalized text → entry */
  private readonly byGroup = new Map<string, Map<string, TradeStatEntry[]>>();
  // PoE 2 has three identical “more Spell Damage” labels. The hashes on
  // staff listings identify the staff roll even when catalogue order changes.
  private readonly staffSpellDamage = new Map<string, TradeStatEntry>();
  /** Which game's catalogue this is; filters built from it follow the game. */
  readonly game: Game;

  constructor(groups: readonly TradeStatGroup[], options: { game?: Game } = {}) {
    this.game = options.game ?? 'poe1';
    for (const group of groups) {
      const index = new Map<string, TradeStatEntry[]>();
      for (const entry of group.entries) {
        const key = normalizeStatText(entry.text).toLowerCase();
        if (
          this.game === 'poe2' &&
          key === '#% more spell damage' &&
          entry.id.endsWith('.stat_2886964002')
        ) {
          this.staffSpellDamage.set(group.label, entry);
        }
        // Keep the first catalogue match as the general default.
        const entries = index.get(key);
        if (entries) entries.push(entry);
        else index.set(key, [entry]);
      }
      this.byGroup.set(group.label, index);
    }
  }

  /**
   * Finds the stat id for a modifier, preferring the catalog group that
   * matches the modifier's type and falling back to Explicit.
   *
   * `local` selects between the two forms the catalogue keeps for defences
   * and weapon stats. The game prints both identically — a boot's line reads
   * "33% increased Energy Shield" whether it is the boot's own energy shield
   * or a jewel's global bonus — but the trade site separates them, suffixing
   * the item's own with "(Local)". Without this the boot's line matched
   * nothing at all and was dropped from the panel, while "increased Evasion
   * Rating" silently matched the global stat and searched for the wrong
   * thing.
   */
  match(
    modifier: Modifier,
    options: { local?: boolean; staff?: boolean } = {},
  ): StatMatch | null {
    const text = modifier.text.replace(
      /^1 Added Passive Skill is a Jewel Socket$/,
      '1 Added Passive Skills are Jewel Sockets',
    );
    const key = normalizeStatText(text);
    const values = extractValues(modifier.text);

    const poe2 = this.game === 'poe2';
    const preferred = (poe2 ? POE2_GROUP_FOR_TYPE : GROUP_FOR_TYPE)[modifier.type];
    const clusterEnchant =
      /^(?:Adds \d+ Passive Skills|\d+ Added Passive Skills? (?:is a Jewel Socket|are Jewel Sockets)|Added Small Passive Skills grant:)/.test(
        modifier.text,
      );
    const candidates = [
      clusterEnchant ? 'Enchant' : preferred,
      'Explicit',
      'Pseudo',
    ].filter((label): label is string => label !== undefined);

    const plain = [key, positiveForm(key), poe2 ? unsignedForm(key) : null].filter(
      (candidate): candidate is string => candidate !== null,
    );
    if (poe2) {
      for (const candidate of [...plain]) {
        if (/ to Level of all Fire Spells$/i.test(candidate))
          plain.push(candidate.replace(/Fire Spells$/i, 'Fire Spell Skills'));
      }
    }
    // Tablet tooltips omit the trade-only Gold Piles qualifier. Prefer a
    // literal match if a future catalogue supplies one.
    if (poe2 && /^#% increased Gold found in (?:Map|this Area)$/i.test(key)) {
      plain.push(key + ' (Gold Piles)');
    }
    // Rolled tablet counts can correspond to a presence-only trade stat.
    // Keep numeric templates first so a supported minimum takes precedence.
    if (poe2 && /^(?:Map|Area) contains # additional Rare Chests?$/i.test(key)) {
      plain.push(key.replace(/# additional Rare Chests?$/i, 'an additional Rare Chest'));
    }
    const tribute =
      poe2 &&
      /^(?:Rerolling|Deferring) Favours at Ritual Altars in (?:Map|Area) costs #% reduced Tribute$/i.test(
        key,
      )
        ? key.replace(/reduced Tribute$/i, 'increased Tribute')
        : null;
    if (tribute) plain.push(tribute);
    const keys =
      options.local === true
        ? [...plain.map((candidate) => `${candidate} (Local)`), ...plain]
        : plain;

    for (const label of candidates) {
      const group = this.byGroup.get(label);
      if (group === undefined) continue;
      for (const candidate of keys) {
        const normalized = candidate.toLowerCase();
        const staffRoll =
          options.staff && normalized === '#% more spell damage'
            ? this.staffSpellDamage.get(label)
            : undefined;
        const entries = staffRoll ? [staffRoll] : group.get(normalized);
        if (!entries) continue;
        for (const entry of entries) {
          // Literal numbers distinguish otherwise identical templates. Only
          // placeholders are trade bounds, even when a fixed number comes first.
          const slots = entry.text.match(/#|[+-]?\d+(?:\.\d+)?/g) ?? [];
          if (slots.some((slot, i) => slot !== '#' && Number(slot) !== values[i]))
            continue;
          // The catalogue encodes enum choices as "stat_id|option". They
          // are identities, not numerical minimums (e.g. minion life = 30).
          const option = /^(.*)\|(\d+)$/.exec(entry.id);
          return {
            id: option?.[1] ?? entry.id,
            text: entry.text,
            ...(candidate === tribute ? { inverted: true } : {}),
            values: values.filter((_, i) => slots[i] === '#'),
            ...(option ? { option: Number(option[2]) } : {}),
          };
        }
      }
    }
    return null;
  }
}

export function extractValues(text: string): number[] {
  return (text.match(/[+-]?\d+(?:\.\d+)?/g) ?? []).map(Number);
}
