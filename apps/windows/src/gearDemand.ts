import type { EquipmentItem, Modifier } from '@vaaluation/shared-types';
import { affixTiers } from './affixTiers';
import catalog from './craft-data.json';
import meta from './poe2-build-meta.json';

// The published sample measures ascendancies and skills. Role affinities and
// strength weights below are estimates, never percentages of actual buyers.
const names = {
  life: 'здоровье',
  mana: 'мана',
  spirit: 'дух',
  res: 'сопротивления',
  chaosRes: 'сопр. хаосу',
  speed: 'скорость бега',
  armour: 'броня',
  evasion: 'уклонение',
  shield: 'энергощит',
  block: 'блок',
  attribute: 'атрибуты',
  rarity: 'редкость',
  physical: 'физ. урон',
  elemental: 'урон стихиями',
  attack: 'скорость атаки',
  crit: 'криты',
  accuracy: 'меткость',
  projectile: 'снаряды',
  spell: 'урон чарами',
  cast: 'скорость чар',
  minion: 'приспешники',
  chaos: 'урон хаосом',
  trap: 'ловушки',
  slam: 'удары',
  melee: 'ближний бой',
  skill: 'уровни умений',
  unknown: '',
};
export type Trait = keyof typeof names;
const patterns: [RegExp, Trait, number][] = [
  [/to level of all|to level of .+ skills/i, 'skill', 4],
  [/minion|allies in your presence|companion/i, 'minion', 35],
  [/movement speed$/i, 'speed', 35],
  [/maximum .+ resistance/i, 'res', 3],
  [/chaos resistance/i, 'chaosRes', 30],
  [/all elemental resistances/i, 'res', 16],
  [/(?:fire|cold|lightning) resistance/i, 'res', 45],
  [/to maximum life/i, 'life', 125],
  [/increased maximum life/i, 'life', 12],
  [/maximum mana/i, 'mana', 120],
  [/(?:to|increased) spirit/i, 'spirit', 50],
  [/energy shield$/i, 'shield', 120],
  [/to armour$|increased armour/i, 'armour', 160],
  [/evasion rating$/i, 'evasion', 160],
  [/block chance|chance to block/i, 'block', 30],
  [/to all attributes/i, 'attribute', 14],
  [/to (?:strength|dexterity|intelligence)/i, 'attribute', 42],
  [/rarity of items found/i, 'rarity', 26],
  [/critical (?:hit|strike|damage)/i, 'crit', 35],
  [/attack speed/i, 'attack', 18],
  [/cast speed/i, 'cast', 25],
  [/spell damage/i, 'spell', 90],
  [/accuracy rating/i, 'accuracy', 325],
  [/(?:chance to fire|additional|extra).*projectile|additional arrow/i, 'projectile', 1],
  [/projectile|bow skills|additional bolts/i, 'projectile', 35],
  [/trap limit|trap skill|throwing traps|trap damage/i, 'trap', 12],
  [/chaos damage|decay inflicted|withered|poison/i, 'chaos', 38],
  [/slam skills|fissures?|aftershock/i, 'slam', 25],
  [/melee damage|to maximum rage|armour break/i, 'melee', 25],
  [/(?:increased|more) physical damage$/i, 'physical', 135],
  [/adds .*physical damage/i, 'physical', 24],
  [/adds .*(?:lightning|fire|cold) damage/i, 'elemental', 32],
  [/(?:fire|lightning|cold|elemental) damage/i, 'elemental', 42],
];

const bases: Record<string, string[] | null> = catalog.bases;
const genericTags = new Set([
  'default',
  'ranged',
  'weapon',
  'armour',
  'two_hand_weapon',
  'one_hand_weapon',
]);
export function itemSlot(item: EquipmentItem): string {
  const tags = Object.hasOwn(bases, item.baseType) ? bases[item.baseType] : null;
  const slot = tags?.find(
    (t) =>
      !genericTags.has(t) &&
      !t.includes('_armour') &&
      !t.includes('_shield') &&
      !t.includes('_skill') &&
      !t.startsWith('no_'),
  );
  // "body_armour" also matches _armour above.
  if (tags?.includes('body_armour')) return 'body';
  if (slot) return slot === 'cannon' ? 'crossbow' : slot;
  const type = item.itemClass
    .toLowerCase()
    .replace(/^.*handed /, '')
    .replace(/s$/, '');
  const aliases: Record<string, string> = {
    boot: 'boots',
    glove: 'gloves',
    'body armour': 'body',
    quarterstave: 'warstaff',
    stave: 'staff',
    foci: 'focus',
  };
  return Object.hasOwn(aliases, type) ? aliases[type]! : type;
}

