import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { BaseTypeIndex, StatIndex, TradeClient } from '@vaaluation/trade-client';
import { PriceCheckEngine } from '../src/engine';
import { windowsFilters } from '../src/filters';
import { pricePreset, type PriceOptions } from '../src/preferences';

const ring = [
  'Класс предмета: Кольца',
  'Редкость: Редкий',
  'Вихрь',
  'Кольцо с сапфиром',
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
  '{ Суффикс "Искры" (Уровень: 3) — Молния }',
  '+9(8-10)% к сопротивлению молнии',
].join('\n');
const stats = [
  {
    label: 'Explicit',
    entries: [
      { id: 'explicit.life', text: '+# to maximum Life', type: 'explicit' },
      { id: 'explicit.fire', text: '+#% to Fire Resistance', type: 'explicit' },
      { id: 'explicit.lightning', text: '+#% to Lightning Resistance', type: 'explicit' },
    ],
  },
  {
    label: 'Implicit',
    entries: [{ id: 'implicit.cold', text: '+#% to Cold Resistance', type: 'implicit' }],
  },
  {
    label: 'Pseudo',
    entries: [
      {
        id: 'pseudo.pseudo_total_elemental_resistance',
        text: '+#% total Elemental Resistance',
        type: 'pseudo',
      },
    ],
  },
];

function parsed(text: string) {
  const result = parseItemText(text);
  if (!result.ok) throw new Error(result.message);
  return result.item;
}

// No matching listings. Only the automatic mode may relax constraints here.
function fixture(game: 'poe2' | 'poe1' = 'poe2') {
  const client = new TradeClient({
    game,
    userAgent: 'test',
    fetch: async () => {
      throw new Error('Unexpected online request');
    },
  });
  vi.spyOn(client, 'getLeagues').mockResolvedValue([
    { id: 'Standard', text: 'Standard', realm: game === 'poe2' ? 'poe2' : 'pc' },
  ]);
  vi.spyOn(client, 'quoteExchangeItem').mockResolvedValue(null);
  vi.spyOn(client, 'getStatIndex').mockResolvedValue(new StatIndex(stats, { game }));
  vi.spyOn(client, 'getBaseTypeIndex').mockResolvedValue(
    new BaseTypeIndex([{ entries: [{ type: 'Sapphire Ring' }] }]),
  );
  const search = vi.spyOn(client, 'search').mockResolvedValue({
    id: 'empty',
    result: [],
    complexity: null,
    total: 0,
  });
  const engine = new PriceCheckEngine(client);
  const check = async (
    options?: PriceOptions,
    text: string | null = ring,
    keys: string[] | null = null,
    minimums?: Record<string, number>,
  ) => {
    const result = await engine.check(
      text,
      'Standard',
      keys,
      undefined,
      minimums,
      undefined,
      undefined,
      options,
    );
    if (result.exchange !== null) throw new Error('Expected equipment result');
    return result;
  };
  const lastStats = () => search.mock.calls.at(-1)?.[1].query.stats[0]?.filters ?? [];
  return { check, search, lastStats, engine, client };
}

