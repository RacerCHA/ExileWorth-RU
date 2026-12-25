import type { EquipmentItem, Modifier } from '@vaaluation/shared-types';
import { affixTiers } from './affixTiers';
import catalog from './craft-data.json';
import seed from './poe2-build-meta.json';
import type { BuildData } from './dailyData';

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
export interface GearFactor {
  label: string;
  points: number;
  kind: 'roll' | 'combo' | 'base' | 'build';
}
export interface GearExplanation {
  /** Exalted orbs. Median of accepted asks or central model estimate. */
  suggested?: number;
  factors?: GearFactor[];
  /** Affinity to the selected archetype, separate from its ladder share. */
  buildFit?: number;
  buildDate?: string;
  /** Relative change of the model midpoint, not applied to actual asks. */
  buildBonusPct?: number;
}
const patterns: [RegExp, Trait, number][] = [
  [/to level of all|to level of .+ skills/i, 'skill', 4],
  [/minion|allies in your presence|companion/i, 'minion', 35],
  [/increased movement speed$/i, 'speed', 35],
  [/maximum .+ resistance/i, 'res', 3],
  [/chaos resistance/i, 'chaosRes', 30],
  [/all elemental resistances/i, 'res', 16],
  [/(?:fire|cold|lightning) resistance/i, 'res', 45],
  [/to maximum life/i, 'life', 125],
  [/increased maximum life/i, 'life', 12],
  [/increased maximum mana$/i, 'mana', 8],
  [/maximum mana$/i, 'mana', 120],
  [/(?:to|increased) spirit/i, 'spirit', 50],
  [/energy shield$/i, 'shield', 120],
  [/to armour$|increased armour/i, 'armour', 160],
  [/(?:to|increased) evasion rating$/i, 'evasion', 160],
  [/block chance|chance to block/i, 'block', 30],
  [/to all attributes/i, 'attribute', 14],
  [/to (?:strength|dexterity|intelligence)/i, 'attribute', 42],
  [/rarity of items found/i, 'rarity', 26],
  [/^\+?[\d.]+% to critical (?:hit|strike) chance/i, 'crit', 4],
  [/critical (?:hit|strike|damage)/i, 'crit', 35],
  [/attack speed/i, 'attack', 18],
  [/cast speed/i, 'cast', 25],
  [/spell damage/i, 'spell', 90],
  [/accuracy rating/i, 'accuracy', 325],
  [/chance to fire an additional projectile/i, 'projectile', 200],
  [/chance for spell skills to fire .*additional projectile/i, 'projectile', 20],
  [/(?:additional|extra).*projectile|additional arrow/i, 'projectile', 1],
  [/additional bolts/i, 'projectile', 2],
  [/projectile|bow skills/i, 'projectile', 35],
  [/trap limit|trap skill|throwing traps|trap damage/i, 'trap', 12],
  [/chaos damage|decay inflicted|withered|poison/i, 'chaos', 38],
  [/slam skills|fissures?|aftershock/i, 'slam', 25],
  [/melee damage|to maximum rage|armour break/i, 'melee', 25],
  [/(?:increased|more) physical damage$/i, 'physical', 135],
  [/adds .*physical damage/i, 'physical', 24],
  [/(?:gain|as extra) .*physical damage/i, 'physical', 25],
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
  /** Roll quality before weighting this property for a particular role. */
  quality: number;
  explicit: boolean;
  tier: number;
  // Same index for all lines of an advanced hybrid roll.
  group: number;
  label: string;
}

function rollLabel(mod: Modifier, key: Trait, tier: number) {
  const text = mod.text;
  const name =
    key !== 'res'
      ? names[key]
      : /fire/i.test(text)
        ? 'сопр. огню'
        : /lightning/i.test(text)
          ? 'сопр. молнии'
          : /cold/i.test(text)
            ? 'сопр. холоду'
            : 'сопр. стихиям';
  const amount = text
    .match(/\+?\d+(?:\.\d+)?(?: to \d+(?:\.\d+)?)?%?/)?.[0]
    ?.replace(' to ', '–')
    .replaceAll('.', ',');
  const suffix = tier
    ? ' · T' + tier
    : mod.type === 'implicit'
      ? ' · база'
      : mod.type === 'rune'
        ? ' · руна'
        : '';
  return name[0]!.toUpperCase() + name.slice(1) + (amount ? ' ' + amount : '') + suffix;
}

