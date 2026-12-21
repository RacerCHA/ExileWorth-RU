import { describe, expect, it, vi } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import type { EquipmentItem } from '@vaaluation/shared-types';
import {
  gearProfile,
  isGearProfile,
  gearValue,
  gearScore,
  type Comparable,
} from '../src/gearValue';
import { gearDemand } from '../src/gearDemand';
import meta from '../src/poe2-build-meta.json';

const league = 'Conquerors of Wraeclast';
const now = Date.parse(meta.capturedAt) + 60000;
const day = 86400000;
function item(raw: string): EquipmentItem {
  const result = parseItemText(raw);
  if (!result.ok || result.item.kind !== 'equipment') throw new Error('Bad test copy');
  return result.item;
}
const ring = item(
  [
    'Класс предмета: Кольца',
    'Редкость: Редкий',
    'Гнев ветра',
    'Кольцо с аметистом',
    '--------',
    'Уровень предмета: 82',
    '--------',
    '+110 к максимуму здоровья',
    '+38% к сопротивлению огню',
    '+41% к сопротивлению холоду',
  ].join('\n'),
);
function equip(category: string, base: string, ...mods: string[]) {
  return item(
    [
      'Item Class: ' + category,
      'Rarity: Rare',
      'Some rare name',
      base,
      '--------',
      'Item Level: 82',
      '--------',
      ...mods,
    ].join('\n'),
  );
}
const english = equip(
  'Rings',
  'Amethyst Ring',
  '+41% to Cold Resistance',
  '+38% to Fire Resistance',
  '+110 to maximum Life',
);
const bow = equip(
  'Bows',
  'Crude Bow',
  '+4 to Level of all Projectile Skills',
  '15% increased Attack Speed',
  '120% increased Physical Damage',
);
const rates: Record<string, number> = { regal: 1, transmute: 0.1, aug: 0.2, alch: 1.6 };
const rate = (currency: string) => rates[currency];
function history(
  source: EquipmentItem,
  prices: number[] = [5, 6, 6, 7, 8],
  extra: Partial<Comparable> = {},
): Comparable[] {
  const profile = gearProfile(source);
  if (!profile) throw new Error('Unsupported profile');
  return prices.map((price) => ({ profile, league, price, at: now - 600, ...extra }));
}
const value = (source: EquipmentItem, comparables: Comparable[] = [], name = league) =>
  gearValue(source, name, { rate, comparables, now });