describe('Windows price presets', () => {
  it.each([
    ['atLeast', ['explicit.life', 'explicit.fire']],
    ['atMost', ['explicit.life', 'explicit.lightning']],
  ] as const)(
    'uses inclusive %s thresholds on Russian prefixes and suffixes',
    async (rare, expected) => {
      const { check, search, lastStats } = fixture();
      const result = await check({ rare, tier: 6 });
      expect(result.missingTiers).toBe(false); // The implicit has no tier by design.
      expect(search).toHaveBeenCalledTimes(1);
      expect(lastStats().map((row) => row.id)).toEqual(expected);
    },
  );

  it.each(['Ур.: 6', 'Ур. 6', 'Ур:6', ' Уровень : 6 ', 'Ранг 6', 'Тир: 6', 'Т6', 'T6'])(
    'reads the Russian affix tier %s without switching to fallback',
    async (label) => {
      const { check, lastStats } = fixture();
      const text = ring.replace('Уровень: 6', label).replaceAll('\n', '\r\n');
      const result = await check({ rare: 'atLeast', tier: 6 }, text);
      expect(lastStats().map((row) => row.id)).toEqual([
        'explicit.life',
        'explicit.fire',
      ]);
      expect(result.missingTiers).toBe(false);
    },
  );

  it('does not propagate an unrelated tier to a partially annotated copy', async () => {
    const { check, lastStats } = fixture();
    const mixed = ring
      .replace(/\{ Суффикс «Саламандры».+\n/, '')
      .replace('+12(11-15)%', '+67(60-70)%');
    const result = await check({ rare: 'atLeast', tier: 6 }, mixed);
    expect(result.missingTiers).toBe(true);
    expect(result.tierFallback).toBe(false);
    expect(
      result.filters.find((row) => row.key.endsWith('explicit.fire'))?.label,
    ).toMatch(/^T\?/);
    expect(lastStats()).toEqual([{ id: 'explicit.life', value: { min: 34 } }]);
  });

  it.each([
    ['atMost', ['explicit.life']],
    ['atLeast', ['explicit.life', 'explicit.fire', 'explicit.lightning']],
  ] as const)(
    'infers full-base tier numbers for %s on a normal copy',
    async (rare, expected) => {
      const { check, lastStats, search, engine } = fixture();
      const ordinary = ring.replace(/^\{.+\n/gm, '').replace(/\(\d+-\d+\)/g, '');
      const options = { rare, tier: 6, tolerance: 10 };
      const preview = engine.preview(ordinary, options);
      const result = await check(options, ordinary);
      expect(lastStats().map((row) => row.id)).toEqual(expected);
      expect(lastStats()[0]).toEqual({ id: 'explicit.life', value: { min: 30.6 } });
      expect(
        result.filters
          .filter((row) => row.label.startsWith('≈T'))
          .map((row) => row.label.slice(0, 3)),
      ).toEqual(['≈T6', '≈T7', '≈T8']);
      expect(
        preview.filters.filter((row) => row.enabled).map((row) => row.label),
      ).toEqual(result.filters.filter((row) => row.enabled).map((row) => row.label));
      expect(result.filters.find((row) => row.combinedKeys)?.enabled).toBe(false);
      expect(result).toMatchObject({
        missingTiers: false,
        tierFallback: false,
        tierInferred: true,
        tierEmpty: false,
      });
      expect(search).toHaveBeenCalledTimes(1);
      const manual = await check(options, null, []);
      expect(manual.filters.some((row) => row.label.startsWith('≈T'))).toBe(true);
      expect(lastStats()).toEqual([]);
      const advanced = await check(options);
      expect(advanced.tierInferred).toBe(false);
      expect(lastStats()).toHaveLength(2);
    },
  );

  it('refuses a broad automatic search when the only affix has no reliable tier', async () => {
    const { check, search, lastStats } = fixture();
    const bad =
      'Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring\n--------\nItem Level: 80\n--------\n+999 to maximum Life';
    const options = { rare: 'atMost', tier: 3 };
    const result = await check(options, bad);
    expect(result).toMatchObject({
      tierEmpty: true,
      tierFallback: true,
      missingTiers: true,
      total: 0,
    });
    expect(search).not.toHaveBeenCalled();
    const life = result.filters.find((row) => row.key.endsWith('explicit.life'))!;
    expect(life.enabled).toBe(false);
    await check(options, null, [life.key]);
    expect(lastStats()).toEqual([{ id: 'explicit.life', value: { min: 999 } }]);
  });

  it.each(['Свойство-суффикс', 'Модификатор-суффикс', 'Суффикс', 'Расколотое Суффикс'])(
    'reads %s with advanced tier and side labels',
    (form) => {
      const text = ring.replace(
        'Суффикс «Саламандры» (Ранг: 7)',
        form + ' «Саламандры» (Уровень свойства: 3)',
      );
      const item = parsed(text);
      if (item.kind !== 'equipment') throw new Error('Expected ring');
      expect(item.modifiers[2]?.annotation).toMatchObject({ affix: 'suffix', tier: 3 });
    },
  );

  it.each([
    ['prefix', ['explicit.life']],
    ['suffix', ['explicit.lightning']],
    ['both', ['explicit.life', 'explicit.lightning']],
  ] as const)(
    'uses only %s with tier number no greater than the threshold',
    async (tierSide, expected) => {
      const { check, lastStats } = fixture();
      const result = await check({ rare: 'atMost', tier: 6, tierSide });
      expect(lastStats().map((row) => row.id)).toEqual(expected);
      expect(
        result.filters.find((row) => row.key.endsWith('explicit.life'))?.label,
      ).toMatch(/^T6 · /);
      expect(
        result.filters.find((row) => row.key.endsWith('explicit.lightning'))?.tooltip,
      ).toContain('Суффикс');
    },
  );

  it('groups both lines of a hybrid suffix under the same heading in RU and EN', () => {
    for (const text of [
      'Класс предмета: Кольца\nРедкость: Редкий\nВихрь\nКольцо с сапфиром\n--------\nУровень предмета: 82\n--------\n{ Суффикс "Свет" (Уровень: 1) — Мана }\n15% увеличение радиуса обзора\n21(18-22)% повышение скорости регенерации маны',
      'Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring\n--------\nItem Level: 82\n--------\n{ Suffix Modifier "Light" (Tier: 1) — Mana }\n15% increased Light Radius\n21(18-22)% increased Mana Regeneration Rate',
    ]) {
      const item = parsed(text);
      if (item.kind !== 'equipment') throw new Error('Expected equipment');
      expect(item.modifiers[0]?.annotation).toMatchObject({ affix: 'suffix', tier: 1 });
      expect(item.modifiers[1]?.annotation).toBe(item.modifiers[0]?.annotation);
      const preview = fixture().engine.preview(text, {
        rare: 'atMost',
        tier: 1,
        tierSide: 'suffix',
      });
      expect(
        preview.filters.filter((row) => row.enabled && row.label.startsWith('T1')),
      ).toHaveLength(2);
    }
  });

  it('never promotes a low item level to T1 or guesses a prefix/suffix on a merged rarity stat', () => {
    const { engine } = fixture();
    const text =
      'Item Class: Rings\nRarity: Rare\nDoom Loop\nSapphire Ring\n--------\nItem Level: 71\n--------\n+39% to Fire Resistance\n11% increased Rarity of Items found';
    const preview = engine.preview(text, { rare: 'atMost', tier: 1, tierSide: 'suffix' });
    expect(
      preview.filters.find((row) => row.label.includes('Fire Resistance')),
    ).toMatchObject({ enabled: false, label: expect.stringMatching(/^≈T2/) });
    expect(
      preview.filters.find((row) => row.label.includes('Rarity of Items')),
    ).toMatchObject({ enabled: false, label: expect.stringMatching(/^T\?/) });
    expect(preview).toMatchObject({
      tierEmpty: true,
      tierFallback: false,
      missingTiers: true,
    });
    const precise = engine.preview(text.replace('11%', '11(11-14)%'), {
      rare: 'atMost',
      tier: 2,
      tierSide: 'suffix',
    });
    expect(
      precise.filters.find((row) => row.label.includes('Rarity of Items')),
    ).toMatchObject({ enabled: true, label: expect.stringMatching(/^≈T2/) });
  });

  it('recomputes visible ticks locally when the setting changes, before a search', () => {
    const { engine, client, search } = fixture();
    const enabled = (options: PriceOptions, text = ring) =>
      engine
        .preview(text, options)
        .filters.filter((row) => row.enabled && /^\d+:/.test(row.key))
        .map((row) => row.value);
    expect(enabled({ rare: 'all' })).toEqual([25, 34, 12, 9]);
    expect(enabled({ rare: 'atLeast', tier: 6 })).toEqual([34, 12]);
    expect(enabled({ rare: 'atMost', tier: 6 })).toEqual([34, 9]);
    const ordinary = ring.replace(/^\{.+\n/gm, '').replace(/\(\d+-\d+\)/g, '');
    const options = { rare: 'atMost', tier: 2 };
    expect(enabled(options, ordinary)).toEqual([]);
    expect(engine.preview(ordinary, options)).toMatchObject({
      tierEmpty: true,
      tierFallback: false,
    });
    expect(client.getStatIndex).not.toHaveBeenCalled();
    expect(client.getLeagues).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('keeps the active search intact when previewing another item', async () => {
    const { engine, check, lastStats, search } = fixture();
    const first = await check({ rare: 'all' });
    engine.preview(ring.replace('+34', '+37'), { rare: 'atLeast', tier: 7 });
    expect(search).toHaveBeenCalledTimes(1);
    const life = first.filters.find((row) => row.key.endsWith(':explicit.life'))!;
    await check(undefined, null, [life.key]);
    expect(lastStats()).toEqual([{ id: 'explicit.life', value: { min: 34 } }]);
  });

  it('respects a threshold above all known tiers even if no stat qualifies', async () => {
    const { check, lastStats, search } = fixture();
    const result = await check({ rare: 'atLeast', tier: 9 });
    expect(result.tierEmpty).toBe(true);
    expect(search).not.toHaveBeenCalled();
    expect(result.missingTiers).toBe(false);
    expect(lastStats()).toEqual([]);
  });

  it('retains a manually chosen combined filter after enabling all individual rolls', async () => {
    const { check, lastStats } = fixture();
    const options = { rare: 'all' };
    const first = await check(options);
    const total = first.filters.find((row) => row.combinedKeys)!;
    const updated = await check(options, null, [total.key, ...total.combinedKeys!]);
    expect(lastStats()).toEqual([
      { id: 'pseudo.pseudo_total_elemental_resistance', value: { min: 46 } },
    ]);
    expect(updated.filters.find((row) => row.key === total.key)?.enabled).toBe(true);
  });

  it('includes all individual rolls once and applies the chosen tolerance', async () => {
    const { check, search, lastStats } = fixture();
    const result = await check({ rare: 'all', tolerance: 10 });
    expect(search).toHaveBeenCalledTimes(1);
    expect(result.filters.find((row) => row.combinedKeys)).toMatchObject({
      key: 'combined:elemental-resistance',
      enabled: false,
    });
    expect(lastStats()).toEqual([
      { id: 'implicit.cold', value: { min: 22.5 } },
      { id: 'explicit.life', value: { min: 30.6 } },
      { id: 'explicit.fire', value: { min: 10.8 } },
      { id: 'explicit.lightning', value: { min: 8.1 } },
    ]);
  });

  it('uses item totals only for all, preserving base selectors and original rows', () => {
    const item = parsed(
      'Item Class: Bows\nRarity: Rare\nTest\nShort Bow\n--------\nPhysical Damage: 10-30\nAttacks per Second: 1.50\n--------\nItem Level: 80',
    );
    const rows = windowsFilters(item, new StatIndex(stats, { game: 'poe2' }));
    const saved = structuredClone(rows);
    const all = pricePreset(item, rows, { rare: 'all', tolerance: 20 });
    const tiers = pricePreset(item, rows, { rare: 'atLeast', tier: 3 });
    expect(all.rows.find((row) => row.key === 'property:pdps')).toMatchObject({
      selected: true,
      min: 24,
    });
    expect(tiers.rows.find((row) => row.key === 'property:pdps')).toMatchObject({
      selected: false,
    });
    expect(tiers).toMatchObject({ tierEmpty: true });
    expect(all.rows.filter((row) => row.key.startsWith('base:'))).toEqual(
      saved.filter((row) => row.key.startsWith('base:')),
    );
    expect(rows).toEqual(saved);
  });

  it('preserves explicit choices, edited minimums and an empty requery until the next copy', async () => {
    const { check, search, lastStats } = fixture();
    const options = { rare: 'all', tolerance: 20 };
    const first = await check(options);
    const life = first.filters.find((row) => row.key.endsWith(':explicit.life'))!.key;
    await check(options, null, [life], { [life]: 23 });
    expect(lastStats()).toEqual([{ id: 'explicit.life', value: { min: 23 } }]);
    await check(options, null, [life]);
    expect(lastStats()).toEqual([{ id: 'explicit.life', value: { min: 23 } }]);
    await check(options, null, []);
    expect(lastStats()).toEqual([]);
    await check(options);
    expect(lastStats()).toHaveLength(4);
    expect(search).toHaveBeenCalledTimes(5);
  });

  it.each(['normal', 'magic', 'rare', 'unique'] as const)(
    'reads the mode for %s equipment independently',
    (rarity) => {
      const equipment = parsed(ring);
      if (equipment.kind !== 'equipment') throw new Error('Expected equipment');
      const item = { ...equipment, rarity };
      const rows = windowsFilters(item, new StatIndex(stats, { game: 'poe2' }));
      expect(pricePreset(item, rows, { [rarity]: 'all' }).strict).toBe(true);
      const smart = pricePreset(item, rows, { [rarity]: 'smart' });
      expect(smart).toMatchObject({
        strict: false,
        missingTiers: false,
        tierFallback: false,
        tierEmpty: false,
      });
      expect(smart.rows.filter((row) => row.selected).map((row) => row.key)).toEqual(
        rows.filter((row) => row.selected).map((row) => row.key),
      );
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    'preserves default selections and relaxation in %s',
    async (game) => {
      const text =
        game === 'poe2'
          ? ring
          : [
              'Item Class: Rings',
              'Rarity: Rare',
              'Vortex Loop',
              'Sapphire Ring',
              '--------',
              'Item Level: 79',
              '--------',
              '+34 to maximum Life',
              '+12% to Fire Resistance',
              '+9% to Lightning Resistance',
              '+25% to Cold Resistance (implicit)',
            ].join('\n');
      const baseline = fixture(game);
      await baseline.check(undefined, text);
      expect(baseline.search).toHaveBeenCalledTimes(game === 'poe2' ? 2 : 3);
      const configured = fixture(game);
      await configured.check(
        {
          rare: game === 'poe1' ? 'all' : 'smart',
          unique: 'all',
          magic: 'atMost',
          tier: 3,
        },
        text,
      );
      expect(configured.search.mock.calls).toEqual(baseline.search.mock.calls);
    },
  );
});
