import type { ParsedItem } from '@vaaluation/shared-types';
import { englishItemName, russianModifier } from './russianCatalogue';

const rarity: Record<string, string> = {
  обычный: 'Normal',
  волшебный: 'Magic',
  магический: 'Magic',
  редкий: 'Rare',
  уникальный: 'Unique',
  валюта: 'Currency',
  камень: 'Gem',
  'камень умения': 'Gem',
  'камень поддержки': 'Gem',
  'гадальная карта': 'Divination Card',
};

const classes: Record<string, string> = {
  кольца: 'Rings',
  амулеты: 'Amulets',
  ремни: 'Belts',
  пояса: 'Belts',
  самоцветы: 'Jewels',
  сапоги: 'Boots',
  ботинки: 'Boots',
  перчатки: 'Gloves',
  шлемы: 'Helmets',
  доспехи: 'Body Armours',
  'нательные доспехи': 'Body Armours',
  броня: 'Body Armours',
  нагрудники: 'Body Armours',
  щиты: 'Shields',
  баклеры: 'Bucklers',
  колчаны: 'Quivers',
  фокусы: 'Foci',
  средоточия: 'Foci',
  луки: 'Bows',
  арбалеты: 'Crossbows',
  самострелы: 'Crossbows',
  копья: 'Spears',
  цепы: 'Flails',
  посохи: 'Staves',
  'боевые посохи': 'Quarterstaves',
  'длинные посохи': 'Quarterstaves',
  скипетры: 'Sceptres',
  жезлы: 'Wands',
  когти: 'Claws',
  кинжалы: 'Daggers',
  талисманы: 'Talismans',
  ловушки: 'Traps',
  'одноручные мечи': 'One Hand Swords',
  'двуручные мечи': 'Two Hand Swords',
  'одноручные топоры': 'One Hand Axes',
  'двуручные топоры': 'Two Hand Axes',
  'одноручные булавы': 'One Hand Maces',
  'двуручные булавы': 'Two Hand Maces',
  'одноручное дробящее оружие': 'One Hand Maces',
  'двуручное дробящее оружие': 'Two Hand Maces',
  'флаконы жизни': 'Life Flasks',
  'флаконы здоровья': 'Life Flasks',
  'флаконы маны': 'Mana Flasks',
  обереги: 'Charms',
  реликвии: 'Relics',
  'путевые камни': 'Waystones',
  'путевой камень': 'Waystones',
  'части тела': 'Viscera',
  внутренности: 'Viscera',
  плитки: 'Tablets',
  'плитки предтеч': 'Precursor Tablets',
  'скрижали предтеч': 'Precursor Tablets',
  'журналы экспедиции': 'Expedition Logbooks',
  'камни умений': 'Skill Gems',
  'камни активных умений': 'Skill Gems',
  'камни поддержки': 'Support Gems',
  валюта: 'Stackable Currency',
  'складываемая валюта': 'Stackable Currency',
  'суммируемая валюта': 'Stackable Currency',
  руны: 'Runes',
  карты: 'Maps',
  'фрагменты карт': 'Map Fragments',
};
const properties: Record<string, string> = {
  'класс предмета': 'Item Class',
  'класс предметов': 'Item Class',
  редкость: 'Rarity',
  'уровень предмета': 'Item Level',
  'уровень области': 'Area Level',
  уровень: 'Level',
  броня: 'Armour',
  уклонение: 'Evasion Rating',
  'рейтинг уклонения': 'Evasion Rating',
  'энергетический щит': 'Energy Shield',
  'рунический барьер': 'Runic Ward',
  дух: 'Spirit',
  'шанс блока': 'Block Chance',
  'шанс блокирования': 'Block Chance',
  'атак в секунду': 'Attacks per Second',
  'шанс крит. попадания': 'Critical Hit Chance',
  'шанс критического попадания': 'Critical Hit Chance',
  'шанс критического удара': 'Critical Strike Chance',
  'шанс крит. удара': 'Critical Strike Chance',
  'физический урон': 'Physical Damage',
  'урон от огня': 'Fire Damage',
  'урон от холода': 'Cold Damage',
  'урон от молнии': 'Lightning Damage',
  'урон от стихий': 'Elemental Damage',
  качество: 'Quality',
  гнезда: 'Sockets',
  'уровень путевого камня': 'Waystone Tier',
  'ранг путевого камня': 'Waystone Tier',
  'карта ранг': 'Map Tier',
  'размер стопки': 'Stack Size',
  'размер пачки': 'Stack Size',
  требуется: 'Requires',
  требования: 'Requirements',
  сила: 'Str',
  сил: 'Str',
  ловкость: 'Dex',
  ловк: 'Dex',
  интеллект: 'Int',
  инт: 'Int',
  примечание: 'Note',
  'запрашиваемая цена': 'Asking Price',
  цена: 'Asking Price',
  'размер групп монстров': 'Monster Pack Size',
  'доступно возрождений': 'Revives Available',
  'редкость предметов': 'Item Rarity',
  'шанс выпадения путевого камня': 'Waystone Drop Chance',
  'редкость монстров': 'Monster Rarity',
  'эффективность монстров': 'Monster Effectiveness',
  'священная вода': 'Sacred Water',
  'дарует умение': 'Grants Skill',
  'уровень монстров': 'Monster Level',
  'ячейки оберегов': 'Charm Slots',
  'время перезарядки': 'Reload Time',
  радиус: 'Radius',
};
const flags: Record<string, string> = {
  осквернено: 'Corrupted',
  'дважды осквернено': 'Twice Corrupted',
  отражено: 'Mirrored',
  освящено: 'Sanctified',
  'расколотый предмет': 'Fractured Item',
  расколото: 'Fractured Item',
  очернено: 'Desecrated',
  'очерненный префикс': 'Desecrated Prefix',
  'очерненный суффикс': 'Desecrated Suffix',
  неопознано: 'Unidentified',
  'не опознано': 'Unidentified',
  неопознанный: 'Unidentified',
  'синтезированный предмет': 'Synthesised Item',
  разделено: 'Split',
};
const groups: Record<string, string> = {
  'собственное свойство': 'implicit',
  собственное: 'implicit',
  'улучшение от осквернения': 'implicit',
  зачарование: 'enchant',
  улучшение: 'enchant',
  'свойство руны': 'rune',
  'свойство усилителя': 'rune',
  руна: 'rune',
  усилитель: 'rune',
  'руническое свойство': 'rune',
  ремесленное: 'crafted',
  'свойство мастера': 'crafted',
  расколотое: 'fractured',
  очерненное: 'desecrated',
  'уникальное свойство': 'explicit',
  'уникальное свойство ваал': 'explicit',
};