describe('Explanations and model popularity', () => {
  const model = (
    source: EquipmentItem,
    name = league,
    at = now,
    comparables: Comparable[] = [],
  ) =>
    gearValue(source, name, {
      rate: (orb) => (orb === 'chaos' ? 11 : orb === 'divine' ? 310 : rate(orb)),
      comparables,
      now: at,
    });

  it('explains each whole point including numeric tiers, combat properties and combinations', () => {
    const result = model(bow);
    expect(result).toMatchObject({
      basis: 'model',
      buildFit: expect.any(Number),
      buildDate: '20.12.2026',
      share: 4.636,
    });
    expect(result.buildFit).toBeGreaterThan(50);
    expect(result.buildFit).toBeLessThanOrEqual(100);
    expect(result.factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'roll',
          label: expect.stringMatching(/умений.*\+4.*T1/),
        }),
        expect.objectContaining({
          kind: 'combo',
          label: expect.stringMatching(/скорость атак/),
        }),
        expect.objectContaining({ kind: 'base', label: expect.stringMatching(/82/) }),
        expect.objectContaining({ kind: 'build' }),
      ]),
    );
    const capped = {
      ...bow,
      modifiers: [...bow.modifiers, ...bow.modifiers, ...bow.modifiers],
      properties: { physicalDps: 850, totalDps: 950 },
    };
    expect(model(capped).score).toBe(100);
    for (const gear of [bow, ring, capped, { ...bow, rarity: 'magic' as const }]) {
      const { score, factors } = model(gear);
      expect(factors!.every((f) => f.points > 0 && Number.isInteger(f.points))).toBe(
        true,
      );
      expect(factors!.reduce((sum, f) => sum + f.points, 0)).toBe(score);
      expect(score).toBeGreaterThan(0);
      expect(score).toBeLessThanOrEqual(100);
    }
    expect(model(ring).factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringMatching(/огню.*38%/) }),
        expect.objectContaining({ label: expect.stringMatching(/холоду.*41%/) }),
      ]),
    );
    expect(model(ring).buildBonusPct).toBeUndefined();
  });
  it('counts this league’s build once, never marks up listings and never carries it to stale or foreign leagues', () => {
    const live = model(bow);
    const neutral = model(bow, 'Standard');
    const build = live.factors!.find((f) => f.kind === 'build')!;
    expect(live.factors!.filter((f) => f.kind !== 'build')).toEqual(neutral.factors);
    expect(live.score - neutral.score).toBe(build.points);
    expect(live.low!).toBeGreaterThan(neutral.low!);
    expect(live.high!).toBeGreaterThan(neutral.high!);
    // Both scores are on the chaos-to-divine segment of the scale.
    const boost = (310 / 11) ** (build.points / 38);
    expect(live.buildBonusPct).toBe(Math.round(100 * (boost - 1)));
    const sparse = model(bow, league, now, history(bow, [30]));
    expect(sparse.buildBonusPct).toBe(Math.round(100 * (Math.sqrt(boost) - 1)));
    for (const outside of [
      model(bow, league, now + 36 * day),
      model(bow, league, now - day),
      neutral,
    ]) {
      expect(outside.score).toBe(neutral.score);
      expect(outside.low).toBe(neutral.low);
      expect(outside.high).toBe(neutral.high);
      expect(outside.build).toBeUndefined();
      expect(outside.buildBonusPct).toBeUndefined();
      expect(outside.share).toBeUndefined();
      expect(outside.buildFit).toBeUndefined();
    }
    const observed = model(bow, league, now, history(bow, [80, 90, 90, 95, 120]));
    expect(observed).toMatchObject({
      basis: 'listings',
      low: 90,
      high: 95,
      score: live.score,
    });
    expect(observed.buildBonusPct).toBeUndefined();
  });
  it('recognises tier, DPS, slot, inherent defences and level without rewarding the same hybrid twice', () => {
    const weapon = (dps: number) => ({ ...bow, properties: { totalDps: dps } });
    expect(model(weapon(650)).low!).toBeGreaterThan(model(weapon(120)).low!);
    expect(model(weapon(650)).factors!.some((f) => f.label === '650 DPS')).toBe(true);
    const boots = equip(
      'Boots',
      'Rawhide Boots',
      '+120 to Evasion Rating',
      '+106 to maximum Life',
    );
    const body = equip(
      'Body Armours',
      'Leather Vest',
      '+120 to Evasion Rating',
      '+106 to maximum Life',
    );
    // The automatic ladders for the two slots differ. Hold tiers fixed
    // here so this comparison measures only the slot-specific weight.
    const sameTier = (gear: EquipmentItem) => ({
      ...gear,
      modifiers: gear.modifiers.map((m) => ({
        ...m,
        annotation: { affix: 'prefix' as const, name: 'Test', tags: [], tier: 2 },
      })),
    });
    expect(model(sameTier(body)).score).toBeGreaterThan(model(sameTier(boots)).score);
    expect(model({ ...boots, baseDefencePercentile: 98 }).score).toBeGreaterThan(
      model(boots).score,
    );
    expect(model({ ...boots, itemLevel: 45 }).low!).toBeLessThan(model(boots).low!);
    const hybrid = (tier: number) => {
      const annotation = { affix: 'prefix' as const, name: 'Hybrid', tags: [], tier };
      return { ...boots, modifiers: boots.modifiers.map((m) => ({ ...m, annotation })) };
    };
    expect(model(hybrid(1)).factors!.filter((f) => f.kind === 'roll')).toHaveLength(1);
    expect(model(hybrid(1)).score).toBeGreaterThan(model(hybrid(6)).score);
    expect(model(hybrid(1)).low!).toBeGreaterThan(model(hybrid(6)).low!);
    expect(
      model(equip('Rings', 'Amethyst Ring', '15% increased Attack Speed')).build,
    ).toBeUndefined();
  });
});