function signal(mod: Modifier, tier: number, group: number): Signal {
  const text = mod.text;
  const explicit = mod.type === 'explicit';
  const rule = /^-|^Bonded:|\b(?:reduced|less|penalty|lose)\b/i.test(text)
    ? undefined
    : patterns.find(([pattern]) => pattern.test(text));
  if (!rule)
    return { key: 'unknown', strength: 0, quality: 0, explicit, tier, group, label: '' };
  const [, key, reference] = rule;
  const values = text.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const amount =
    values.length >= 2 && /\d+ to \d+/.test(text)
      ? (values[0]! + values[1]!) / 2
      : (values[0] ?? 0);
  const numeric = Math.min(1.1, amount / reference);
  const normalizedTier = tier ? Math.max(0.09, 1 - (tier - 1) * 0.134) : 0;
  const quality = tier ? 0.65 * normalizedTier + 0.35 * numeric : 0.82 * numeric;
  let strength = quality;
  if (mod.type === 'implicit' || mod.type === 'rune' || mod.type === 'enchant')
    strength *= 0.35;
  if (key === 'rarity' || key === 'accuracy') strength *= 0.65;
  if (key === 'skill') strength *= 1.35;
  if (key === 'speed' || key === 'spirit' || key === 'chaosRes' || key === 'projectile')
    strength *= 1.15;
  return {
    key,
    quality,
    explicit,
    strength: Math.round(strength * 1000) / 1000,
    tier,
    group,
    label: rollLabel(mod, key, tier),
  };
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
  {
    ascendancy: 'Tactician',
    title: 'Тактик',
    skill: 'Engage',
    name: 'Наступление',
    weapons: ['sword'],
    focuses: ['melee', 'physical', 'crit'],
    secondary: ['attack', 'accuracy', 'armour'],
    skills: /melee|physical/i,
  },
  {
    ascendancy: 'Shaman',
    title: 'Шаман',
    skill: 'Sunder',
    name: 'Раскол',
    weapons: ['mace'],
    focuses: ['slam', 'physical', 'elemental'],
    secondary: ['melee', 'armour', 'spirit'],
    skills: /melee|physical/i,
  },
  {
    ascendancy: 'Ritualist',
    title: 'Ритуалист',
    skill: 'Radiance',
    name: 'Сияние',
    weapons: ['wand', 'sceptre', 'shield'],
    focuses: ['spell', 'cast', 'elemental'],
    secondary: ['spirit', 'block', 'mana'],
    skills: /all (?:fire |elemental )?spell/i,
  },
];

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
function weigh(meta: BuildData) {
  return archetypes.flatMap((archetype) => {
    const row = meta.builds.find(
      (r) => r.class === archetype.ascendancy && r.skill === archetype.skill,
    );
    return row
      ? [{ archetype, share: Number(((row.classPct * row.skillPct) / 100).toFixed(3)) }]
      : [];
  });
}
const distributions = new WeakMap<BuildData, ReturnType<typeof weigh>>();
function distribution(meta: BuildData) {
  let rows = distributions.get(meta);
  if (!rows) {
    rows = weigh(meta);
    distributions.set(meta, rows);
  }
  return rows;
}

// The same trait and the same hybrid group can each contribute only
// once to a build. Share is a tie-breaker, not part of the fit percentage.
function preferredBuild(
  item: EquipmentItem,
  league: string,
  slot: string,
  features: Signal[],
  now: number,
  meta: BuildData,
) {
  const age = (now - Date.parse(meta.capturedAt)) / 86400000;
  if (
    leagueId(league) !== leagueId(meta.league) ||
    !(age >= 0 && age <= 35) ||
    item.rarity === 'normal'
  )
    return;
  const open = generalSlots.has(slot);
  const skills = item.modifiers.filter((m) => /to level of .+ skills/i.test(m.text));
  let candidate: { archetype: Archetype; share: number; fit: number } | undefined;
  for (const { archetype: a, share } of distribution(meta)) {
    if (!share || (!open && !a.weapons.includes(slot))) continue;
    const skillMatch = skills.some((s) => a.skills?.test(s.text));
    if (!skillMatch && skills.some((m) => /all .+ skills/i.test(m.text))) continue;
    const compatible = new Map<Trait, number>();
    for (const f of features) {
      const main = a.focuses.includes(f.key) || (f.key === 'skill' && skillMatch);
      const weight = main ? 1 : a.secondary.includes(f.key) ? 0.4 : 0;
      if (weight)
        compatible.set(f.key, Math.max(compatible.get(f.key) ?? 0, f.strength * weight));
    }
    const primary = a.focuses.filter((key) => (compatible.get(key) ?? 0) >= 0.3);
    if (!skillMatch && primary.length < 2) continue;
    const best = [...compatible.values()].sort((x, y) => y - x).slice(0, 3);
    let fit = best.reduce(
      (sum, strength, i) => sum + Math.min(1, strength) * [45, 30, 20][i]!,
      0,
    );
    if (skillMatch) fit += 5;
    if (a.skill === 'Ice Shot' && item.modifiers.some((m) => /cold damage/i.test(m.text)))
      fit += 5;
    if (
      a.skill === 'Gas Arrow' &&
      item.modifiers.some((m) => /fire damage/i.test(m.text))
    )
      fit += 5;
    if (
      a.ascendancy === 'Pathfinder' &&
      item.modifiers.some((m) => /poison/i.test(m.text))
    )
      fit += 5;
    fit = Math.min(100, Math.round(fit));
    if (
      fit >= 30 &&
      (!candidate ||
        fit > candidate.fit ||
        (fit === candidate.fit && share > candidate.share))
    )
      candidate = { archetype: a, share, fit };
  }
  return candidate;
}