export interface Signal {
  key: Trait;
  strength: number;
  tier: number;
  // Same index for all lines of an advanced hybrid roll.
  group: number;
}

function signal(mod: Modifier, tier: number, group: number): Signal {
  const text = mod.text;
  const rule = /^-|\b(?:reduced|less|penalty|lose)\b/i.test(text)
    ? undefined
    : patterns.find(([pattern]) => pattern.test(text));
  if (!rule) return { key: 'unknown', strength: 0, tier, group };
  const [, key, reference] = rule;
  const values = text.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const amount =
    values.length >= 2 && /\d+ to \d+/.test(text)
      ? (values[0]! + values[1]!) / 2
      : (values[0] ?? 0);
  const numeric = Math.min(1, amount / reference);
  const normalizedTier = tier ? Math.max(0.09, 1 - (tier - 1) * 0.134) : 0;
  let strength = tier ? 0.8 * normalizedTier + 0.2 * numeric : 0.82 * numeric;
  if (mod.type === 'implicit' || mod.type === 'rune' || mod.type === 'enchant')
    strength *= 0.35;
  if (key === 'rarity' || key === 'accuracy') strength *= 0.65;
  if (key === 'skill') strength *= 1.35;
  if (key === 'speed' || key === 'spirit' || key === 'chaosRes' || key === 'projectile')
    strength *= 1.15;
  return { key, strength: Math.round(strength * 1000) / 1000, tier, group };
}

export function signals(item: EquipmentItem): Signal[] {
  const tiers = affixTiers(item);
  let group = 0;
  return item.modifiers.map((mod, i) => {
    if (!mod.annotation || mod.annotation !== item.modifiers[i - 1]?.annotation) group++;
    return signal(mod, tiers[i]?.tier ?? 0, group);
  });
}

