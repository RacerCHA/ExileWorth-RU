import type {
  ItemProperties,
  CurrencyItem,
  CatalogueItem,
  DivinationCardItem,
  EquipmentItem,
  GemItem,
  Influence,
  ItemRarity,
  MapItem,
  Modifier,
  ModifierAnnotation,
  ModifierType,
  ParseResult,
  ParsedItem,
  Requirements,
  Sockets,
} from '@vaaluation/shared-types';
import {
  averageDamage,
  parseDecimal,
  parseInteger,
  parseKeyValue,
  parsePercent,
  parseStackSize,
  splitSections,
} from './sections';
import { isAnnotationLine, parseAnnotation, stripRanges } from './advanced';
import { separateReminders } from './reminders';
import { normalizeRussianCopy, russianItem } from './russian';
import { russianModifier } from './russianCatalogue';
import hybrids from './data/poe2-hybrids.json';

const RARITIES: Record<string, ItemRarity | 'currency' | 'gem' | 'divination'> = {
  Normal: 'normal',
  Magic: 'magic',
  Rare: 'rare',
  Unique: 'unique',
  Currency: 'currency',
  Gem: 'gem',
  'Divination Card': 'divination',
};

const INFLUENCE_LINES: Record<string, Influence> = {
  'Shaper Item': 'shaper',
  'Elder Item': 'elder',
  'Crusader Item': 'crusader',
  'Hunter Item': 'hunter',
  'Redeemer Item': 'redeemer',
  'Warlord Item': 'warlord',
  'Searing Exarch Item': 'searing-exarch',
  'Eater of Worlds Item': 'eater-of-worlds',
  'Synthesised Item': 'synthesised',
};

const MOD_SUFFIXES: ReadonlyArray<{ suffix: string; type: ModifierType }> = [
  { suffix: ' (implicit)', type: 'implicit' },
  { suffix: ' (enchant)', type: 'enchant' },
  { suffix: ' (crafted)', type: 'crafted' },
  { suffix: ' (fractured)', type: 'fractured' },
  { suffix: ' (rune)', type: 'rune' },
  { suffix: ' (scourge)', type: 'scourge' },
  { suffix: ' (desecrated)', type: 'desecrated' },
];

/** Section-level flag lines that are not modifiers. */
const FLAG_LINES = new Set([
  'Corrupted',
  'Twice Corrupted',
  'Unidentified',
  'Mirrored',
  'Split',
  'Fractured Item',
  // Path of Exile 2
  'Sanctified',
  ...Object.keys(INFLUENCE_LINES),
]);

/** Usage hints the game appends; never modifiers. */
const USAGE_PREFIXES = [
  'Нажмите ПКМ',
  'Щёлкните правой кнопкой',
  'Поместите этот предмет',
  'Поместите в',
  'Используйте этот предмет',
  'Right click',
  'Right-click',
  'Can be used',
  'Travel to this Map',
  'Place into',
  'Take this item',
  'Take this to',
  'Sell with other',
];

function isUsageSection(lines: readonly string[]): boolean {
  return lines.some((line) => USAGE_PREFIXES.some((prefix) => line.startsWith(prefix)));
}

/**
 * Advanced copies (Ctrl+Alt+C) mark rolls that cannot scale, e.g.
 * "1 Added Passive Skill is Sage — Unscalable Value". The marker is display
 * metadata, never part of the stat text the trade site matches.
 */
const UNSCALABLE = /\s+[—–-]\s*Unscalable Value$/;

function classifyModLine(line: string, annotation?: ModifierAnnotation): Modifier {
  let body = line.replace(UNSCALABLE, '');
  let type: ModifierType = annotation?.type ?? 'explicit';
  for (const { suffix, type: suffixType } of MOD_SUFFIXES) {
    if (body.endsWith(suffix)) {
      body = body.slice(0, -suffix.length).replace(UNSCALABLE, '');
      type = suffixType;
      break;
    }
  }

  const { text, range } = stripRanges(body);
  return {
    text,
    type,
    ...(annotation !== undefined ? { annotation } : {}),
    ...(range !== undefined ? { range } : {}),
  };
}

/** A cluster grant heading whose description follows on the next line. */
const CLUSTER_GRANT_HEADING = /(?:^|\n)Added Small Passive Skills (?:also )?grant:$/;