function slotWeight(slot: string, key: Trait) {
  if (slot === 'boots' && key === 'speed') return 1.25;
  if (slot === 'body' && ['armour', 'shield', 'evasion'].includes(key)) return 1.2;
  if (slot === 'shield' && key === 'block') return 1.25;
  if (slot === 'amulet' && ['skill', 'spirit'].includes(key)) return 1.15;
  if (
    ['gloves', 'quiver', 'bow', 'crossbow'].includes(slot) &&
    ['attack', 'projectile'].includes(key)
  )
    return 1.12;
  if (['wand', 'staff', 'focus'].includes(slot) && ['spell', 'cast'].includes(key))
    return 1.12;
  if (
    ['sword', 'mace', 'spear', 'dagger', 'axe'].includes(slot) &&
    ['physical', 'melee'].includes(key)
  )
    return 1.12;
  return 1;
}

// Apportion whole points using the largest remainders. The sum always
// equals the displayed percentage, including on an exceptional capped item.
function normalize(raw: GearFactor[]) {
  const total = raw.reduce((sum, f) => sum + f.points, 0);
  const score = Math.min(100, Math.round(total));
  if (!score) return { score: 0, factors: [] as GearFactor[] };
  const ranked = raw
    .map((f) => {
      const exact = (f.points * score) / total;
      return { ...f, points: Math.floor(exact), fraction: exact - Math.floor(exact) };
    })
    .sort((a, b) => b.fraction - a.fraction);
  const rest = score - ranked.reduce((sum, f) => sum + f.points, 0);
  for (let i = 0; i < rest; i++) ranked[i]!.points++;
  const factors = ranked
    .filter((f) => f.points > 0)
    .sort((a, b) => b.points - a.points)
    .map(({ label, points, kind }) => ({ label, points, kind }));
  return { score, factors };
}

