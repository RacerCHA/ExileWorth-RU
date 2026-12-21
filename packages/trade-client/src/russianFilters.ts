import type { ParsedItem } from '@vaaluation/shared-types';
import type { SelectableFilter } from './query';

// Only UI text is localized. Choice IDs, filter keys and stat IDs are wire values.
const labels: Record<string, string> = {
  Armour: 'Броня',
  'Evasion Rating': 'Уклонение',
  'Energy Shield': 'Энергетический щит',
  'Runic Ward': 'Рунический барьер',
  Spirit: 'Дух',
  'Total Augment Sockets': 'Гнёзда усилителей',
  'Chance to Block': 'Шанс блока',
  'Physical DPS': 'Физический урон/с',
  'Elemental DPS': 'Урон от стихий/с',
  'Total DPS': 'Суммарный урон/с',
  'Attacks per Second': 'Атак в секунду',
  'Critical Hit Chance': 'Шанс крит. попадания',
  'Monster Pack Size': 'Размер групп монстров',
  'Item Rarity': 'Редкость предметов',
  'Revives Available': 'Доступно возрождений',
  'Waystone Drop Chance': 'Шанс выпадения путевого камня',
  'Monster Effectiveness': 'Эффективность монстров',
  'Monster Rarity': 'Редкость монстров',
  'Gem level': 'Уровень камня',
  'Gem sockets': 'Гнёзда камня',
  'Item level': 'Уровень предмета',
  'Waystone tier': 'Уровень путевого камня',
  'Map tier': 'Ранг карты',
  Quality: 'Качество',
  'Item level maximum': 'Макс. уровень предмета',
  'Unidentified tier': 'Ранг неопознанного предмета',
  'Quality minimum': 'Мин. качество',
  'Quality maximum': 'Макс. качество',
  'Stack size': 'Размер стопки',
  'Area level': 'Уровень области',
  'Barya sacred water': 'Священная вода',
  'Item rarity': 'Редкость',
  Identified: 'Опознано',
  Corrupted: 'Осквернено',
  Sanctified: 'Освящено',
  Mirrored: 'Отражено',
  'Twice corrupted': 'Дважды осквернено',
  Fractured: 'Расколото',
  Unrevealed: 'Не раскрыто',
  Desecrated: 'Очернено',
  Crafted: 'Ремесленное свойство',
  Foreseeing: 'Предвидение',
  'Cultivated Vaal Unique': 'Взращённый уникальный предмет ваал',
  'Ultimatum trial hint': 'Подсказка испытания',
  Victorious: 'Победный',
  Cowardly: 'Трусливый',
  Deadly: 'Смертельный',
  Any: 'Любое',
  Yes: 'Да',
  No: 'Нет',
  Normal: 'Обычный',
  Magic: 'Волшебный',
  Rare: 'Редкий',
  Unique: 'Уникальный',
  'Unique (Foil)': 'Уникальный (особый)',
  'Non-unique': 'Неуникальный',
};

function translated(label: string): string {
  const name = label.replace(/ \(%\)$/, '');
  return labels[name] ? labels[name] + label.slice(name.length) : label;
}

export function russianFilter(row: SelectableFilter): SelectableFilter {
  return {
    ...row,
    label: row.kind === 'property' ? translated(row.label) : row.label,
    ...(row.choices
      ? {
          choices: row.choices.map((option) => ({
            ...option,
            label: translated(option.label),
          })),
        }
      : {}),
    ...(row.tooltip
      ? {
          tooltip: row.tooltip
            .replace(/^Roll range /, 'Диапазон значений ')
            .replace(
              'Trade checks for this modifier without a minimum count.',
              'Сайт торговли проверяет только наличие этого свойства.',
            ),
        }
      : {}),
  };
}

/** A roll without a corresponding row cannot participate in a search.
 * Count only numeric lines, so ordinary flavour text doesn't cause a warning.
 * Disabled rows remain recognized when the player alters the search. */
export function skippedRussianRolls(
  item: ParsedItem,
  rows: readonly SelectableFilter[],
): number {
  if (item.language !== 'ru' || !('modifiers' in item)) return 0;
  return item.modifiers.filter(
    (mod, index) =>
      /\d/.test(mod.text) && !rows.some((row) => row.key.startsWith(index + ':')),
  ).length;
}