describe('PoE 2 build fit', () => {
  it('uses the matching public ladder only and keeps the snapshot date visible', () => {
    const result = value(bow);
    expect(result.build).toContain('Снайпер');
    expect(result.share).toBeCloseTo(6.1 * 0.76);
    expect(result.reason).toMatch(/атак|уровни/);
    expect(result.source).toContain('9SKY');
    expect(value(bow, [], '  Завоеватели Рэкласта ').build).toBe(result.build);
    expect(value(bow, [], 'Unknown league').build).toBeUndefined();
    expect(gearDemand(bow, league, now + 36 * day).build).toBeUndefined();
    expect(result.score).toBeGreaterThan(value(bow, [], 'Unknown league').score);
    // Resistances alone are useful, but not proof that a character uses a specific build.
    expect(value(ring).build).toBeUndefined();
  });
  it('differentiates popular setups, ranks complementary rolls and recognises low tier movement boots', () => {
    const sword = equip(
      'One Hand Swords',
      'Shortsword',
      '130% increased Physical Damage',
      '18% increased Attack Speed',
    );
    const caster = equip(
      'Wands',
      'Withered Wand',
      '+3 to Level of all Physical Spell Skills',
      '20% increased Cast Speed',
      '85% increased Spell Damage',
    );
    const summons = equip(
      'Sceptres',
      'Shrine Sceptre',
      '+4 to Level of all Minion Skills',
      '25% increased Spirit',
    );
    expect(value(sword).build).toContain('Мастер оружия');
    expect(value(caster).build).toContain('Маг крови');
    expect(
      value(
        equip(
          'Staves',
          'Icicle Staff',
          '+3 to Level of all Cold Spell Skills',
          '70% increased Cold Damage',
        ),
      ).build,
    ).toContain('Ткач бурь');
    expect(
      value(
        equip(
          'Staves',
          'Rending Staff',
          '+3 to Level of all Chaos Spell Skills',
          '70% increased Chaos Damage',
        ),
      ).build,
    ).toContain('Лич');
    expect(value(summons).build).toContain('Инферналист');
    const boots = (speed: number) =>
      equip(
        'Boots',
        'Rawhide Boots',
        speed + '% increased Movement Speed',
        '+110 to maximum Life',
        '+40% to Cold Resistance',
      );
    expect(value(boots(35)).score).toBeGreaterThan(value(boots(10)).score);
    expect(gearScore(bow, league)).toBeGreaterThan(
      gearScore({ ...bow, modifiers: bow.modifiers.slice(1) }, league),
    );
    expect(value({ ...ring, identified: false })).toMatchObject({
      score: 0,
      confidence: 'none',
    });
  });
  it('does not pass private text, player names or generated rare names into local asks', () => {
    const copy = gearProfile(ring);
    expect(copy).toEqual(gearProfile(english));
    expect(JSON.stringify(copy)).not.toMatch(
      /Гнев ветра|Редкость|сопротивлению|maximum Life/i,
    );
    expect(isGearProfile(JSON.parse(JSON.stringify(copy)))).toBe(true);
    for (const bad of [
      { ...copy, level: -1 },
      { ...copy, stats: [['leak', 'raw']] },
      { ...copy, stats: [], totals: [NaN] },
      { ...copy, occupied: [2, 4] },
      { ...copy, occupied: [1, 1, 1] },
      { ...copy, quality: '20' },
      { ...copy, crit: -1 },
      { ...copy, unique: 'rare name' },
      null,
      {},
    ])
      expect(isGearProfile(bad)).toBe(false);
  });
});