const hybridGroups = new Set(hybrids);
const maxHybridLines = Math.max(...hybrids.map((group) => group.split('\n').length - 1));

// Partial copies sometimes omit a heading. Do not copy the preceding tier
// onto unrelated rolls. Only group complete known combinations of lines.
function hybridLength(
  lines: readonly string[],
  start: number,
  annotation: ModifierAnnotation,
) {
  if (
    annotation.affix === 'unknown' ||
    !lines[start + 1] ||
    isAnnotationLine(lines[start + 1]!)
  )
    return 1;
  let key: string = annotation.affix;
  let count = 1;
  for (let i = 0; i < maxHybridLines; i++) {
    const line = lines[start + i];
    if (!line || isAnnotationLine(line)) break;
    const mod = classifyModLine(line, annotation);
    if (mod.type !== (annotation.type ?? 'explicit')) break;
    const text = /[а-яё]/i.test(mod.text) ? russianModifier(mod).text : mod.text;
    key += '\n' + text.toLowerCase().replace(/\+?\d+(?:\.\d+)?/g, '#');
    if (hybridGroups.has(key)) count = i + 1;
  }
  return count;
}

/**
 * Converts a run of free-text lines into modifiers, attaching any advanced
 * mod-description annotation to the modifier it introduces.
 */
function toModifiers(lines: readonly string[]): Modifier[] {
  const modifiers: Modifier[] = [];
  let declaredGroup: ModifierAnnotation | undefined;
  let endsAt = 0;
  for (const [index, line] of lines.entries()) {
    if (isAnnotationLine(line)) {
      declaredGroup = parseAnnotation(line) ?? undefined;
      if (declaredGroup) {
        // Preserve object identity on all clauses of a hybrid. Crafting
        // counts a shared prefix/suffix heading as one occupied slot.
        endsAt =
          declaredGroup.type && declaredGroup.affix === 'unknown'
            ? lines.length
            : index + 1 + hybridLength(lines, index + 1, declaredGroup);
        continue;
      }
    }
    const modifier = classifyModLine(line, index < endsAt ? declaredGroup : undefined);
    const previous = modifiers.at(-1);
    // "Added Small Passive Skills grant:" can be copied with its description
    // on the next line. The two lines are one modifier; the description line
    // may carry the type suffix, so the more specific type wins.
    if (previous && CLUSTER_GRANT_HEADING.test(previous.text)) {
      modifiers[modifiers.length - 1] = {
        ...previous,
        ...(previous.type === 'explicit' ? { type: modifier.type } : {}),
        ...(previous.annotation === undefined && modifier.annotation !== undefined
          ? { annotation: modifier.annotation }
          : {}),
        ...(previous.range === undefined && modifier.range !== undefined
          ? { range: modifier.range }
          : {}),
        text: `${previous.text} ${modifier.text}`,
      };
      continue;
    }
    // Some cluster passive types span two copied lines (bows, traps/mines).
    // They are one categorical trade filter, not two independent rolls.
    if (
      previous &&
      /^Added Small Passive Skills grant:/.test(previous.text) &&
      /^Added Small Passive Skills grant:/.test(modifier.text)
    ) {
      modifiers[modifiers.length - 1] = {
        ...previous,
        text: `${previous.text}\n${modifier.text}`,
      };
    } else modifiers.push(modifier);
  }

  return modifiers;
}

interface HeaderInfo {
  itemClass: string;
  rarity: string | null;
  nameLines: string[];
}

function parseHeader(header: readonly string[]): HeaderInfo | null {
  let itemClass: string | null = null;
  let rarity: string | null = null;
  const nameLines: string[] = [];

  for (const line of header) {
    const kv = parseKeyValue(line);
    if (kv?.key === 'Item Class') {
      itemClass = kv.value;
    } else if (kv?.key === 'Rarity') {
      rarity = kv.value;
    } else if (line.trim() !== '') {
      nameLines.push(line.trim());
    }
  }

  if (nameLines.length === 0) return null;
  return { itemClass: itemClass ?? 'Unknown', rarity, nameLines };
}

