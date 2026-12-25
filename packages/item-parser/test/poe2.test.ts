import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseItemText } from '../src';

/**
 * Path of Exile 2 clipboard copies. They follow the PoE 1 layout but print
 * requirements on one "Requires:" line, call critical strikes "Critical Hit",
 * list each elemental damage type on its own line, use "Waystone Tier", and
 * mark augment (rune) and desecrated modifiers.
 */
function parseOk(name: string) {
  const result = parseItemText(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
  if (!result.ok) throw new Error(`${name}: ${result.code} ${result.message}`);
  return result.item;
}

describe('parseItemText — Path of Exile 2', () => {
  const warning = 'You cannot use this item. Its stats will be ignored';
  const metadata = 'Item Class: Traps\nRarity: Rare';
  const names = 'Hypnotic Implement\nUrn Trap';
  it.each([
    `${warning}\n--------\n${metadata}\n${names}`,
    `${metadata}\n${warning}.\n--------\n${names}`,
    `${metadata}\n${names}\n--------\n${warning}`,
    `${metadata}\n${names}`,
  ])('keeps the item identity and modifiers for header %s', (header) => {
    const text = header + '\n--------\nItem Level: 20\n--------\n+15 to Accuracy Rating';
    expect(parseItemText(text)).toMatchObject({
      ok: true,
      item: {
        rawText: text,
        name: 'Hypnotic Implement',
        baseType: 'Urn Trap',
        modifiers: [{ text: '+15 to Accuracy Rating' }],
      },
    });
  });

  it('rejects a warning without an item name', () => {
    expect(
      parseItemText(metadata + '\n' + warning + '\n--------\nItem Level: 20'),
    ).toMatchObject({ ok: false });
  });

  it('parses a rare ring with the one-line requirement and typed modifiers', () => {
    const item = parseOk('poe2-rare-ring.txt');
    expect(item).toMatchObject({
      kind: 'equipment',
      itemClass: 'Rings',
      rarity: 'rare',
      name: 'Vortex Loop',
      baseType: 'Sapphire Ring',
      itemLevel: 79,
      requirements: { level: 52 },
    });
    if (item.kind !== 'equipment') throw new Error('expected equipment');
    expect(item.modifiers).toEqual([
      { text: '+25% to Cold Resistance', type: 'implicit' },
      { text: '+152 to Accuracy Rating', type: 'explicit' },
      { text: '+34 to maximum Life', type: 'explicit' },
      { text: '+12% to Fire Resistance', type: 'explicit' },
      { text: '-5% to Lightning Resistance', type: 'explicit' },
      { text: '+18% to Chaos Resistance', type: 'desecrated' },
    ]);
  });

  it('reads weapon totals, summing separate elemental damage lines', () => {
    const item = parseOk('poe2-rare-spear.txt');
    if (item.kind !== 'equipment') throw new Error('expected equipment');
    expect(item.quality).toBe(20);
    expect(item.requirements).toEqual({ level: 45, str: 54, dex: 54 });
    expect(item.properties).toEqual({
      attacksPerSecond: 1.6,
      criticalChance: 6.5,
      // (45 + 84) / 2 × 1.6
      physicalDps: 103.2,
      // ((10 + 16) / 2 + (4 + 8) / 2) × 1.6
      elementalDps: 30.4,
      totalDps: 133.6,
    });
    expect(item.modifiers[0]).toEqual({
      text: '10% increased Attack Speed',
      type: 'rune',
    });
    expect(item.modifiers.map((modifier) => modifier.text)).toContain(
      '+3 to Level of all Melee Skills',
    );
    // "Grants Skill" and the weapon-type line are item properties, not mods.
    expect(item.modifiers.map((modifier) => modifier.text)).not.toContain('Spear');
    expect(item.unknownLines).toContain('Grants Skill: Spear Throw');
  });

  it('parses armour with a rune socket modifier', () => {
    const item = parseOk('poe2-body-armour-rune.txt');
    if (item.kind !== 'equipment') throw new Error('expected equipment');
    expect(item.properties).toEqual({ evasion: 245 });
    expect(item.requirements).toEqual({ level: 33, dex: 25 });
    expect(item.modifiers).toContainEqual({
      text: '+12% to Fire Resistance',
      type: 'rune',
    });
    expect(item.modifiers).toContainEqual({ text: '+38 to Spirit', type: 'explicit' });
  });

  it('keeps tagged bonded rune lines without dropping neighbouring modifiers', () => {
    const text = [
      'Item Class: Boots',
      'Rarity: Rare',
      'Storm Walk',
      'Elaborate Sandals',
      '--------',
      'Item Level: 82',
      '--------',
      '+18% to Fire Resistance (rune)',
      'Bonded: +20 to maximum Life (rune)',
      'Bonded: +20 to maximum Mana (rune)',
      '--------',
      '35% increased Movement Speed',
      '+132 to maximum Life',
    ].join('\n');
    expect(parseItemText(text)).toMatchObject({
      ok: true,
      item: {
        modifiers: [
          { type: 'rune', text: '+18% to Fire Resistance' },
          { type: 'rune', text: 'Bonded: +20 to maximum Life' },
          { type: 'rune', text: 'Bonded: +20 to maximum Mana' },
          { type: 'explicit', text: '35% increased Movement Speed' },
          { type: 'explicit', text: '+132 to maximum Life' },
        ],
      },
    });
  });

  it('treats waystones as maps with a tier', () => {
    const item = parseOk('poe2-waystone-rare.txt');
    expect(item).toMatchObject({
      kind: 'map',
      itemClass: 'Waystones',
      rarity: 'rare',
      name: 'Mysterious Haven',
      baseType: 'Waystone (Tier 15)',
      mapTier: 15,
      corrupted: true,
    });
  });

  it('parses stackable currency and gems', () => {
    expect(parseOk('poe2-currency-divine.txt')).toMatchObject({
      kind: 'currency',
      name: 'Divine Orb',
      stackSize: { current: 3, max: 20 },
    });
    expect(parseOk('poe2-gem-spark.txt')).toMatchObject({
      kind: 'gem',
      name: 'Spark',
      level: 19,
      quality: 20,
      requirements: { level: 86, int: 180 },
    });
  });

  // The Mac client copies with Ctrl+Option+C, the advanced description:
  // each modifier is preceded by a { … } line and carries its roll range.
  it('parses an advanced (Ctrl+Option+C) copy like the plain one', () => {
    const advanced = parseOk('poe2-rare-ring-advanced.txt');
    if (advanced.kind !== 'equipment') throw new Error('expected equipment');
    expect(advanced).toMatchObject({
      name: 'Vortex Loop',
      baseType: 'Sapphire Ring',
      itemLevel: 79,
      requirements: { level: 52 },
      unknownLines: [],
    });
    expect(
      advanced.modifiers.map(({ text, type, range }) => ({ text, type, range })),
    ).toEqual([
      { text: '+25% to Cold Resistance', type: 'implicit', range: { min: 20, max: 30 } },
      {
        text: '+152 to Accuracy Rating',
        type: 'explicit',
        range: { min: 124, max: 167 },
      },
      { text: '+34 to maximum Life', type: 'explicit', range: { min: 30, max: 39 } },
      { text: '+12% to Fire Resistance', type: 'explicit', range: { min: 11, max: 15 } },
      {
        text: '+16% to Lightning Resistance',
        type: 'explicit',
        range: { min: 16, max: 20 },
      },
    ]);
    expect(advanced.modifiers[1]?.annotation).toMatchObject({
      affix: 'prefix',
      name: 'Precise',
      tier: 3,
    });
  });

  it('parses a unique, leaving its flavour text out of the modifiers', () => {
    const item = parseOk('poe2-unique-amulet.txt');
    if (item.kind !== 'equipment') throw new Error('expected equipment');
    expect(item).toMatchObject({
      rarity: 'unique',
      name: 'Astramentis',
      baseType: 'Stellar Amulet',
      requirements: { level: 64 },
    });
    expect(item.modifiers).toEqual([
      { text: '+13 to all Attributes', type: 'implicit' },
      { text: '+94 to all Attributes', type: 'explicit' },
      { text: '-4 Physical Damage taken from Attack Hits', type: 'explicit' },
    ]);
  });

  it('parses an unidentified PoE 2 weapon with its base and totals', () => {
    const item = parseOk('poe2-unidentified-quarterstaff.txt');
    if (item.kind !== 'equipment') throw new Error('expected equipment');
    expect(item).toMatchObject({
      identified: false,
      baseType: 'Striking Quarterstaff',
      requirements: { level: 65, dex: 121, int: 50 },
      modifiers: [],
    });
    expect(item.properties).toMatchObject({ criticalChance: 10, physicalDps: 97.3 });
  });

  it('parses a stack of exalted orbs, the PoE 2 price currency', () => {
    expect(parseOk('poe2-currency-exalted.txt')).toMatchObject({
      kind: 'currency',
      name: 'Exalted Orb',
      stackSize: { current: 17, max: 20 },
    });
  });

  it('reads every PoE 2 copy the same with Windows or Mac line endings', () => {
    const dir = join(__dirname, 'fixtures');
    const names = readdirSync(dir).filter((name) => name.startsWith('poe2-'));
    expect(names.length).toBeGreaterThanOrEqual(10);
    for (const name of names) {
      const text = readFileSync(join(dir, name), 'utf8');
      const lf = parseItemText(text.replace(/\r\n/g, '\n'));
      const crlf = parseItemText(text.replace(/\r?\n/g, '\r\n'));
      if (!lf.ok || !crlf.ok) throw new Error(`${name} did not parse`);
      const { rawText: _lf, ...lfItem } = lf.item;
      const { rawText: _crlf, ...crlfItem } = crlf.item;
      expect(crlfItem, name).toEqual(lfItem);
    }
  });
});
