import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { gearProfile, gearValue } from '../src/gearValue';

function sample(slot: 'Boots' | 'Rings', extra: string[], speed = 30) {
  const boots = slot === 'Boots';
  const parsed = parseItemText(
    [
      'Item Class: ' + slot,
      'Rarity: Rare',
      'Test Item',
      boots ? 'Rawhide Boots' : 'Ruby Ring',
      '--------',
      'Item Level: 82',
      '--------',
      boots ? speed + '% increased Movement Speed' : '+78 to maximum Mana',
      '+110 to maximum Life',
      '+38% to Fire Resistance',
      ...extra,
    ].join('\n'),
  );
  if (!parsed.ok || parsed.item.kind !== 'equipment') throw new Error('test item');
  const profile = gearProfile(parsed.item);
  if (!profile?.grade) throw new Error('missing price grade');
  const result = gearValue(parsed.item, 'Standard', {
    comparables: [],
    rate: (orb) => (orb === 'chaos' ? 11 : orb === 'divine' ? 310 : undefined),
  });
  expect(result.basis).toBe('model');
  return { grade: profile.grade, price: result.suggested! };
}

describe('Ordinary life and resistance gear', () => {
  for (const slot of ['Boots', 'Rings'] as const) {
    it('keeps weak utility rolls in the entry price band for ' + slot, () => {
      const plain = sample(slot, []);
      const utility = sample(slot, ['+18 to Dexterity']);
      expect(utility.grade).toBeGreaterThanOrEqual(plain.grade);
      expect(utility.price).toBeLessThan(11);
      for (const extra of ['+36% to Cold Resistance', '+22% to Chaos Resistance']) {
        const protectedRoll = sample(slot, [extra]);
        expect(protectedRoll.price).toBeGreaterThan(11);
        expect(protectedRoll.grade).toBeGreaterThan(utility.grade);
      }
    });
  }
  it('protects top movement speed and a tier-one ring attribute', () => {
    expect(sample('Boots', [], 35).price).toBeGreaterThan(11);
    expect(sample('Rings', ['+32 to Intelligence']).price).toBeGreaterThan(11);
  });
});