interface ScanState {
  itemLevel?: number | undefined;
  armour?: number | undefined;
  evasion?: number | undefined;
  energyShield?: number | undefined;
  ward?: number | undefined;
  block?: number | undefined;
  spirit?: number | undefined;
  attacksPerSecond?: number | undefined;
  criticalChance?: number | undefined;
  physicalAverage?: number | undefined;
  elementalAverage?: number | undefined;
  quality?: number | undefined;
  mapTier?: number | undefined;
  gemLevel?: number | undefined;
  stackSize?: { current: number; max: number } | undefined;
  sockets?: Sockets | undefined;
  requirements?: Requirements | undefined;
  corrupted: boolean;
  twiceCorrupted?: boolean;
  veiled?: boolean;
  desecrated?: boolean;
  baseDefencePercentile?: number;
  sanctified: boolean;
  mirrored: boolean;
  unidentified: boolean;
  fractured: boolean;
  influences: Influence[];
  modifierSections: Modifier[][];
  unknownLines: string[];
  mapProperties: string[];
}

function parseSocketsValue(value: string): Sockets {
  const groups = value
    .trim()
    .split(/\s+/)
    .filter((part) => /^[a-z](?:-[a-z])*$/i.test(part))
    .map((part) => ({ sockets: part.split('-') }));
  const total = groups.reduce((sum, group) => sum + group.sockets.length, 0);
  const maxLinks = groups.reduce((max, group) => Math.max(max, group.sockets.length), 0);
  return { groups, total, maxLinks };
}

/**
 * Path of Exile 2 prints requirements on one line:
 * "Requires: Level 52, 41 Dex, 30 (augmented) Int".
 */
function parseRequiresLine(value: string): Requirements {
  const requirements: { level?: number; str?: number; dex?: number; int?: number } = {};
  for (const part of value.split(',')) {
    const text = part.replace(/\(augmented\)|\(unmet\)/g, '').trim();
    const level = /^Level (\d+)/.exec(text);
    if (level) {
      requirements.level = Number(level[1]);
      continue;
    }
    const attribute = /^(\d+)\s+(Str|Dex|Int|Strength|Dexterity|Intelligence)\b/.exec(
      text,
    );
    if (!attribute) continue;
    const amount = Number(attribute[1]);
    const key = attribute[2]!.slice(0, 3).toLowerCase() as 'str' | 'dex' | 'int';
    requirements[key] = amount;
  }
  return requirements;
}

function parseRequirementsSection(lines: readonly string[]): Requirements {
  const requirements: { level?: number; str?: number; dex?: number; int?: number } = {};
  for (const line of lines) {
    const kv = parseKeyValue(line.trim());
    if (kv === null) continue;
    const value = parseInteger(kv.value);
    if (value === null) continue;
    if (kv.key === 'Level') requirements.level = value;
    if (kv.key === 'Str' || kv.key === 'Strength') requirements.str = value;
    if (kv.key === 'Dex' || kv.key === 'Dexterity') requirements.dex = value;
    if (kv.key === 'Int' || kv.key === 'Intelligence') requirements.int = value;
  }
  return requirements;
}

/**
 * Walks every non-header section, filling ScanState. Sections that contain
 * only free text (no key-value lines, no flags) are treated as modifier
 * sections for identified gear; anything else unrecognized is preserved.
 */
