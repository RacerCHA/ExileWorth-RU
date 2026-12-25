import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import {
  gearProfile,
  gearValue,
  type Comparable,
  type GearProfile,
} from '../src/gearValue';
import {
  adjustment,
  describe as features,
  type GearCalibration,
} from '../src/gearLearning';
import { priceScale } from '../src/gearModel';
import model from '../src/gear-calibration.json';

const day = 86400000;
const now = model.observed + 1000;
const rate = (currency: string) =>
  currency === 'chaos' ? 13 : currency === 'divine' ? 314 : undefined;
const midpoint = priceScale(13, 314);
const league = 'Standard';

function ring(base: string, ...mods: string[]) {
  const result = parseItemText(
    [
      'Item Class: Rings',
      'Rarity: Rare',
      'Rare Item',
      base,
      '--------',
      'Item Level: 80',
      '--------',
      ...mods,
    ].join('\n'),
  );
  if (!result.ok || result.item.kind !== 'equipment') throw new Error('test copy');
  return result.item;
}
const item = ring(
  'Ruby Ring',
  '+117 to maximum Life',
  '+39% to Fire Resistance',
  '+25 to Strength',
);
const profile = gearProfile(item)!;
const point = features(profile)!;
const prior: GearCalibration = {
  league,
  observed: now,
  cohorts: [{ ...point, observed: now, size: 9, bias: Math.log(3) }],
};
function quote(comparables: Comparable[], calibration?: GearCalibration) {
  return gearValue(item, league, {
    rate,
    now,
    comparables,
    ...(calibration ? { calibration } : {}),
  });
}

function samples(prices: number[], exact = false): Comparable[] {
  return prices.map((price, i) => ({
    price,
    league,
    key: 'seller-' + i,
    at: now - 1000,
    indexed: now - 5000,
    profile: exact
      ? profile
      : gearProfile(
          ring(
            'Sapphire Ring',
            '+' + (110 + i) + ' to maximum Life',
            '+36% to Cold Resistance',
            '+25 to Dexterity',
          ),
        )!,
  }));
}
const warm = samples([31, 32, 34, 32, 31, 34]);

describe('Offline gear calibration', () => {
  it('uses the same currency scale before and after the bend points', () => {
    expect([0, 15, 42, 80, 100, 110].map(midpoint)).toEqual([
      0.25, 1, 13, 314, 2512, 5024,
    ]);
  });

  it('applies a bounded correction to model only, preserving uncertainty and utility', () => {
    const cold = quote([]);
    const adjusted = quote([], prior);
    expect(adjusted.source).toContain('калибровка');
    expect(adjusted).toMatchObject({
      basis: 'model',
      confidence: 'low',
      score: cold.score,
    });
    expect(adjusted.suggested!).toBeGreaterThan(cold.suggested!);
    expect(adjusted.suggested!).toBeLessThan(3 * cold.suggested!);
    expect(adjusted.buildBonusPct).toEqual(cold.buildBonusPct);
    expect(adjusted.sample).toBeUndefined();
    const direct = samples([10, 11, 11, 12, 13], true);
    expect(quote(direct, prior)).toEqual(quote(direct));
    expect(quote(direct, prior)).toMatchObject({ basis: 'listings', suggested: 11 });
    expect(
      gearValue(item, league, {
        rate,
        now,
        comparables: warm,
        calibration: prior,
        exactOnly: true,
      }).basis,
    ).not.toBe('model');
  });

  it('won’t use a future, expired, different league or undersized cohort', () => {
    const cohort = prior.cohorts[0]!;
    for (const candidate of [
      { ...prior, observed: now + 1 },
      { ...prior, league: 'Hardcore' },
      { ...prior, cohorts: [{ ...cohort, observed: now - day * 7 - 1 }] },
      { ...prior, cohorts: [{ ...cohort, size: 2 }] },
      { ...prior, cohorts: [{ ...cohort, observed: now + 1 }] },
      { ...prior, cohorts: [{ ...cohort, type: 'belt' }] },
      {
        ...prior,
        cohorts: [
          { ...cohort, features: cohort.features.map((x, i) => (i === 0 ? x + 2 : x)) },
        ],
      },
    ])
      expect(quote([], candidate)).toEqual(quote([]));
  });

  it('isolates premium families and levels, even with similar grades', () => {
    const premium = (id: string, n: number): GearProfile => ({
      ...profile,
      stats: [...profile.stats, [id, [n], 'premium']],
    });
    const plus3 = premium('1111111111111111', 3);
    const cohort = { ...prior.cohorts[0]!, ...features(plus3)! };
    const apply = (p: GearProfile) =>
      adjustment(p, league, now, midpoint, [], { ...prior, cohorts: [cohort] });
    expect(apply(plus3)?.multiplier).toBeGreaterThan(1);
    expect(apply(premium('1111111111111111', 2))).toBeUndefined();
    expect(apply(premium('2222222222222222', 3))).toBeUndefined();
    expect(apply({ ...plus3, flags: 1 })).toBeUndefined();
    expect(apply({ ...plus3, rarity: 'magic' })).toBeUndefined();
    expect(apply({ ...plus3, level: 0 })).toBeUndefined();
  });

  it('ships only anonymous aggregate features with valid ranges', () => {
    expect(model.cohorts.length).toBeGreaterThan(0);
    for (const c of model.cohorts) {
      expect(c.size).toBeGreaterThanOrEqual(3);
      expect(c.observed).toBeLessThan(model.observed);
      expect(c.features).toHaveLength(point.features.length);
      expect(c.features.every(Number.isFinite)).toBe(true);
      expect(Math.abs(c.grade / 20 - c.features[0]!)).toBeLessThan(0.00001);
      expect(Object.keys(c).sort()).toEqual([
        'bias',
        'features',
        'grade',
        'observed',
        'signature',
        'size',
        'type',
      ]);
    }
  });
});

