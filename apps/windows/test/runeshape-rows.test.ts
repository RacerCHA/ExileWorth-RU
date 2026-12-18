import { expect, it } from 'vitest';
import {
  currencyStack,
  needsCurrencyRetry,
  needsSagaRetry,
  findRows,
  confirmedPanel,
  completeBands,
  nativeCandidates,
  nativeMatches,
} from '../src/runeshape-rows.cjs';

it('prefers six full parchment rows over twelve bands split by dark text', () => {
  const width = 1920;
  const pixels = new Uint8Array(width * 1080);
  for (let i = 0; i < 6; i++) {
    const top = 290 + i * 47;
    for (let y = 0; y < 39; y++) {
      const offset = (top + y) * width;
      pixels.fill(230, offset + 450, offset + 970);
      if (y >= 15 && y < 24) pixels.fill(40, offset + 750, offset + 950);
    }
  }
  const rows = findRows(width, 1080, pixels);
  expect(rows).toHaveLength(6);
  expect(rows[0]).toMatchObject({ top: 290, end: 329 });
});

it('preserves currency stacks, tiers and quantities across OCR passes', () => {
  expect(currencyStack(['6x Blacksmith’s Whetstone', '6x Blacksmiths Whetstone'])).toBe(
    "6x Blacksmith's Whetstone",
  );
  expect(currencyStack(['4x Blacksmiths Whetstone'])).toBe("4x Blacksmith's Whetstone");
  expect(currencyStack(["6x Arcanist's Etcher", "Gx Arcanist's Etcher"])).toBe(
    "6x Arcanist's Etcher",
  );
  expect(currencyStack(["4× Armourer's Scrap"])).toBe("4x Armourer's Scrap");
  expect(currencyStack(['2x Greater Exalted Orb'])).toBe('2x Greater Exalted Orb');
  expect(currencyStack(['2x Greater Exalted Orb', '2x Exalted Orb'])).toBeNull();
  expect(currencyStack(['4x Chaos Orb', '6x Chaos Orb'])).toBeNull();
  expect(currencyStack(["x Armourer's Scrap", '4x Arcanists Etchen'])).toBeUndefined();
});

const mixed = [
  '1x Rune of Accumulation',
  '1x Rune of Liberation',
  '1x Rune of the Hunt',
  '1x Thaumaturgic Flux (Level 17)',
  '3x Regal Orb',
];

function verify(raw: string[], contrast = raw) {
  return confirmedPanel(
    raw.map((_, i) => i),
    (i: number, second: boolean) => (second ? contrast[i] : raw[i]),
  );
}

it('accepts only two matching reads of every distinct mixed reward', () => {
  expect(
    verify(
      mixed,
      mixed.map((row) => row + ' |'),
    ),
  ).toEqual(mixed);
  const gems = [
    'Support: Healing Runes',
    'Skill Level 17: Skyfall',
    '2x Greater Storm Rune',
  ];
  expect(verify(gems)).toEqual(gems);
  expect(verify([...mixed, mixed[0]!])).toBeUndefined();
  expect(verify(['1x Chaos Orb', '2x Regal Orb', '3x Divine Orb'])).toBeUndefined();
});

it('keeps the full scan for conflicting quantities, tiers, levels and uncertain labels', () => {
  for (const [first, second] of [
    ['3x Regal Orb', '8x Regal Orb'],
    ['1x Greater Storm Rune', '1x Storm Rune'],
    ['1x Thaumaturgic Flux (Level 17)', '1x Thaumaturgic Flux (Level 7)'],
    ['Skill Level 17: Skyfall', 'Skill Level 7: Skyfall'],
  ]) {
    expect(
      verify([first!, ...mixed.slice(0, 2)], [second!, ...mixed.slice(0, 2)]),
    ).toBeUndefined();
  }
  for (const incomplete of [
    'x Regal Orb',
    'Ix Storm Rune',
    'Skill: Skyfall',
    '1x Rune of the Hun',
    '1x Unknown Rune',
  ]) {
    expect(verify([...mixed, incomplete])).toBeUndefined();
  }
});