function intrinsicValue(item: EquipmentItem, slot: string, rolls: Signal[]) {
  const raw: GearFactor[] = [];
  const add = (kind: GearFactor['kind'], label: string, points: number) => {
    if (points > 0 && Number.isFinite(points)) raw.push({ kind, label, points });
  };
  const base = item.rarity === 'normal';
  const level = item.rarity === 'unique' ? 0 : (item.itemLevel ?? 0);
  const levelWeight = level && level < 65 ? 0.55 + 0.45 * (level / 65) : 1;
  const scale = levelWeight * (base ? 0.35 : item.rarity === 'magic' ? 0.85 : 1);
  const ranking = new Map<Trait, number>();
  for (const f of rolls) {
    add('roll', f.label, f.strength * slotWeight(slot, f.key) * 13 * scale);
    ranking.set(f.key, Math.max(f.strength, ranking.get(f.key) ?? 0));
  }
  const stat = (...keys: Trait[]) => Math.max(...keys.map((k) => ranking.get(k) ?? 0));
  const combine = (label: string, a: number, b: number) =>
    add('combo', label, Math.min(a, b, 1) * 6 * scale);
  if (!base) {
    combine('Защита и сопротивления', stat('life', 'shield'), stat('res', 'chaosRes'));
    if (slot === 'boots')
      combine('Бег и защита', stat('speed'), stat('life', 'shield', 'res'));
    combine(
      'Урон и скорость атак',
      stat('physical', 'elemental', 'projectile'),
      stat('attack'),
    );
    combine('Чары и скорость сотворения', stat('spell', 'skill'), stat('cast'));
    combine('Дух и приспешники', stat('spirit'), stat('minion'));
  }
  const stats = item.properties;
  const dps = Math.max((stats.physicalDps ?? 0) / 600, (stats.totalDps ?? 0) / 800);
  const defences =
    ((stats.armour ?? 0) / 1500 +
      (stats.evasion ?? 0) / 1500 +
      (stats.energyShield ?? 0) / 600) *
    (slot === 'body' ? 1 : 2.4);
  // Final totals partly contain the rolled stats. Limit their additional
  // contribution if the corresponding modifier has already received points.
  add(
    'base',
    Math.round(stats.totalDps ?? stats.physicalDps ?? 0) + ' DPS',
    Math.min(1.4, dps) * (stat('physical', 'elemental', 'attack') ? 8 : 13) * scale,
  );
  if (stats.criticalChance && !stat('crit'))
    add(
      'base',
      'Крит. шанс ' + String(stats.criticalChance).replace('.', ',') + '%',
      Math.min(5, stats.criticalChance / 2) * scale,
    );
  if (stats.attacksPerSecond && !dps && !stat('attack'))
    add(
      'base',
      'Атак в секунду ' + String(stats.attacksPerSecond).replace('.', ','),
      Math.min(4, stats.attacksPerSecond * 2) * scale,
    );
  add(
    'base',
    'Итоговая защита',
    Math.min(1.4, defences) * (stat('armour', 'evasion', 'shield') ? 7 : 12) * scale,
  );
  if (stats.block && !stat('block'))
    add('base', 'Блок ' + stats.block + '%', Math.min(5, stats.block / 6) * scale);
  if (stats.spirit && !stat('spirit'))
    add('base', stats.spirit + ' духа', Math.min(6, stats.spirit / 20) * scale);

  // A level number alone is not evidence that an unrecognized rare has value.
  const recognized = raw.length > 0;
  if (recognized || (base && level && Object.hasOwn(bases, item.baseType))) {
    if (level)
      add(
        'base',
        'Уровень предмета ' + level,
        base
          ? 3 + Math.min(10, Math.max(0, level - 75))
          : Math.min(3, Math.max(0, level - 72) / 4),
      );
    if (item.quality)
      add(
        'base',
        'Качество ' + item.quality + '%',
        Math.min(4, item.quality / (base ? 5 : 10)),
      );
    if (item.sockets?.total)
      add('base', 'Гнёзда ×' + item.sockets.total, Math.min(3, item.sockets.total) * 2);
    if (item.baseDefencePercentile)
      add(
        'base',
        'Защита базы ' + item.baseDefencePercentile + '%',
        Math.max(0, item.baseDefencePercentile - 50) / 16,
      );
  }
  return normalize(raw);
}

export function gearDemand(
  item: EquipmentItem,
  league: string,
  now = Date.now(),
  meta: BuildData = seed,
) {
  const slot = itemSlot(item);
  const features = signals(item);
  const groups = new Map<number, Signal>();
  const eligible = item.identified && !item.veiled;
  if (eligible) {
    for (const f of features) {
      if ((groups.get(f.group)?.strength ?? 0) < f.strength) groups.set(f.group, f);
    }
  }
  const rolls = [...groups.values()].sort((a, b) => b.strength - a.strength);
  const { score: baseScore, factors } = eligible
    ? intrinsicValue(item, slot, rolls)
    : { score: 0, factors: [] };
  const build = baseScore
    ? preferredBuild(item, league, slot, rolls, now, meta)
    : undefined;
  // Convert fit and popularity to one bounded contribution. Pricing reads
  // this delta once and never multiplies an observed listing by popularity.
  const gain = build
    ? Math.min(
        100 - baseScore,
        Math.round((7 * Math.sqrt(Math.min(1, build.share / 20)) * build.fit) / 100),
      )
    : 0;
  if (gain) factors.push({ kind: 'build', label: 'Популярность билда', points: gain });
  const reasons = [...new Set(rolls.map((f) => names[f.key]))];
  if (item.properties.totalDps)
    reasons.unshift(Math.round(item.properties.totalDps) + ' DPS');
  return {
    score: baseScore + gain,
    baseScore,
    factors,
    ...(build
      ? {
          build: build.archetype.name + ' · ' + build.archetype.title,
          share: build.share,
          buildFit: build.fit,
          buildDate: meta.capturedAt.split('-').reverse().join('.'),
        }
      : {}),
    reasons: reasons.slice(0, 3).join(', ') || factors[0]?.label || '',
    features: rolls,
    slot,
  };
}
