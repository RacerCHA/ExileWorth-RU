import { expect, it } from 'vitest';
import {
  missingRune,
  hasStackPrefix,
  mergeStackReads,
  thaneStack,
} from '../src/runeshape-rows.cjs';

function merge(strips: string[][], frames: string[][] = []) {
  return [
    ...mergeStackReads(
      strips.map((row) => new Set(row)),
      frames.map((page) => new Set(page)),
    ),
  ];
}

it('resolves conflicting enlarged digits with a full-frame read of the same offer', () => {
  const strips = [
    ['1x Rune of Accumulation', '11x rune of accumulation'],
    ['8x Regal Orb', '3x Regal Orb'],
  ];
  expect(merge(strips)).toEqual(['?x rune of accumulation', '?x regal orb']);
  expect(merge(strips, [['1x Rune of Accumulation', '3x regal orb']])).toEqual([
    '1x Rune of Accumulation',
    '3x Regal Orb',
  ]);
  // The larger count can also be correct.
  expect(merge(strips, [['11x Rune of Accumulation', '8x Regal Orb']])).toEqual([
    '11x rune of accumulation',
    '8x Regal Orb',
  ]);
});

it('withholds the total if a single physical row still has contradictory counts', () => {
  const strip = ['3x Regal Orb', '8x Regal Orb'];
  for (const pages of [
    [strip],
    [['3x Regal Orb'], ['8x Regal Orb'], ['8x Regal Orb']],
    [['4x Regal Orb']],
  ])
    expect(merge([strip], pages)).toEqual(['?x regal orb']);
  expect(merge([], [['3x Regal Orb'], ['8x Regal Orb']])).toEqual(['?x regal orb']);
});

it('keeps genuine repeated offers on different rows, including on a mixed panel', () => {
  const offers = [6, 4].flatMap((n) =>
    ["Blacksmith's Whetstone", "Arcanist's Etcher", "Armourer's Scrap"].map(
      (name) => n + 'x ' + name,
    ),
  );
  expect(
    merge(
      offers.map((label) => [label]),
      [["8x Armourer's Scrap"]],
    ),
  ).toEqual(offers);
  expect(merge([], [offers])).toEqual(offers);
  const tiers = [
    '1x Greater Storm Rune',
    '2x Storm Rune',
    '1x Thaumaturgic Flux (Level 17)',
    '3x Thaumaturgic Flux (Level 7)',
  ];
  expect(merge(tiers.map((label) => [label]))).toEqual(tiers);
});

it('recovers full Thane names between icon fragments and the parchment border', () => {
  expect(thaneStack("CH dl Hadid 1% | 1X Thane Girt's Rune of Wildness ey")).toBe(
    "1x Thane Girt's Rune of Wildness",
  );
  expect(thaneStack('1x Thane Myrk’s Rune of Summer fit')).toBe(
    "1x Thane Myrk's Rune of Summer",
  );
  expect(thaneStack('Ix Thane Grannells Rune of Mastery')).toBe(
    "1x Thane Grannell's Rune of Mastery",
  );
  expect(thaneStack("x Thane Grannell's Rune of Mastery")).toBeUndefined();
  expect(thaneStack("1x Thane Girt's Rune of Mastery")).toBeUndefined();
  expect(thaneStack("1x Thane Girt's Rune of Wildness - 1.09 ex total")).toBeUndefined();
});

it('does not send the left half of a lone x to digit recovery', () => {
  const pixels = new Uint8Array(64 * 29);
  for (const factor of [0.93, 1, 1.06]) {
    pixels.fill(230 * factor);
    for (let y = 0; y < 10; y++) {
      const row = (y + 8) * 64;
      pixels[row + 8 + y] = pixels[row + 17 - y] = 30;
      pixels.fill(30, row + 23, row + 40);
    }
    expect(hasStackPrefix(pixels, 64, 0, 0, 29, 41)).toBe(false);
    // Both a thin leading 1 and a wider digit before the x are valid.
    for (const width of [2, 8]) {
      const stack = pixels.slice();
      for (let y = 0; y < 29; y++) {
        stack.copyWithin(y * 64 + 16, y * 64 + 8, y * 64 + 56);
        stack.fill(230, y * 64, y * 64 + 16);
        if (y >= 6 && y < 18) stack.fill(30, y * 64 + 13 - width, y * 64 + 13);
      }
      expect(hasStackPrefix(stack, 64, 0, 0, 29, 41)).toBe(true);
    }
  }
});

it('retains only known rune names for unit pricing when the count is hidden', () => {
  expect(missingRune('x Rune of Accumulation')).toBe('Rune of Accumulation');
  expect(missingRune('× Rune of Accumulation I')).toBe('Rune of Accumulation');
  expect(missingRune('x Rune of Accum')).toBeUndefined();
  expect(missingRune('3x Rune of Accumulation')).toBeUndefined();
});