interface Archetype {
  ascendancy: string;
  title: string;
  skill: string;
  name: string;
  weapons: string[];
  focuses: Trait[];
  secondary: Trait[];
  skills?: RegExp;
}
const archetypes: Archetype[] = [
  {
    ascendancy: 'Master at Arms',
    title: 'Мастер оружия',
    skill: 'Engage',
    name: 'Наступление',
    weapons: ['sword'],
    focuses: ['physical', 'attack', 'melee'],
    secondary: ['accuracy', 'armour', 'attribute'],
    skills: /melee|physical/i,
  },
  {
    ascendancy: 'Acolyte of Chayula',
    title: 'Служитель Чаюлы',
    skill: 'Herald of Chayula',
    name: 'Вестник Чаюлы',
    weapons: ['dagger'],
    focuses: ['chaos', 'physical', 'attack'],
    secondary: ['shield', 'crit', 'evasion'],
    skills: /chaos|melee/i,
  },
  {
    ascendancy: 'Infiltrator',
    title: 'Лазутчик',
    skill: 'Gas Arrow',
    name: 'Газовая стрела',
    weapons: ['bow', 'quiver'],
    focuses: ['projectile', 'elemental', 'chaos'],
    secondary: ['attack', 'accuracy', 'evasion'],
    skills: /projectile|bow/i,
  },
  {
    ascendancy: 'Deadeye',
    title: 'Снайпер',
    skill: 'Ice Shot',
    name: 'Ледяной выстрел',
    weapons: ['bow', 'quiver'],
    focuses: ['projectile', 'attack', 'elemental', 'physical'],
    secondary: ['evasion', 'crit', 'accuracy'],
    skills: /projectile|bow/i,
  },
  {
    ascendancy: 'Infernalist',
    title: 'Инферналист',
    skill: 'Ravenous Swarm',
    name: 'Прожорливый рой',
    weapons: ['sceptre', 'staff'],
    focuses: ['minion', 'spirit'],
    secondary: ['mana', 'shield', 'block'],
    skills: /minion/i,
  },
  {
    ascendancy: 'Titan',
    title: 'Титан',
    skill: 'Sunder',
    name: 'Раскол',
    weapons: ['mace'],
    focuses: ['slam', 'melee', 'physical'],
    secondary: ['armour', 'block', 'attribute', 'accuracy'],
    skills: /melee|physical/i,
  },
  {
    ascendancy: 'Blood Mage',
    title: 'Маг крови',
    skill: 'Exsanguinate',
    name: 'Обескровливание',
    weapons: ['wand', 'staff', 'focus'],
    focuses: ['spell', 'cast', 'crit', 'physical'],
    secondary: ['shield', 'life'],
    skills: /all (?:physical )?spell/i,
  },
  {
    ascendancy: 'Gemling Legionnaire',
    title: 'Легионер каменитов',
    skill: 'Oil Grenade',
    name: 'Масляная граната',
    weapons: ['crossbow'],
    focuses: ['projectile', 'elemental', 'attack'],
    secondary: ['attribute', 'life', 'mana', 'physical'],
    skills: /projectile|grenade/i,
  },
  {
    ascendancy: 'Assassin',
    title: 'Убийца',
    skill: 'Eclipse',
    name: 'Затмение',
    weapons: ['dagger'],
    focuses: ['crit', 'attack', 'physical'],
    secondary: ['accuracy', 'evasion', 'chaos'],
    skills: /melee/i,
  },
  {
    ascendancy: 'Knight',
    title: 'Рыцарь',
    skill: 'War Banner',
    name: 'Знамя войны',
    weapons: ['sword', 'sceptre'],
    focuses: ['block', 'armour'],
    secondary: ['minion', 'melee', 'spirit'],
    skills: /banner/i,
  },
  {
    ascendancy: 'Lich',
    title: 'Лич',
    skill: 'Essence Drain',
    name: 'Похищение сущности',
    weapons: ['wand', 'staff', 'focus'],
    focuses: ['chaos', 'spell', 'cast'],
    secondary: ['shield', 'mana'],
    skills: /all (?:chaos )?spell/i,
  },
  {
    ascendancy: 'Spirit Walker',
    title: 'Ходящая среди духов',
    skill: 'Wild Protector',
    name: 'Дикий защитник',
    weapons: ['mace', 'spear', 'sceptre'],
    focuses: ['minion', 'melee'],
    secondary: ['spirit', 'shield', 'armour'],
    skills: /companion/i,
  },
  {
    ascendancy: 'Stormweaver',
    title: 'Ткач бурь',
    skill: 'Comet',
    name: 'Комета',
    weapons: ['staff', 'wand', 'focus'],
    focuses: ['spell', 'elemental', 'cast'],
    secondary: ['shield', 'mana', 'crit'],
    skills: /all (?:cold |fire |lightning )?spell/i,
  },
  {
    ascendancy: 'Pathfinder',
    title: 'Следопыт',
    skill: 'Gas Arrow',
    name: 'Газовая стрела',
    weapons: ['bow', 'quiver'],
    focuses: ['chaos', 'attack', 'physical'],
    secondary: ['projectile', 'evasion', 'accuracy'],
    skills: /chaos|projectile/i,
  },
  {
    ascendancy: 'Smith of Kitava',
    title: 'Кузнец Китавы',
    skill: 'Infernal Cry',
    name: 'Клич преисподней',
    weapons: ['sword', 'mace'],
    focuses: ['elemental', 'block', 'melee'],
    secondary: ['armour', 'attribute', 'life'],
    skills: /warcry|fire/i,
  },
];
const common = new Set<Trait>(['life', 'res', 'chaosRes', 'speed', 'spirit', 'skill']);
const generalSlots = new Set([
  'helmet',
  'body',
  'gloves',
  'boots',
  'ring',
  'amulet',
  'belt',
  'shield',
  'jewel',
]);

export function leagueId(league: string) {
  const key = league.trim().replace(/\s+/g, ' ').toLowerCase();
  if (key === 'завоеватели рэкласта') return 'conquerors of wraeclast';
  if (key === 'стандарт' || key === 'стандартная') return 'standard';
  return key;
}

// Weight each defining skill by the fraction of that ascendancy using it.
// Match both keys so a new league cannot silently reuse the previous skill.
const weighted = archetypes.flatMap((archetype) => {
  const row = meta.builds.find(
    (r) => r.class === archetype.ascendancy && r.skill === archetype.skill,
  );
  return row ? [{ archetype, share: (row.classPct * row.skillPct) / 100 }] : [];
});
const daysOld = (now: number) => (now - Date.parse(meta.capturedAt)) / 86400000;
export const buildDate = meta.capturedAt.slice(0, 10).split('-').reverse().join('.');