describe('Offline asking-price estimate', () => {
  it('uses the middle half, not outliers, and increases confidence only on consistent comparable prices', () => {
    const spy = vi.fn(rate);
    const result = gearValue(ring, league, {
      now,
      comparables: history(english, [1, 5, 6, 6, 6, 7, 7, 700]),
      rate: spy,
    });
    expect(result).toMatchObject({
      basis: 'listings',
      low: 6,
      high: 7,
      sample: 8,
      confidence: 'high',
    });
    expect(spy).not.toHaveBeenCalled();
    const similar = equip(
      'Rings',
      'Amethyst Ring',
      '+43% to Cold Resistance',
      '+37% to Fire Resistance',
      '+115 to maximum Life',
    );
    expect(value(ring, history(similar))).toMatchObject({
      basis: 'listings',
      sample: 5,
      confidence: 'medium',
    });
    expect(value(ring, history(similar, [3, 4, 5]))).toMatchObject({
      basis: 'listings',
      sample: 3,
      confidence: 'low',
    });
  });
  it('will not suggest that the original item prices a crafted variant with an extra mod', () => {
    const withChaos = {
      ...ring,
      modifiers: [
        ...ring.modifiers,
        { type: 'explicit' as const, text: '+24% to Chaos Resistance' },
      ],
    };
    expect(value(withChaos, history(ring))).toMatchObject({
      basis: 'materials',
      confidence: 'low',
      low: 1.6,
      high: 2.3,
    });
    expect(value(ring, history(withChaos)).confidence).toBe('low');
  });
  it('does not value a three-affix amethyst ring using full, different bases', () => {
    const listing = equip(
      'Rings',
      'Ruby Ring',
      '+23% to Fire Resistance (implicit)',
      '+108 to maximum Life',
      '+40% to Cold Resistance',
      '+39% to Fire Resistance',
      '+21 to Dexterity',
      '+62 to maximum Mana',
      'Adds 8 to 13 Cold Damage to Attacks',
    );
    const offers = history(listing, [3, 4, 4, 4, 4, 4, 5, 5, 5, 8]);
    expect(value(ring, offers).basis).not.toBe('listings');
    expect(value(ring, [...offers, ...history(ring, [1, 1, 1, 1, 1])])).toMatchObject({
      confidence: 'medium',
      low: 1,
      high: 1,
      sample: 5,
    });
    const implicit = (text: string) => ({
      ...ring,
      baseType: 'Sapphire Ring',
      modifiers: [{ type: 'implicit' as const, text }, ...ring.modifiers],
    });
    const sapphire = implicit('+25% to Cold Resistance');
    expect(value(sapphire, offers).basis).not.toBe('listings');
    const close = { ...listing, modifiers: listing.modifiers.slice(0, 4) };
    const near = history(close);
    expect(value(sapphire, near)).toMatchObject({
      basis: 'listings',
      confidence: 'low',
      sample: 5,
    });
    expect(value(sapphire, near).source).toContain('другая база');
    expect(value(sapphire, near.slice(1)).basis).not.toBe('listings');
    expect(value(ring, near).basis).not.toBe('listings');
    expect(value(implicit('+12% to Chaos Resistance'), near).basis).not.toBe('listings');
    const premium = {
      ...listing,
      modifiers: [
        ...listing.modifiers.slice(0, -1),
        { type: 'explicit' as const, text: '+4 to Level of all Spell Skills' },
      ],
    };
    expect(value(ring, history(premium)).basis).not.toBe('listings');
    const missing = {
      ...listing,
      modifiers: listing.modifiers.filter((m) => !m.text.includes('maximum Life')),
    };
    expect(value(ring, history(missing)).basis).not.toBe('listings');
  });
  it('keeps a close elemental swap or one extra ordinary roll separate from precise asks', () => {
    const alternate = equip(
      'Rings',
      'Amethyst Ring',
      '+41% to Lightning Resistance',
      '+37% to Fire Resistance',
      '+108 to maximum Life',
    );
    const swapped = history(alternate, [5, 6, 6, 7, 7]);
    expect(value(ring, swapped)).toMatchObject({
      basis: 'listings',
      confidence: 'low',
      sample: 5,
      low: 6,
      high: 7,
    });
    expect(value(ring, swapped).source).toContain('стихия');
    const withMod = (text: string) => ({
      ...ring,
      modifiers: [...ring.modifiers, { type: 'explicit' as const, text }],
    });
    const mana = history(withMod('+62 to maximum Mana'));
    expect(value(ring, mana)).toMatchObject({
      basis: 'listings',
      confidence: 'low',
      sample: 5,
    });
    expect(value(ring, mana).source).toContain('доп. свойство');
    // Two distinct kinds of approximation do not make five reliable neighbours.
    expect(value(ring, [...mana.slice(2), ...swapped.slice(3)]).basis).not.toBe(
      'listings',
    );
    expect(value(ring, [...mana, ...history(ring, [30, 33])]).basis).not.toBe('listings');
    for (const text of [
      '+21 to Dexterity',
      '+20% to Chaos Resistance',
      '+3 to Level of all Spell Skills',
    ]) {
      expect(value(ring, history(withMod(text))).basis).not.toBe('listings');
    }
  });
  it('respects occupied sides, sockets, critical chance, premium rolls and complete DPS', () => {
    const profile = gearProfile(english)!;
    expect(profile.occupied).toEqual([1, 2]);
    for (const change of [
      { occupied: [2, 1] as const },
      { occupied: [2, 3] as const },
      { sockets: 1 },
      { crit: 7 },
      { quality: 20 },
      { totals: [0, 0, 0, 0, 50, 80, 0] },
    ]) {
      expect(
        value(ring, history(english, undefined, { profile: { ...profile, ...change } }))
          .basis,
      ).not.toBe('listings');
    }
    const other = (level: number, speed: number) =>
      equip(
        'Bows',
        'Crude Bow',
        '+' + level + ' to Level of all Projectile Skills',
        speed + '% increased Attack Speed',
        '120% increased Physical Damage',
      );
    expect(value(bow, history(other(3, 15))).basis).not.toBe('listings');
    expect(value(bow, history(other(4, 11))).basis).not.toBe('listings');
    expect(value(bow, history(other(4, 14))).basis).toBe('listings');
  });
  it('prioritizes recent asks and refuses stale certainty or a split four-seller market', () => {
    const lastNight = history(english, Array(12).fill(100), { at: now - day * 0.8 });
    const newAsks = history(english, [5, 6, 7]);
    expect(value(ring, [...lastNight, ...newAsks])).toMatchObject({
      basis: 'listings',
      low: 5,
      high: 7,
      sample: 3,
      confidence: 'low',
    });
    expect(value(ring, lastNight).confidence).toBe('low');
    const relisted = history(english, Array(10).fill(40), { indexed: now - 3 * day });
    expect(value(ring, relisted).confidence).toBe('low');
    expect(value(ring, [...newAsks, ...relisted])).toMatchObject({
      low: 5,
      high: 7,
      sample: 3,
    });
    expect(value(ring, history(ring, [1, 10, 10, 100])).basis).not.toBe('listings');
    expect(value(ring, history(ring, [1, 1, 1, 5, 5, 5])).basis).not.toBe('listings');
  });
  it('rejects stale, mixed-league, invalid, sparse or contradictory offers and wrong states or rolls', () => {
    const historyOf = [
      ...history(ring, [1, 2]),
      ...history(ring, [0, -1, NaN]),
      ...history(ring, undefined, { at: now - day }),
      ...history(ring, undefined, { at: now + 1 }),
      ...history(ring, undefined, { league: 'Standard' }),
      ...history(bow),
      ...history({ ...ring, corrupted: true }),
      ...history({ ...ring, rarity: 'magic' }),
      ...history(
        equip(
          'Rings',
          'Amethyst Ring',
          '+7% to Cold Resistance',
          '+6% to Fire Resistance',
          '+14 to maximum Life',
        ),
      ),
    ];
    expect(value(ring, historyOf)).toMatchObject({
      basis: 'materials',
      low: 1.3,
      high: 1.3,
    });
    expect(value(ring, history(ring, [1, 10, 200])).basis).toBe('materials');
    expect(
      value(ring, history(ring, undefined, { league: 'SSF' }), 'SSF').basis,
    ).not.toBe('listings');
  });
  it('does not compare different unique variants even on the same base', () => {
    const unique = { ...english, rarity: 'unique' as const, name: 'A named item' };
    const unrelated = [
      ...history({ ...unique, name: 'Another unique' }),
      ...history({ ...unique, modifiers: unique.modifiers.slice(1) }),
      ...history({ ...unique, corrupted: true }),
    ];
    expect(value(unique, unrelated)).toMatchObject({
      basis: 'demand',
      confidence: 'none',
    });
    expect(value(unique, history(unique)).basis).toBe('listings');
  });
  it('prices one materials attempt separately, with no made-up conversion for unknown rates', () => {
    expect(value(ring).source).toContain('Сферы');
    const missing = gearValue(ring, league, {
      now,
      comparables: [],
      rate: () => undefined,
    });
    expect(missing.basis).toBe('demand');
    expect(missing.low).toBeUndefined();
    expect(value({ ...ring, mirrored: true }).basis).toBe('demand');
    expect(value({ ...ring, sanctified: true }).basis).toBe('demand');
    const normal = { ...ring, rarity: 'normal' as const, modifiers: [] };
    expect(value(normal).basis).toBe('demand');
    expect(value(normal, history({ ...normal, itemLevel: 80 })).basis).toBe('demand');
    expect(value(normal, history(normal)).basis).toBe('listings');
  });
});