describe('Online gear learning from cached comparable offers', () => {
  it('uses only distinct nearby sellers and trims an extreme listing', () => {
    const learned = quote(warm);
    const cold = quote([]);
    expect(learned.source).toContain('обучение по ценам за 12 ч');
    expect(learned.basis).toBe('model');
    expect(learned.confidence).toBe('low');
    expect(learned.suggested!).toBeGreaterThan(cold.suggested!);
    expect(learned.suggested!).toBeLessThan(34);
    expect(quote(samples([31, 32, 34, 32, 31, 34, 99999]))).toEqual(learned);
    expect(quote([...warm, ...warm, ...warm])).toEqual(learned);
    expect(quote(samples([1, 1, 1, 1, 1, 1])).suggested!).toBeLessThan(cold.suggested!);
    expect(
      quote(samples([100000, 100000, 100000, 100000, 100000])).suggested!,
    ).toBeLessThan(8 * cold.suggested!);
  });

  it('abstains when seller coverage, grade, consistency or freshness is insufficient', () => {
    const cold = quote([]);
    for (const unavailable of [
      warm.slice(0, 4),
      samples([1, 1, 1, 99, 99, 99]),
      warm.map((x) => ({ ...x, key: 'same seller' })),
      warm.map((x) => ({ ...x, key: '' })),
      warm.map((x) => ({ ...x, league: 'Hardcore' })),
      warm.map((x) => ({ ...x, at: now - day / 2 - 1 })),
      warm.map((x) => ({ ...x, at: now + 1 })),
      warm.map((x) => ({ ...x, indexed: now - day })),
      warm.map((x) => ({ ...x, indexed: now + 1 })),
      warm.map((x) => ({ ...x, indexed: NaN })),
      warm.map((x) => ({ ...x, price: NaN })),
      warm.map((x) => ({ ...x, profile: { ...x.profile, grade: profile.grade! + 19 } })),
      warm.map((x) => ({ ...x, profile: { ...x.profile, flags: 1 } })),
      warm.map((x) => ({
        ...x,
        profile: { ...x.profile, stats: [] as GearProfile['stats'], grade: NaN },
      })),
    ])
      expect(quote(unavailable)).toEqual(cold);
  });
});
