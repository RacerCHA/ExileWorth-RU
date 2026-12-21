import type { Game, ParsedItem } from '@vaaluation/shared-types';
import type { SelectableFilter } from './query';

export interface FilterChoice {
  id: string;
  label: string;
}

const any = { id: 'any', label: 'Any' };
const yesNo = [any, { id: 'true', label: 'Yes' }, { id: 'false', label: 'No' }];
const rarities = [
  any,
  ...['Normal', 'Magic', 'Rare', 'Unique'].map((label) => ({
    id: label.toLowerCase(),
    label,
  })),
  { id: 'uniquefoil', label: 'Unique (Foil)' },
  { id: 'nonunique', label: 'Non-unique' },
];

interface Condition {
  label: string;
  id: string;
  choice: string;
  choices?: FilterChoice[];
}

// The same definitions drive the editor, initial search and automatic retries.
// Unknown conditions stay at Any. Never send "any" as a trade option.
export function itemConditions(
  item: ParsedItem,
  game: Game,
  rows: readonly SelectableFilter[] = [],
): Condition[] {
  if (item.kind !== 'equipment' && item.kind !== 'map' && item.kind !== 'gem') return [];
  const result: Condition[] = [];
  function add(id: string, label: string, initial: string, choices?: FilterChoice[]) {
    const row = rows.find((r) => r.key === 'base:' + id);
    const edited = choices?.find((option) => option.id === row?.choice);
    const choice = row && !row.selected ? 'any' : (edited?.id ?? initial);
    result.push({ id, label, choice, ...(choices ? { choices } : {}) });
  }
  const flag = (id: string, label: string, value?: boolean) =>
    add(id, label, value === undefined ? 'any' : String(value), yesNo);
  const lines = new Set(
    (item.normalizedText ?? item.rawText)?.split(/\r?\n/).map((line) => line.trim()),
  );
  const marked = (line: string) => lines.has(line) || undefined;
  if (item.kind !== 'gem') {
    add('rarity', 'Item rarity', item.rarity, rarities);
    flag('identified', 'Identified', item.identified);
  }
  flag('corrupted', 'Corrupted', item.corrupted);
  if (item.kind !== 'gem') {
    if (game === 'poe2') flag('sanctified', 'Sanctified', item.sanctified);
    flag('mirrored', 'Mirrored', item.mirrored);
  }
  flag('twice_corrupted', 'Twice corrupted', item.twiceCorrupted);
  if (item.kind === 'gem') return result;
  const gear = item.kind === 'equipment' ? item : undefined;
  flag('fractured_item', 'Fractured', gear?.fractured || undefined);
  flag('veiled', game === 'poe2' ? 'Unrevealed' : 'Veiled', gear?.veiled);
  if (game === 'poe2') flag('desecrated', 'Desecrated', gear?.desecrated);
  flag(
    'crafted',
    'Crafted',
    item.modifiers.some((mod) => mod.type === 'crafted') || marked('Crafted'),
  );
  flag('foreseeing', 'Foreseeing', marked('Foreseeing'));
  flag(
    'mutated',
    game === 'poe2' ? 'Cultivated Vaal Unique' : 'Foulborn',
    marked(game === 'poe2' ? 'Cultivated Vaal Unique' : 'Foulborn'),
  );
  if (
    game === 'poe2' &&
    /ultimatum|inscribed/i.test(item.itemClass + ' ' + item.baseType)
  ) {
    add('ultimatum_hint', 'Ultimatum trial hint', 'any', [
      any,
      ...['Victorious', 'Cowardly', 'Deadly'].map((id) => ({ id, label: id })),
    ]);
  }
  if (game === 'poe1' && gear) {
    flag('split', 'Split', marked('Split'));
    flag(
      'synthesised_item',
      'Synthesised',
      gear.influences?.includes('synthesised') || undefined,
    );
    flag(
      'searing_item',
      'Searing Exarch',
      gear.influences?.includes('searing-exarch') || undefined,
    );
    flag(
      'tangled_item',
      'Eater of Worlds',
      gear.influences?.includes('eater-of-worlds') || undefined,
    );
    for (const influence of new Set(gear.influences)) {
      if (['searing-exarch', 'eater-of-worlds', 'synthesised'].includes(influence))
        continue;
      add(
        'pseudo.pseudo_has_' + influence + '_influence',
        influence.charAt(0).toUpperCase() + influence.slice(1) + ' influence',
        'true',
      );
    }
  }
  return result;
}

export function conditionRows(item: ParsedItem, game: Game): SelectableFilter[] {
  return itemConditions(item, game).map(({ id, label, choice, choices }) => ({
    key: 'base:' + id,
    label,
    selected: choice !== 'any',
    kind: 'property',
    statId: '',
    ...(choices ? { choices, choice } : {}),
    value: null,
    min: null,
    max: null,
    relaxable: false,
    weight: 0,
  }));
}

export function setFilterChoice(
  rows: readonly SelectableFilter[],
  key: string,
  choice: string,
): SelectableFilter[] {
  const row = rows.find((r) => r.key === key);
  if (!row?.choices?.some((c) => c.id === choice) || row.choice === choice)
    return [...rows];
  return rows.map((current) => {
    let next: string | undefined;
    if (current.key === key) next = choice;
    if (
      key === 'base:identified' &&
      choice === 'true' &&
      current.property === 'unidentified_tier'
    )
      return { ...current, selected: false };
    if (
      key === 'base:twice_corrupted' &&
      choice === 'true' &&
      current.key === 'base:corrupted'
    )
      next = 'true';
    if (
      key === 'base:corrupted' &&
      choice === 'false' &&
      current.key === 'base:twice_corrupted'
    )
      next = 'any';
    if (next !== undefined) return { ...current, choice: next, selected: next !== 'any' };
    // Hidden rolls cannot match an unidentified listing. A different rarity
    // also invalidates the copied item's specific modifier requirements.
    if (
      ((key === 'base:identified' && choice === 'false') || key === 'base:rarity') &&
      current.kind === 'stat'
    )
      return { ...current, selected: false };
    return current;
  });
}