it('rejects missing bands, clipped edges and unaccounted parchment', () => {
  const pixels = new Uint8Array(300 * 300);
  const boxes = [40, 88, 136, 184].map((top) => ({
    top,
    end: top + 40,
    size: 40,
    right: 280,
  }));
  expect(completeBands(boxes, 300, 300, pixels)).toBe(true);
  expect(completeBands(boxes.slice(1), 300, 235, pixels)).toBe(false);
  expect(completeBands([boxes[0], ...boxes.slice(2)], 300, 300, pixels)).toBe(false);
  pixels.fill(220, 240 * 300, 280 * 300);
  expect(completeBands(boxes, 300, 300, pixels)).toBe(false);
});

it('requires independent Windows OCR agreement on every row, in order', () => {
  const boxes = mixed.map((_, i) => i);
  const read = (i: number, contrast: boolean) =>
    i === 2 && contrast ? '1x Rune of the Hun' : mixed[i];
  const rows = nativeCandidates(boxes, read);
  expect(rows).toEqual(mixed);
  expect(
    nativeMatches(
      rows,
      mixed.map((row) => row.replace('x ', ' × ')),
    ),
  ).toBe(true);
  for (const invalid of [
    null,
    [],
    [...mixed].reverse(),
    [...mixed.slice(0, 4), '8x Regal Orb'],
    [...mixed.slice(0, 3), '1x Thaumaturgic Flux (Level 7)', mixed[4]],
    [...mixed, '1x Chaos Orb'],
  ]) {
    expect(nativeMatches(rows, invalid)).toBe(false);
  }
  expect(nativeCandidates(boxes, read, [['4x Rune of Accumulation']])).toBeUndefined();
});

it('does not let native OCR choose a count, tier, skill level or missing row', () => {
  const candidates = (raw: string, other: string) =>
    nativeCandidates([0, 1, 2], (i: number, contrast: boolean) =>
      i === 0 ? (contrast ? other : raw) : mixed[i],
    );
  for (const [a, b] of [
    ['3x Regal Orb', '8x Regal Orb'],
    ['3x Regal Orb', '8x Regal Or'],
    ['1x Storm Rune', '1x Greater Storm Run'],
    ['1x Greater Storm Rune', '1x Storm Rune'],
    ['Skill Level 17: Skyfall', 'Skill Level 7: Skyfal'],
    ['Skill: Skyfall', 'Skill: Skyfall'],
    ['x Regal Orb', 'x Regal Orb'],
    ['', ''],
  ])
    expect(candidates(a!, b!)).toBeUndefined();
});

it('preserves edge retries for unclear and mixed currency reads', () => {
  expect(needsCurrencyRetry(['1x Rune of the Hun', '1x Rune of the Hunt'])).toBe(false);
  expect(needsCurrencyRetry(['1x Greater Body Rune', 'Ix Greater Body Rune'])).toBe(
    false,
  );
  expect(needsCurrencyRetry(['1x Thane Girt', '1x Thane Girt’s Rune'])).toBe(false);
  expect(needsCurrencyRetry(['2x Rune of the Hunt', '1x Rune of the Hunt'])).toBe(true);
  expect(needsCurrencyRetry(['2x Greater Cha', '2x Greater Chaos Or'])).toBe(true);
  expect(needsCurrencyRetry(['2x Greater Body Rune', '2x Greater Cha'])).toBe(true);
  expect(needsCurrencyRetry(['2x Rune of the Hunt', ''])).toBe(true);
  expect(needsCurrencyRetry(['6x Blacksmith', '6x Blacksmiths Whetston'])).toBe(true);
  expect(needsCurrencyRetry(['1x Unknown', '1x Other'])).toBe(true);
});

it('keeps narrow retries for all Saga prefixes and unrecognized spellings', () => {
  for (const name of ['Aldu', 'Medv', 'Olro', 'UHTR', 'Vora', 'OIro', 'Test'])
    expect(needsSagaRetry(name)).toBe(true);
  for (const name of ['Rune', 'grea', 'Perf', 'Thau', 'Than', 'Arca'])
    expect(needsSagaRetry(name)).toBe(false);
});