function preferredBuild(
  item: EquipmentItem,
  league: string,
  slot: string,
  features: Signal[],
  now: number,
) {
  if (leagueId(league) !== leagueId(meta.league) || daysOld(now) > 35 || daysOld(now) < 0)
    return;
  const open = generalSlots.has(slot);
  const hasSkills = item.modifiers.filter((_, i) => features[i]?.key === 'skill');
  const damage = item.modifiers
    .filter((_, i) => ['elemental', 'chaos'].includes(features[i]!.key))
    .map((m) => m.text)
    .join(' ');
  let candidate: { archetype: Archetype; share: number; fit: number } | undefined;
  for (const { archetype: a, share } of weighted) {
    if (!share || (!open && !a.weapons.includes(slot))) continue;
    const skillMatch = hasSkills.some((s) => a.skills?.test(s.text));
    if (!skillMatch && hasSkills.some((m) => /all .+ skills/i.test(m.text))) continue;
    let fit = 0;
    const distinct = new Set<Trait>();
    for (const f of features) {
      if (a.focuses.includes(f.key)) {
        fit += f.strength;
        if (f.strength > 0.25) distinct.add(f.key);
      } else if (a.secondary.includes(f.key)) fit += 0.38 * f.strength;
    }
    if (skillMatch) fit += 0.85;
    if (a.skill === 'Ice Shot' && /cold damage/i.test(damage)) fit += 0.6;
    if (a.skill === 'Gas Arrow' && /fire damage/i.test(damage)) fit += 0.6;
    if (a.ascendancy === 'Pathfinder' && /poison/i.test(damage)) fit += 0.8;
    // A weapon type or single general-purpose roll cannot identify a build.
    if (!skillMatch && (open ? distinct.size < 2 : !distinct.size)) continue;
    fit *= 1 + Math.min(share / 100, 0.25);
    if (fit > 0 && (!candidate || fit > candidate.fit))
      candidate = { archetype: a, share, fit };
  }
  return candidate;
}

export function gearDemand(item: EquipmentItem, league: string, now = Date.now()) {
  const slot = itemSlot(item);
  const features = signals(item);
  const build = preferredBuild(item, league, slot, features, now);
  const groups = new Map<number, Signal>();
  const ranking = new Map<Trait, number>();
  for (const f of features) {
    const synergy = build?.archetype.focuses.includes(f.key)
      ? 1.21
      : common.has(f.key) || build?.archetype.secondary.includes(f.key)
        ? 1
        : build
          ? 0.72
          : 0.92;
    const value = f.strength * synergy;
    ranking.set(f.key, Math.max(value, ranking.get(f.key) ?? 0));
    if ((groups.get(f.group)?.strength ?? 0) < value)
      groups.set(f.group, { ...f, strength: value });
  }
  const weights = [...groups.values()]
    .map((s) => s.strength)
    .sort((a, b) => b - a)
    .slice(0, 6);
  const stats = item.properties;
  const defences =
    (stats.armour ?? 0) / 1500 +
    (stats.evasion ?? 0) / 1500 +
    (stats.energyShield ?? 0) / 600;
  const total = Math.max(
    (stats.physicalDps ?? 0) / 600,
    (stats.totalDps ?? 0) / 800,
    defences * (slot === 'body' ? 1 : 2.4),
  );
  let power = weights.reduce((sum, w) => sum + w, 0) * 14 + Math.min(1.4, total) * 11;
  if (ranking.has('life') && ranking.has('res'))
    power += Math.min(ranking.get('life')!, ranking.get('res')!) * 7;
  if (build && power > 0)
    power += Math.min(1, build.fit) * Math.min(0.25, build.share / 100) * 26;
  if (slot === 'boots') power *= 0.72 + 0.38 * Math.min(1, ranking.get('speed') ?? 0);
  if (!item.identified || item.rarity === 'unique' || item.veiled) power = 0;
  const reasons = [...ranking.entries()]
    .filter(([k, s]) => k !== 'unknown' && s > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k]) => names[k]);
  if ((stats.totalDps ?? 0) > 0) reasons.unshift(Math.round(stats.totalDps!) + ' DPS');
  return {
    score: Math.min(100, Math.round(power)),
    ...(build && power > 0
      ? {
          build: build.archetype.name + ' · ' + build.archetype.title,
          share: build.share,
        }
      : {}),
    reasons: reasons.slice(0, 3).join(', '),
    features,
    slot,
  };
}
