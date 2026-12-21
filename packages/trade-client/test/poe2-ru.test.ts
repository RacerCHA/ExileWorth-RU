import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import {
  BaseTypeIndex,
  buildPriceFilters,
  buildQuery,
  ExchangeItemIndex,
  StatIndex,
  tradeLink,
  skippedRussianRolls,
} from '../src';

const baseTypes = new BaseTypeIndex([
  {
    entries: [
      'Sapphire Ring',
      'Waystone (Tier 15)',
      'Leather Vest',
      'Striking Quarterstaff',
      'Spark',
      'Heavy Belt',
    ].map((type) => ({ type })),
  },
]);
const stats = new StatIndex(
  [
    {
      label: 'Implicit',
      entries: [
        {
          id: 'implicit.stat_4220027924',
          text: '#% to Cold Resistance',
          type: 'implicit',
        },
      ],
    },
    {
      label: 'Explicit',
      entries: [
        { id: 'explicit.stat_3299347043', text: '# to maximum Life', type: 'explicit' },
        {
          id: 'explicit.stat_3372524247',
          text: '#% to Fire Resistance',
          type: 'explicit',
        },
        {
          id: 'explicit.stat_124859000',
          text: '#% increased Evasion Rating (Local)',
          type: 'explicit',
        },
        { id: 'explicit.stat_1379411836', text: '# to all Attributes', type: 'explicit' },
      ],
    },
    {
      label: 'Augment',
      entries: [
        { id: 'rune.stat_3372524247', text: '#% to Fire Resistance', type: 'rune' },
      ],
    },
    {
      label: 'Pseudo',
      entries: [
        {
          id: 'pseudo.pseudo_total_elemental_resistance',
          text: '+#% total Elemental Resistance',
          type: 'pseudo',
        },
        {
          id: 'pseudo.pseudo_total_attributes',
          text: '+# total to Attributes',
          type: 'pseudo',
        },
      ],
    },
  ],
  { game: 'poe2' },
);

function parsed(lines: string[]) {
  const result = parseItemText(lines.join('\r\n'));
  if (!result.ok) throw new Error(result.message);
  return result.item;
}
function prepare(lines: string[]) {
  const item = parsed(lines);
  const filters = buildPriceFilters(item, stats);
  return { filters, body: buildQuery(item, filters, { baseTypes, game: 'poe2' }) };
}

