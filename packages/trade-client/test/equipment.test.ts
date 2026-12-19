import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { buildQuery, buildPriceFilters, StatIndex } from '../src';

const common = {
  Bows: 'weapon.bow',
  Wands: 'weapon.wand',
  Staves: 'weapon.staff',
  Claws: 'weapon.claw',
  Daggers: 'weapon.dagger',
  Sceptres: 'weapon.sceptre',
  'Fishing Rods': 'weapon.rod',
  'One Hand Axes': 'weapon.oneaxe',
  'One Hand Swords': 'weapon.onesword',
  'One Hand Maces': 'weapon.onemace',
  'Two Hand Axes': 'weapon.twoaxe',
  'Two Hand Swords': 'weapon.twosword',
  'Two Hand Maces': 'weapon.twomace',
  Helmets: 'armour.helmet',
  'Body Armours': 'armour.chest',
  Gloves: 'armour.gloves',
  Boots: 'armour.boots',
  Shields: 'armour.shield',
  Quivers: 'armour.quiver',
  Rings: 'accessory.ring',
  Amulets: 'accessory.amulet',
  Belts: 'accessory.belt',
  Relics: 'sanctum.relic',
};
const extras = {
  poe1: {
    Warstaves: 'weapon.warstaff',
    'Rune Daggers': 'weapon.runedagger',
    'Thrusting One Hand Swords': 'weapon.rapier',
    Jewels: 'jewel.base',
    'Abyss Jewels': 'jewel.abyss',
    'Cluster Jewels': 'jewel.cluster',
    Trinkets: 'accessory.trinket',
    Tinctures: 'tincture',
    Idols: 'idol',
    Grafts: 'graft',
    'Heist Tools': 'heistequipment.heisttool',
    'Heist Brooches': 'heistequipment.heistreward',
    'Heist Cloaks': 'heistequipment.heistutility',
    'Heist Gear': 'heistequipment.heistweapon',
    'Life Flasks': 'flask',
    'Mana Flasks': 'flask',
    'Hybrid Flasks': 'flask',
    'Utility Flasks': 'flask',
    'Critical Utility Flasks': 'flask',
  },
  poe2: {
    Quarterstaves: 'weapon.warstaff',
    Crossbows: 'weapon.crossbow',
    Unarmed: 'weapon.unarmed',
    Spears: 'weapon.spear',
    Traps: 'weapon.trap',
    Flails: 'weapon.flail',
    Talismans: 'weapon.talisman',
    Foci: 'armour.focus',
    Bucklers: 'armour.buckler',
    'Life Flasks': 'flask.life',
    'Mana Flasks': 'flask.mana',
    Charms: 'flask.charm',
    Jewels: 'jewel',
  },
};

for (const game of ['poe1', 'poe2'] as const)
  describe(game, () => {
    const stats = new StatIndex([], { game });
    it.each(Object.entries({ ...common, ...extras[game] }))(
      '%s uses %s and applicable printed totals',
      (cls, category) => {
        const two = game === 'poe2';
        const attack =
          category.startsWith('weapon.') &&
          !['Fishing Rods', 'Wands', 'Sceptres', 'Unarmed'].includes(cls);
        const defence = category.startsWith('armour.') && cls !== 'Quivers';
        const block = cls === 'Shields' || cls === 'Bucklers';
        const spirit = two && cls === 'Sceptres';
        const lines = attack
          ? [
              'Physical Damage: 20-60',
              'Elemental Damage: 5-15',
              'Attacks per Second: 1.50',
            ]
          : defence
            ? [
                cls === 'Foci'
                  ? 'Energy Shield: 50'
                  : block
                    ? 'Chance to Block: 27%'
                    : two
                      ? 'Runic Ward: 50'
                      : 'Ward: 50',
              ]
            : spirit
              ? ['Spirit: 100']
              : [];
        const parsed = parseItemText(
          [
            'Item Class: ' + cls,
            'Rarity: Rare',
            'Sample',
            'Sample Base',
            '--------',
            ...lines,
            '--------',
            'Item Level: 82',
          ].join('\n'),
        );
        if (!parsed.ok) throw new Error('Parse failed');
        const filters = buildPriceFilters(parsed.item, stats);
        const query = buildQuery(parsed.item, filters, { game }).query;
        if (cls === 'Belts') expect(query.type).toBe('Sample Base');
        expect(query.filters).toMatchObject({
          type_filters: {
            filters: {
              ...(cls === 'Belts' ? {} : { category: { option: category } }),
              rarity: { option: 'rare' },
            },
          },
        });
        const group = two
          ? 'equipment_filters'
          : attack
            ? 'weapon_filters'
            : 'armour_filters';
        const expected = attack
          ? { pdps: { min: 60 }, edps: { min: 15 }, dps: { min: 75 } }
          : defence
            ? block
              ? { block: { min: 27 } }
              : { [cls === 'Foci' ? 'es' : 'ward']: { min: 50 } }
            : spirit
              ? { spirit: { min: 100 } }
              : undefined;
        expect(query.filters?.[group]).toEqual(
          expected ? { filters: expected } : undefined,
        );
        expect(
          buildQuery(
            parsed.item,
            filters.map((f) => ({ ...f, selected: false })),
            { game },
          ).query.filters?.[group],
        ).toBeUndefined();
      },
    );
  });
