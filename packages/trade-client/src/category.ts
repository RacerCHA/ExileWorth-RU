import type { Game } from '@vaaluation/shared-types';
import { TradeError } from './types';

// Clipboard classes are plural. Trade category IDs differ between the games.
const common: Record<string, string> = {
  staff: 'weapon.staff',
  bow: 'weapon.bow',
  wand: 'weapon.wand',
  sceptre: 'weapon.sceptre',
  claw: 'weapon.claw',
  dagger: 'weapon.dagger',
  fishingrod: 'weapon.rod',
  onehandaxe: 'weapon.oneaxe',
  onehandsword: 'weapon.onesword',
  onehandmace: 'weapon.onemace',
  twohandaxe: 'weapon.twoaxe',
  twohandsword: 'weapon.twosword',
  twohandmace: 'weapon.twomace',
  helmet: 'armour.helmet',
  bodyarmour: 'armour.chest',
  boot: 'armour.boots',
  glove: 'armour.gloves',
  shield: 'armour.shield',
  quiver: 'armour.quiver',
  amulet: 'accessory.amulet',
  belt: 'accessory.belt',
  ring: 'accessory.ring',
  jewel: 'jewel',
  flask: 'flask',
  map: 'map',
  relic: 'sanctum.relic',
  sanctumrelic: 'sanctum.relic',
};
const games: Record<Game, Record<string, string>> = {
  poe1: {
    warstaff: 'weapon.warstaff',
    runedagger: 'weapon.runedagger',
    thrustingonehandsword: 'weapon.rapier',
    trinket: 'accessory.trinket',
    abyssjewel: 'jewel.abyss',
    clusterjewel: 'jewel.cluster',
    tincture: 'tincture',
    idol: 'idol',
    graft: 'graft',
    heisttool: 'heistequipment.heisttool',
    heistbrooch: 'heistequipment.heistreward',
    heistcloak: 'heistequipment.heistutility',
    heistweapon: 'heistequipment.heistweapon',
    heistreward: 'heistequipment.heistreward',
    heistutility: 'heistequipment.heistutility',
    heistgear: 'heistequipment.heistweapon',
    contract: 'heistmission.contract',
    blueprint: 'heistmission.blueprint',
    expeditionlogbook: 'logbook',
  },
  poe2: {
    unarmed: 'weapon.unarmed',
    unarmedweapon: 'weapon.unarmed',
    quarterstaff: 'weapon.warstaff',
    crossbow: 'weapon.crossbow',
    spear: 'weapon.spear',
    trap: 'weapon.trap',
    flail: 'weapon.flail',
    talisman: 'weapon.talisman',
    focus: 'armour.focus',
    buckler: 'armour.buckler',
    lifeflask: 'flask.life',
    manaflask: 'flask.mana',
    charm: 'flask.charm',
    waystone: 'map.waystone',
    precursortablet: 'map.tablet',
    tablet: 'map.tablet',
    expeditionlogbook: 'map.logbook',
  },
};

export function knownTradeCategory(
  game: Game,
  itemClass: string,
  base: string,
): string | undefined {
  const key = itemClass
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace('handed', 'hand')
    .replace(/staves$/, 'staff')
    .replace(/^focus(es)?$/, 'foci')
    .replace(/brooches$/, 'brooch')
    .replace(/s$/, '')
    .replace(/^foci$/, 'focus');
  if (game === 'poe1' && key === 'jewel') {
    if (/\bCluster Jewel$/i.test(base)) return 'jewel.cluster';
    if (/\bEye Jewel$/i.test(base)) return 'jewel.abyss';
    return 'jewel.base';
  }
  if (key === 'unknown' || !key) {
    const suffix =
      /\b(quarterstaff|warstaff|staff|wand|crossbow|bow|amulet|ring|belt|trap|spear|quiver|shield|sceptre|dagger|claw|flask|map|boots|gloves|jewel)$/i.exec(
        base,
      );
    if (suffix) return knownTradeCategory(game, suffix[0], base);
  }
  const category = games[game][key] ?? common[key];
  if (typeof category === 'string') return category;
  if (/^(life|mana|utility|hybrid|criticalutility|utilitycritical)flask$/.test(key))
    return 'flask';
  return undefined;
}

export function tradeCategory(game: Game, itemClass: string, base: string): string {
  const category = knownTradeCategory(game, itemClass, base);
  if (category) return category;
  throw new TradeError(
    'not_searchable',
    `No trade category for “${itemClass}” in ${game === 'poe2' ? 'PoE 2' : 'PoE 1'}. Check the game selector and copy the item again.`,
  );
}