describe('Russian copies use canonical values on the trade wire', () => {
  it('uses the same filters and totals for a ring in both languages', () => {
    const ru = prepare([
      'Класс предмета: Кольца',
      'Редкость: Редкий',
      'Вихрь',
      'Кольцо с сапфиром',
      '--------',
      'Уровень предмета: 79',
      '--------',
      '+25% к сопротивлению холоду (implicit)',
      '--------',
      '+34 к максимуму здоровья',
      '+12% к сопротивлению огню',
      '+9 ко всем характеристикам',
    ]);
    const en = prepare([
      'Item Class: Rings',
      'Rarity: Rare',
      'Vortex Loop',
      'Sapphire Ring',
      '--------',
      'Item Level: 79',
      '--------',
      '+25% to Cold Resistance (implicit)',
      '--------',
      '+34 to maximum Life',
      '+12% to Fire Resistance',
      '+9 to all Attributes',
    ]);
    expect(ru.body).toEqual(en.body);
    expect(ru.filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'combined:elemental-resistance',
          value: 37,
          label: 'Сумма сопротивлений стихиям: 37%',
        }),
        expect.objectContaining({ key: 'combined:attributes', value: 27 }),
        expect.objectContaining({ statId: 'implicit.stat_4220027924', value: 25 }),
        expect.objectContaining({
          key: 'base:rarity',
          label: 'Редкость',
          choice: 'rare',
          choices: expect.arrayContaining([{ id: 'rare', label: 'Редкий' }]),
        }),
      ]),
    );
    expect(JSON.stringify(ru.body)).not.toMatch(/[а-яё]/i);
  });
  it('does not drop local stats or treat socketed runes as affixes', () => {
    const { filters } = prepare([
      'Класс предмета: Нательные доспехи',
      'Редкость: Редкий',
      'Панцирь',
      'Кожаный жилет',
      '--------',
      'Уклонение: 245 (усилено)',
      '--------',
      'Гнезда: S',
      '--------',
      '+12% к сопротивлению огню (rune)',
      '--------',
      '54% увеличение уклонения',
    ]);
    expect(filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ statId: 'rune.stat_3372524247', selected: false }),
        expect.objectContaining({ statId: 'explicit.stat_124859000', value: 54 }),
        expect.objectContaining({
          property: 'ev',
          label: 'Уклонение',
          value: 245,
          selected: true,
        }),
        expect.objectContaining({ property: 'total_augment_sockets', value: 1 }),
      ]),
    );
  });
  it('matches a unique name and its actual belt base', () => {
    const item = prepare([
      'Класс предмета: Ремни',
      'Редкость: Уникальный',
      'Охотник за головами',
      'Тяжёлый ремень',
      '--------',
      'Осквернено',
    ]);
    expect(item.body.query).toMatchObject({
      name: 'Headhunter',
      type: 'Heavy Belt',
      filters: { misc_filters: { filters: { corrupted: { option: 'true' } } } },
    });
  });
  it('preserves the base and unidentified tier without sending an invented unique name', () => {
    const { filters, body } = prepare([
      'Класс предмета: Ремни',
      'Редкость: Уникальный',
      'Тяжёлый ремень',
      '--------',
      'Неопознано (Ранг 3)',
    ]);
    expect(filters).toContainEqual(
      expect.objectContaining({
        property: 'unidentified_tier',
        value: 3,
        selected: true,
      }),
    );
    expect(body.query.name).toBeUndefined();
    expect(body.query.type).toBe('Heavy Belt');
  });
  it('keeps tier, map totals, and zero remaining revives editable', () => {
    const ru = prepare([
      'Класс предмета: Путевые камни',
      'Редкость: Обычный',
      'Путевой камень (Ур. 15)',
      '--------',
      'Уровень путевого камня: 15',
      'Доступно возрождений: 0 (увеличено)',
      'Размер групп монстров: +22% (увеличено)',
      'Редкость предметов: +40%',
      '--------',
      'Осквернено',
    ]);
    const en = prepare([
      'Item Class: Waystones',
      'Rarity: Normal',
      'Waystone (Tier 15)',
      '--------',
      'Waystone Tier: 15',
      'Revives Available: 0 (augmented)',
      'Monster Pack Size: +22% (augmented)',
      'Item Rarity: +40%',
      '--------',
      'Corrupted',
    ]);
    expect(ru.body).toEqual(en.body);
    expect(ru.filters).toContainEqual(
      expect.objectContaining({ property: 'map_revives', value: 0 }),
    );
    expect(ru.filters).toContainEqual(
      expect.objectContaining({
        property: 'map_packsize',
        value: 22,
        label: 'Размер групп монстров (%)',
      }),
    );
  });
  it('prices a Russian stack using the exact exchange identity', () => {
    const index = new ExchangeItemIndex({
      result: [
        {
          entries: [
            { id: 'divine', text: 'Divine Orb' },
            { id: 'exalted', text: 'Exalted Orb' },
          ],
        },
      ],
    });
    expect(
      index.resolve(
        parsed([
          'Класс предмета: Валюта',
          'Редкость: Валюта',
          'Божественная сфера',
          '--------',
          'Размер стопки: 3/10',
        ]),
      )?.id,
    ).toBe('divine');
  });
  it('refuses ambiguous translations or a rare with no usable rolls', () => {
    expect(() =>
      prepare([
        'Класс предмета: Ремни',
        'Редкость: Уникальный',
        'Неизвестный пояс',
        'Тяжёлый ремень',
      ]),
    ).toThrow('однозначно');
    expect(() =>
      prepare(['Класс предмета: Камни умений', 'Редкость: Камень', 'Слияние стихий']),
    ).toThrow('однозначно');
    expect(() =>
      prepare([
        'Класс предмета: Кольца',
        'Редкость: Редкий',
        'Петля',
        'Кольцо с сапфиром',
        '--------',
        '+30 к неведомому свойству',
      ]),
    ).toThrow('распознать свойства');
  });
  it('reports a partially matched item even after the player changes filters', () => {
    const item = parsed([
      'Класс предмета: Кольца',
      'Редкость: Редкий',
      'Вихрь',
      'Кольцо с сапфиром',
      '--------',
      '+70 к максимуму здоровья',
      '+5 к неизвестному свойству',
    ]);
    const rows = buildPriceFilters(item, stats).map((row) => ({
      ...row,
      selected: false,
    }));
    expect(skippedRussianRolls(item, rows)).toBe(1);
  });

  it('accepts a Russian trade URL only on a trusted host for this league', () => {
    const url = 'https://ru.pathofexile.com/trade2/search/poe2/Standard/abc';
    expect(tradeLink(url, 'poe2', 'Standard')).toBe(
      'https://www.pathofexile.com/trade2/search/poe2/Standard/abc',
    );
    expect(tradeLink(url, 'poe2', 'Hardcore')).toBeNull();
    expect(
      tradeLink(url.replace('.com/', '.com.untrusted.test/'), 'poe2', 'Standard'),
    ).toBeNull();
  });
});