function scanSections(
  sections: readonly (readonly string[])[],
  options: { collectMapProperties: boolean; collectUnknownModifiers?: boolean },
): ScanState {
  const state: ScanState = {
    corrupted: false,
    sanctified: false,
    mirrored: false,
    unidentified: false,
    fractured: false,
    influences: [],
    modifierSections: [],
    unknownLines: [],
    mapProperties: [],
  };

  for (const section of sections) {
    const first = section[0];
    if (first !== undefined && first.trim() === 'Requirements:') {
      state.requirements = parseRequirementsSection(section.slice(1));
      continue;
    }
    // A shop's asking price is listing metadata, never part of the item.
    if (first !== undefined && /^Asking Price:/i.test(first.trim())) {
      state.unknownLines.push(...section.map((line) => line.trim()).filter(Boolean));
      continue;
    }

    let sectionHadStructure = false;
    const freeLines: string[] = [];

    // Explanatory text is copied alongside modifiers but is never a stat.
    // It is kept (as unknown text), not searched, and never mistaken for a
    // modifier the trade site does not support.
    const { modifiers: lines, reminders } = separateReminders(
      section.map((line) => line.trim()).filter((line) => line !== ''),
    );
    state.unknownLines.push(...reminders);

    for (const trimmed of lines) {
      if (/^(?:Twice|Double)[ -]Corrupted$/i.test(trimmed)) {
        state.twiceCorrupted = state.corrupted = true;
        continue;
      }
      if (
        /^(?:Veiled|Unrevealed|Desecrated)(?: (?:Prefix|Suffix|Modifier))?$/i.test(
          trimmed,
        )
      ) {
        if (/^Desecrated/i.test(trimmed)) state.desecrated = true;
        if (!/^Desecrated$/i.test(trimmed)) state.veiled = true;
        continue;
      }
      if (/^Take this item to the Well of Souls\b/i.test(trimmed)) state.veiled = true;
      if (/^\{ (?:Veiled|Unrevealed) /i.test(trimmed)) state.veiled = true;
      if (FLAG_LINES.has(trimmed)) {
        sectionHadStructure = true;
        if (trimmed === 'Corrupted') state.corrupted = true;
        else if (trimmed === 'Sanctified') state.sanctified = true;
        else if (trimmed === 'Mirrored') state.mirrored = true;
        else if (trimmed === 'Unidentified') state.unidentified = true;
        else if (trimmed === 'Fractured Item') state.fractured = true;
        else {
          const influence = INFLUENCE_LINES[trimmed];
          if (influence !== undefined) state.influences.push(influence);
        }
        continue;
      }

      // Cluster descriptions and tagged rune lines (e.g. "Bonded: …") can
      // contain colons. Reading one as a property would drop its whole section.
      if (
        trimmed.endsWith(' (rune)') ||
        /^(?:Adds \d+ Passive Skills|\d+ Added Passive Skills? |Added Small Passive Skills )/.test(
          trimmed,
        )
      ) {
        freeLines.push(trimmed);
        continue;
      }

      const kv = parseKeyValue(trimmed);
      if (kv !== null) {
        const previousStructure: boolean = sectionHadStructure;
        sectionHadStructure = true;
        switch (kv.key) {
          case 'Item Level':
            state.itemLevel = parseInteger(kv.value) ?? undefined;
            break;
          case 'Note':
            // A stash or shop price note ("~b/o 1 chaos") describes the
            // listing, not the item, so it is never searched as a modifier.
            state.unknownLines.push(trimmed);
            break;
          case 'Quality':
            state.quality = parsePercent(kv.value) ?? undefined;
            break;
          case 'Map Tier':
          case 'Waystone Tier':
            state.mapTier = parseInteger(kv.value) ?? undefined;
            break;
          case 'Requires':
            state.requirements = parseRequiresLine(kv.value);
            break;
          case 'Level':
            state.gemLevel = parseInteger(kv.value) ?? undefined;
            break;
          case 'Stack Size':
            state.stackSize = parseStackSize(kv.value) ?? undefined;
            break;
          case 'Sockets':
            state.sockets = parseSocketsValue(kv.value);
            break;
          case 'Base Percentile':
          case 'Base Defence Percentile': {
            const percentile = parseInteger(kv.value);
            if (percentile !== null && percentile <= 100)
              state.baseDefencePercentile = percentile;
            break;
          }
          case 'Armour':
            state.armour = parseInteger(kv.value) ?? undefined;
            break;
          case 'Evasion Rating':
            state.evasion = parseInteger(kv.value) ?? undefined;
            break;
          case 'Energy Shield':
            state.energyShield = parseInteger(kv.value) ?? undefined;
            break;
          case 'Spirit':
            state.spirit = parseInteger(kv.value) ?? undefined;
            break;
          case 'Runic Ward':
          case 'Ward':
            state.ward = parseInteger(kv.value) ?? undefined;
            break;
          case 'Block Chance':
          case 'Chance to Block':
            state.block = parseDecimal(kv.value) ?? undefined;
            break;
          case 'Attacks per Second':
            state.attacksPerSecond = parseDecimal(kv.value) ?? undefined;
            break;
          case 'Critical Strike Chance':
          case 'Critical Hit Chance':
            state.criticalChance = parseDecimal(kv.value) ?? undefined;
            break;
          case 'Physical Damage':
            state.physicalAverage = averageDamage(kv.value) ?? undefined;
            break;
          case 'Elemental Damage':
            state.elementalAverage = averageDamage(kv.value) ?? undefined;
            break;
          // Path of Exile 2 prints each element on its own line; the trade
          // site's elemental DPS is their sum.
          case 'Fire Damage':
          case 'Cold Damage':
          case 'Lightning Damage': {
            const average = averageDamage(kv.value);
            if (average !== null)
              state.elementalAverage = (state.elementalAverage ?? 0) + average;
            break;
          }
          default:
            if (options.collectUnknownModifiers) {
              sectionHadStructure = previousStructure;
              freeLines.push(trimmed);
            } else if (options.collectMapProperties) {
              state.mapProperties.push(trimmed);
            } else {
              state.unknownLines.push(trimmed);
            }
        }
        continue;
      }

      freeLines.push(trimmed);
    }

    if (freeLines.length > 0) {
      if (sectionHadStructure || isUsageSection(freeLines)) {
        // Mixed or usage-hint section: keep the text as unknown, not as mods.
        state.unknownLines.push(...freeLines);
      } else {
        state.modifierSections.push(toModifiers(freeLines));
      }
    }
  }

  return state;
}

/**
 * Flavour text and modifier sections are both free text. Heuristic: for
 * identified uniques the last free-text section is flavour when there are at
 * least two free-text sections; the trade site never searches flavour text.
 */
function selectModifiers(
  state: ScanState,
  rarity: ItemRarity,
  identified: boolean,
): Modifier[] {
  let sections = state.modifierSections;
  if (rarity === 'unique' && identified && sections.length >= 2) {
    const last = sections.at(-1);
    if (
      !last?.some(
        (mod) => mod.annotation || mod.type !== 'explicit' || /^[+-]?\d/.test(mod.text),
      )
    )
      sections = sections.slice(0, -1);
  }
  return sections.flat();
}

export function parseItemText(text: string): ParseResult {
  const normalized = normalizeRussianCopy(text);
  if (normalized === undefined) return parseCanonical(text);
  const result = parseCanonical(normalized);
  if (!result.ok)
    return {
      ...result,
      message:
        result.code === 'unsupported_language'
          ? 'Не удалось определить редкость. Скопируйте предмет целиком из PoE 2.'
          : 'Не удалось прочитать предмет. Наведите на него курсор в PoE 2 и повторите проверку.',
    };
  return { ok: true, item: russianItem(result.item, text, normalized) };
}

function parseCanonical(text: string): ParseResult {
  if (text.trim() === '') {
    return { ok: false, code: 'empty', message: 'No text to parse.' };
  }

  // The equip warning can interrupt the name/base pair or precede the item
  // in its own section. Keep the original clipboard text for diagnostics.
  const cleaned = text.replace(
    /^[ \t]*You cannot use this item\.\s+Its stats will be ignored\.?[ \t]*$/gim,
    '',
  );
  const sections = splitSections(cleaned);
  if (sections === null) {
    return {
      ok: false,
      code: 'not_an_item',
      message: 'Text does not look like a copied Path of Exile item.',
    };
  }

  // A separator after the warning can leave just the class and rarity above it.
  let header = parseHeader(sections.header);
  let rest = sections.rest;
  if (
    !header &&
    cleaned !== text &&
    rest[0] &&
    rest[0].every((line) => !parseKeyValue(line))
  ) {
    header = parseHeader([...sections.header, ...rest[0]]);
    rest = rest.slice(1);
  }
  if (header === null) {
    return {
      ok: false,
      code: 'not_an_item',
      message: 'Missing item name. Copy an item in the game and try again.',
    };
  }

  if (header.rarity === null) {
    // New league items can omit rarity entirely. Keep a separate item kind:
    // its name must be validated exactly against the trade catalogue later.
    if (header.itemClass === 'Unknown' && rest.length === 0) {
      return {
        ok: false,
        code: 'not_an_item',
        message: 'Copy a complete item from the game client.',
      };
    }
    const state = scanSections(rest, {
      collectMapProperties: false,
      collectUnknownModifiers: true,
    });
    const slot =
      /^(?:Torso|Upper Limb|Lower Limb|Head|Body Part|Left Arm|Right Arm|Left Leg|Right Leg)$/i;
    const free = state.modifierSections.flat();
    const item: CatalogueItem = {
      kind: 'catalogue',
      itemClass: header.itemClass,
      name: header.nameLines[0]!,
      ...(state.stackSize !== undefined ? { stackSize: state.stackSize } : {}),
      rawText: text,
      modifiers: free.filter((modifier) => !slot.test(modifier.text)),
      unknownLines: [
        ...state.unknownLines,
        ...header.nameLines.slice(1),
        ...free
          .filter((modifier) => slot.test(modifier.text))
          .map((modifier) => modifier.text),
      ],
    };
    return { ok: true, item };
  }

  const rarityKind = RARITIES[header.rarity];
  if (rarityKind === undefined) {
    return {
      ok: false,
      code: 'unsupported_language',
      message: `Unrecognized rarity "${header.rarity}". Use an English or Russian PoE 2 item.`,
    };
  }

  const item = buildItem(text, header, rarityKind, rest);
  return { ok: true, item };
}

function buildItem(
  rawText: string,
  header: HeaderInfo,
  rarityKind: ItemRarity | 'currency' | 'gem' | 'divination',
  rest: readonly (readonly string[])[],
): ParsedItem {
  const isMap =
    header.itemClass === 'Maps' ||
    header.itemClass === 'Waystones' ||
    /^Путев(?:ые камни|ой камень)$/i.test(header.itemClass) ||
    rest.some((section) =>
      section.some((line) => /^(?:Map|Waystone) Tier: /.test(line.trim())),
    );

  const state = scanSections(rest, { collectMapProperties: isMap });

  // Currency/cards have no searchable modifiers; preserve their effect and
  // flavour lines verbatim instead of interpreting them.
  const preservedFreeText = [
    ...state.unknownLines,
    ...state.modifierSections.flat().map((mod) => mod.text),
  ];

  if (rarityKind === 'currency') {
    const currency: CurrencyItem = {
      kind: 'currency',
      itemClass: header.itemClass,
      rawText,
      name: header.nameLines[0] ?? '',
      ...(state.stackSize !== undefined ? { stackSize: state.stackSize } : {}),
      unknownLines: preservedFreeText,
    };
    return currency;
  }

  if (rarityKind === 'divination') {
    const card: DivinationCardItem = {
      kind: 'divinationCard',
      itemClass: header.itemClass,
      rawText,
      name: header.nameLines[0] ?? '',
      ...(state.stackSize !== undefined ? { stackSize: state.stackSize } : {}),
      unknownLines: preservedFreeText,
    };
    return card;
  }

  if (rarityKind === 'gem') {
    const name = header.nameLines[0] ?? '';
    const gem: GemItem = {
      kind: 'gem',
      itemClass: header.itemClass,
      rawText,
      name,
      level: state.gemLevel ?? 1,
      quality: state.quality ?? 0,
      corrupted: state.corrupted,
      ...(state.twiceCorrupted ? { twiceCorrupted: true } : {}),
      vaal: name.startsWith('Vaal '),
      ...(state.sockets !== undefined ? { sockets: state.sockets } : {}),
      ...(state.requirements !== undefined ? { requirements: state.requirements } : {}),
      unknownLines: preservedFreeText,
    };
    return gem;
  }

  const rarity = rarityKind;
  // Magic and normal items have a single name line; rares and uniques have
  // name + base type. Unidentified rares/uniques show only the base type.
  const name = header.nameLines[0] ?? '';
  const baseType = header.nameLines.length > 1 ? (header.nameLines[1] ?? name) : name;

  // Heart of the Well can show its name and a reveal hint instead of the
  // usual Unidentified flag. Other items can have individual hidden mods.
  const unrevealedHeart =
    rarity === 'unique' &&
    (name === 'Heart of the Well' || name === 'Сердце Колодца') &&
    (baseType === 'Diamond' || baseType === 'Алмаз') &&
    /^\s*Take this item to the Well of Souls\b/im.test(rawText);
  const identified = !state.unidentified && !unrevealedHeart;

  if (isMap) {
    const map: MapItem = {
      kind: 'map',
      ...(state.stackSize !== undefined ? { stackSize: state.stackSize } : {}),
      itemClass: header.itemClass,
      rawText,
      rarity,
      name,
      baseType,
      ...(state.mapTier !== undefined ? { mapTier: state.mapTier } : {}),
      identified,
      sanctified: state.sanctified,
      mirrored: state.mirrored,
      corrupted: state.corrupted,
      ...(state.twiceCorrupted ? { twiceCorrupted: true } : {}),
      ...(state.itemLevel !== undefined ? { itemLevel: state.itemLevel } : {}),
      ...(state.quality !== undefined ? { quality: state.quality } : {}),
      modifiers: selectModifiers(state, rarity, identified),
      unknownProperties: state.mapProperties,
      unknownLines: state.unknownLines,
    };
    return map;
  }

  const modifiers = selectModifiers(state, rarity, identified);
  const equipment: EquipmentItem = {
    kind: 'equipment',
    ...(state.stackSize !== undefined ? { stackSize: state.stackSize } : {}),
    properties: itemProperties(state),
    itemClass: header.itemClass,
    rawText,
    rarity,
    name,
    baseType,
    identified,
    corrupted: state.corrupted,
    ...(state.twiceCorrupted ? { twiceCorrupted: true } : {}),
    sanctified: state.sanctified,
    mirrored: state.mirrored,
    ...(state.itemLevel !== undefined ? { itemLevel: state.itemLevel } : {}),
    ...(state.quality !== undefined ? { quality: state.quality } : {}),
    ...(state.sockets !== undefined ? { sockets: state.sockets } : {}),
    ...(state.requirements !== undefined ? { requirements: state.requirements } : {}),
    influences: state.influences,
    ...(state.veiled && !unrevealedHeart ? { veiled: true } : {}),
    ...(state.desecrated || modifiers.some((mod) => mod.type === 'desecrated')
      ? { desecrated: true }
      : {}),
    ...(state.baseDefencePercentile !== undefined
      ? { baseDefencePercentile: state.baseDefencePercentile }
      : {}),
    fractured:
      state.fractured ||
      state.modifierSections.some((section) =>
        section.some((mod) => mod.type === 'fractured'),
      ),
    modifiers,
    unknownLines: state.unknownLines,
  };
  return equipment;
}

/**
 * Collects the totals printed at the top of an item, deriving the DPS figures
 * the trade site filters on. DPS is not printed by the game — it is the mean
 * of the damage ranges times the attack rate — so it is computed here rather
 * than left to every caller.
 */
function itemProperties(state: {
  armour?: number | undefined;
  evasion?: number | undefined;
  energyShield?: number | undefined;
  ward?: number | undefined;
  block?: number | undefined;
  spirit?: number | undefined;
  attacksPerSecond?: number | undefined;
  criticalChance?: number | undefined;
  physicalAverage?: number | undefined;
  elementalAverage?: number | undefined;
}): ItemProperties {
  const round = (value: number) => Math.round(value * 10) / 10;
  const aps = state.attacksPerSecond;

  const physicalDps =
    aps !== undefined && state.physicalAverage !== undefined
      ? round(state.physicalAverage * aps)
      : undefined;
  const elementalDps =
    aps !== undefined && state.elementalAverage !== undefined
      ? round(state.elementalAverage * aps)
      : undefined;
  const totalDps =
    physicalDps !== undefined || elementalDps !== undefined
      ? round((physicalDps ?? 0) + (elementalDps ?? 0))
      : undefined;

  return {
    ...(state.armour !== undefined ? { armour: state.armour } : {}),
    ...(state.evasion !== undefined ? { evasion: state.evasion } : {}),
    ...(state.energyShield !== undefined ? { energyShield: state.energyShield } : {}),
    ...(state.ward !== undefined ? { ward: state.ward } : {}),
    ...(state.spirit !== undefined ? { spirit: state.spirit } : {}),
    ...(state.block !== undefined ? { block: state.block } : {}),
    ...(aps !== undefined ? { attacksPerSecond: aps } : {}),
    ...(state.criticalChance !== undefined
      ? { criticalChance: state.criticalChance }
      : {}),
    ...(physicalDps !== undefined ? { physicalDps } : {}),
    ...(elementalDps !== undefined ? { elementalDps } : {}),
    ...(totalDps !== undefined ? { totalDps } : {}),
  };
}