const key = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim();

function annotation(line: string): string {
  const clean = line
    .replace(/[«»“”]/g, '"')
    .replace(
      /\(\s*(?:уровень|ур\.?|ранг|тир|[тt])(?:\s+(?:свойства|модификатора))?\s*:?\s*(\d+)\s*\)/gi,
      '(Tier: $1)',
    );
  return clean.replace(/^(\{\s*)([^"—–(}]+)/, (match, start: string, head: string) => {
    const label = key(head).replace(/[\s\-‐‑]+/g, ' ');
    const affix =
      /^(?:(расколот|ремесленн|очерненн)(?:ое|ый) )?(?:(?:модификатор|свойство) )?(префикс|суффикс)/.exec(
        label,
      );
    if (affix) {
      const special =
        affix[1] === 'расколот'
          ? 'Fractured '
          : affix[1] === 'ремесленн'
            ? 'Crafted '
            : affix[1] === 'очерненн'
              ? 'Desecrated '
              : '';
      return (
        start + special + (affix[2] === 'префикс' ? 'Prefix' : 'Suffix') + ' Modifier '
      );
    }
    const group =
      groups[label] ?? groups[label.replace(/ (?:свойство|префикс|суффикс)$/, '')];
    return group ? start + group + ' Modifier ' : match;
  });
}

function normalizeLine(raw: string): string {
  const line = raw
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .trim()
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/−/g, '-');
  if (line.startsWith('{')) return annotation(line);
  if (/^Вы не можете использовать этот предмет[.,]/i.test(line))
    return 'You cannot use this item. Its stats will be ignored.';
  if (/^(?:Принесите|Отнесите).*Колодцу душ/i.test(line))
    return 'Take this item to the Well of Souls';
  const unidentified = /^Не\s?опознано\s*\((?:Ранг|Уровень):?\s*(\d+)\)$/i.exec(line);
  if (unidentified) return 'Unidentified\nUnidentified Tier: ' + unidentified[1];
  const flag = flags[key(line)];
  if (typeof flag === 'string') return flag;
  const colon = line.indexOf(':');
  const label = colon > 0 ? properties[key(line.slice(0, colon))] : undefined;
  if (typeof label === 'string') {
    let value = line
      .slice(colon + 1)
      .trim()
      .replace(
        /\((?:усилено|увеличено|изменено|дополнено|дополнено свойствами)\)/gi,
        '(augmented)',
      );
    if (label === 'Rarity') value = rarity[key(value)] ?? value;
    else if (label === 'Requires')
      value = value
        .replace(/уровень|ур\./gi, 'Level')
        .replace(/(\d+)\s*уровня/gi, 'Level $1')
        .replace(/сил(?:а|ы)?\.?/gi, 'Str')
        .replace(/ловк(?:ость|ости)?\.?/gi, 'Dex')
        .replace(/инт(?:еллект[а]?)?\.?/gi, 'Int');
    else if (label === 'Stack Size') value = value.replace(/\s+/g, '');
    else if (label !== 'Item Class')
      value = value
        .replace(/(\d),(?=\d)/g, '$1.')
        .replace(/(\d)\s*[–—]\s*(?=\d)/g, '$1-');
    return value ? label + ': ' + value : label + ':';
  }
  return line
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(/(\d)[–—](?=\d)/g, '$1-')
    .replace(/\s+[—–-]\s*Неизменяемое значение$/i, '')
    .replace(/ \(([^()]+)\)$/, (all, suffix: string) => {
      const group = groups[key(suffix)];
      return typeof group === 'string' ? ' (' + group + ')' : all;
    });
}

export function normalizeRussianCopy(text: string): string | undefined {
  if (!/^\s*(?:Класс предмет(?:а|ов)|Редкость)\s*:/im.test(text)) return undefined;
  return text.split(/\r?\n/).map(normalizeLine).join('\n');
}

export function russianItem(
  item: ParsedItem,
  rawText: string,
  normalizedText: string,
): ParsedItem {
  const itemClass = classes[key(item.itemClass)];
  const translated = {
    language: 'ru' as const,
    rawText,
    normalizedText,
    displayName: item.name,
    displayItemClass: item.itemClass,
    itemClass: typeof itemClass === 'string' ? itemClass : item.itemClass,
  };
  if (item.kind === 'equipment' || item.kind === 'map') {
    const baseType = englishItemName(item.baseType, item.rarity === 'magic');
    const name =
      item.name === item.baseType
        ? baseType
        : item.rarity === 'unique'
          ? englishItemName(item.name)
          : item.name;
    return {
      ...item,
      ...translated,
      name,
      baseType,
      displayBaseType: item.baseType,
      modifiers: item.modifiers.map(russianModifier),
    };
  }
  const name = englishItemName(item.name);
  if (item.kind === 'catalogue')
    return {
      ...item,
      ...translated,
      name,
      modifiers: item.modifiers.map(russianModifier),
    };
  return { ...item, ...translated, name };
}
