import { describe, expect, it } from 'vitest';
import { parseItemText, russianItemName } from '../src';
import { itemStateSuffix } from '@vaaluation/shared-types';

function parse(...lines: string[]) {
  const raw = lines.join('\r\n');
  const result = parseItemText(raw);
  if (!result.ok) throw new Error(result.message);
  expect(result.item.rawText).toBe(raw);
  return result.item;
}

describe('Russian PoE 2 copies', () => {
  it('keeps the input and parses advanced rolls, affixes and localized type tags', () => {
    const item = parse(
      '\uFEFFКласс предмета: Кольца',
      'Редкость: Редкий',
      'Вихрь',
      'Кольцо с сапфиром',
      '--------',
      'Требуется: Уровень 52',
      '--------',
      'Уровень предмета: 79',
      '--------',
      '{ Собственное свойство — Стихии, Холод }',
      '+25(20-30)% к сопротивлению холоду (implicit)',
      '--------',
      '{ Префикс "Здоровый" (Уровень: 6) — Здоровье }',
      '+34(30-39) к максимуму здоровья',
      '{ Суффикс «Саламандры» (Ранг: 7) — Огонь }',
      '+12(11-15)% к сопротивлению огню',
      '-5% к сопротивлению молнии',
      '+18% к сопротивлению хаосу (очернённое)',
      '(Пояснение к свойству предмета)',
      '--------',
      'Осквернено ',
      '--------',
      'Примечание: ~b/o 5 ex',
    );
    expect(item).toMatchObject({
      kind: 'equipment',
      language: 'ru',
      rarity: 'rare',
      name: 'Вихрь',
      baseType: 'Sapphire Ring',
      displayBaseType: 'Кольцо с сапфиром',
      itemClass: 'Rings',
      itemLevel: 79,
      requirements: { level: 52 },
      corrupted: true,
      desecrated: true,
      modifiers: [
        {
          text: '+25% to Cold Resistance',
          type: 'implicit',
          range: { min: 20, max: 30 },
        },
        {
          text: '+34 to maximum Life',
          displayText: '+34 к максимуму здоровья',
          annotation: { affix: 'prefix', tier: 6, name: 'Здоровый' },
        },
        {
          text: '+12% to Fire Resistance',
          annotation: { affix: 'suffix', tier: 7, name: 'Саламандры' },
        },
        { text: '-5% to Lightning Resistance' },
        { text: '+18% to Chaos Resistance', type: 'desecrated' },
      ],
    });
    expect(itemStateSuffix(item)).toContain('Осквернено');
  });

  it('computes weapon totals using comma decimals and separate elements', () => {
    const item = parse(
      'Класс предмета: Копья',
      'Редкость: Редкий',
      'Пронзатель',
      'Охотничье копье',
      '--------',
      'Копьё',
      'Качество: +20% (увеличено)',
      'Физический урон: 45–84',
      'Урон от огня: 10-16',
      'Урон от холода: 4-8',
      'Шанс крит. попадания: 6,50% (увеличено)',
      'Атак в секунду: 1,60',
      '--------',
      'Требуется: Уровень 45, 54 (усилено) Сила, 54 Ловк, 12 Инт',
      '--------',
      'Гнёзда: S S',
      '--------',
      'Уровень предмета: 70',
      '--------',
      'Дарует умение: Бросок копья',
      '--------',
      '10% повышение скорости атаки (руна)',
      '--------',
      '+3 к уровню всех камней умений ближнего боя',
      '120% увеличение физического урона',
      'Добавляет от 10 до 16 урона от огня',
      '+148 к меткости',
      '+25% к бонусу критического урона',
    );
    expect(item).toMatchObject({
      baseType: 'Hunting Spear',
      quality: 20,
      sockets: { total: 2 },
      requirements: { level: 45, str: 54, dex: 54, int: 12 },
      properties: {
        criticalChance: 6.5,
        attacksPerSecond: 1.6,
        physicalDps: 103.2,
        elementalDps: 30.4,
        totalDps: 133.6,
      },
      modifiers: [
        { type: 'rune', text: '10% increased Attack Speed' },
        { text: '+3 to Level of all Melee Skills' },
        { text: '120% increased Physical Damage' },
        { text: 'Adds 10 to 16 Fire Damage' },
        { text: '+148 to Accuracy Rating' },
        { text: '+25% to Critical Damage Bonus' },
      ],
    });
  });

  it('recognizes flags, a split header and the unidentified tier', () => {
    const item = parse(
      'Класс предметов: Боевые посохи',
      'Редкость: Редкий',
      '--------',
      'Вы не можете использовать этот предмет, его параметры не будут учтены',
      '--------',
      'Ударный боевой посох',
      '--------',
      'Уровень предмета: 82',
      '--------',
      'Неопознано (Ранг 3)',
      '--------',
      'Дважды осквернено',
      'Освящено',
      'Отражено',
    );
    expect(item).toMatchObject({
      itemClass: 'Quarterstaves',
      baseType: 'Striking Quarterstaff',
      identified: false,
      twiceCorrupted: true,
      corrupted: true,
      mirrored: true,
      sanctified: true,
    });
    expect(item.normalizedText).toContain('Unidentified Tier: 3');
  });

  it('resolves a decorated magic base without rewriting its display name', () => {
    const item = parse(
      'Класс предмета: Кольца',
      'Редкость: Волшебный',
      'Крепкое кольцо с рубином саламандры',
      '--------',
      'Уровень предмета: 45',
    );
    expect(item).toMatchObject({
      rarity: 'magic',
      baseType: 'Ruby Ring',
      displayName: 'Крепкое кольцо с рубином саламандры',
    });
  });

  it('keeps gem levels separate from equipment requirements', () => {
    const item = parse(
      'Класс предмета: Камни умений',
      'Редкость: Камень',
      'Искра',
      '--------',
      'Молния, Чары',
      'Уровень: 19',
      'Качество: +20%',
      '--------',
      'Требуется: Уровень 86, 180 Инт',
      '--------',
      'Гнезда: S S S',
      '--------',
      'Осквернено',
    );
    expect(item).toMatchObject({
      kind: 'gem',
      name: 'Spark',
      level: 19,
      quality: 20,
      sockets: { total: 3 },
      requirements: { level: 86, int: 180 },
      corrupted: true,
    });
  });

  it('parses a currency stack with a thousands separator', () => {
    const item = parse(
      'Класс предмета: Валюта',
      'Редкость: Валюта',
      'Божественная сфера',
      '--------',
      'Размер стопки: 1\u202f024 / 5\u00a0000',
    );
    expect(item).toMatchObject({
      name: 'Divine Orb',
      displayName: 'Божественная сфера',
      stackSize: { current: 1024, max: 5000 },
    });
    expect(russianItemName('Divine Orb')).toBe('Божественная сфера');
    expect(russianItemName('Not in catalogue')).toBe('Not in catalogue');
  });

  it('does not classify chat or a lone translated header as an item', () => {
    for (const text of [
      'Привет!',
      'Редкость: Редкий',
      'Класс предмета: Кольца\nРедкость: Неверная\nИмя',
    ])
      expect(parseItemText(text).ok).toBe(false);
  });
});
