import type { Game } from '@vaaluation/shared-types';
import type { Activity } from '../native/VLTrade';

export const classes: Record<Game, Record<string, string[]>> = {
  poe1: {
    Duelist: ['Slayer', 'Gladiator', 'Champion'],
    Marauder: ['Juggernaut', 'Berserker', 'Chieftain'],
    Ranger: ['Deadeye', 'Warden', 'Pathfinder'],
    Scion: ['Ascendant', 'Reliquarian', 'Luminary'],
    Shadow: ['Assassin', 'Saboteur', 'Trickster'],
    Templar: ['Inquisitor', 'Hierophant', 'Guardian'],
    Witch: ['Necromancer', 'Elementalist', 'Occultist'],
  },
  poe2: {
    Druid: ['Shaman', 'Oracle'],
    Duelist: ['Knight', 'Master-at-Arms'],
    Huntress: ['Amazon', 'Ritualist', 'Spirit Walker'],
    Mercenary: ['Witchhunter', 'Gemling Legionnaire', 'Tactician'],
    Monk: ['Invoker', 'Acolyte of Chayula', 'Martial Artist'],
    Ranger: ['Deadeye', 'Pathfinder'],
    Shadow: ['Assassin', 'Infiltrator'],
    Sorceress: ['Stormweaver', 'Chronomancer', 'Disciple of Varashta'],
    Warrior: ['Titan', 'Warbringer', 'Smith of Kitava'],
    Witch: ['Blood Mage', 'Infernalist', 'Lich', 'Abyssal Lich'],
  },
};
// Keep identifiers used in settings, portraits and logs language-neutral.
const poe2ClassLabels: Record<string, string> = {
  Witch: 'Ведьма',
  Infernalist: 'Инферналист',
  'Blood Mage': 'Маг крови',
  Lich: 'Лич',
  'Abyssal Lich': 'Лич Бездны',
  Ranger: 'Охотница',
  Deadeye: 'Снайпер',
  Pathfinder: 'Следопыт',
  Duelist: 'Дуэлянт',
  'Master-at-Arms': 'Мастер оружия',
  Knight: 'Рыцарь',
  Shadow: 'Тень',
  Assassin: 'Убийца',
  Infiltrator: 'Лазутчик',
  Warrior: 'Воин',
  Titan: 'Титан',
  Warbringer: 'Вестник войны',
  'Smith of Kitava': 'Кузнец Китавы',
  Sorceress: 'Чародейка',
  Stormweaver: 'Ткач бурь',
  Chronomancer: 'Хрономант',
  'Disciple of Varashta': 'Ученица Варашты',
  Huntress: 'Копейщица',
  Amazon: 'Амазонка',
  'Spirit Walker': 'Ходящая среди духов',
  Ritualist: 'Ритуалист',
  Mercenary: 'Наёмник',
  Tactician: 'Тактик',
  Witchhunter: 'Охотник на ведьм',
  'Gemling Legionnaire': 'Легионер каменитов',
  Monk: 'Монах',
  'Martial Artist': 'Мастер боевых искусств',
  Invoker: 'Заклинатель стихий',
  'Acolyte of Chayula': 'Служитель Чаюлы',
  Druid: 'Друид',
  Oracle: 'Оракул',
  Shaman: 'Шаман',
};
export function classLabel(game: Game, role: string) {
  return game === 'poe2' ? (poe2ClassLabels[role] ?? role) : role;
}

const roleKey = (role: string) => role.toLowerCase().replace(/ё/g, 'е');
const russianRoles = new Map(
  Object.entries(poe2ClassLabels).map(([role, label]) => [roleKey(label), role]),
);

export interface Character {
  name: string;
  base: string;
  ascendancy: string;
  level: string;
}
export const blank: Character = { name: '', base: '', ascendancy: '', level: '' };
export function validCharacter(game: Game, c: Character) {
  return (
    !!c &&
    typeof c.name === 'string' &&
    c.name.length <= 64 &&
    Object.keys(classes[game]).includes(c.base) &&
    (c.ascendancy === '' || classes[game][c.base]?.includes(c.ascendancy)) &&
    typeof c.level === 'string' &&
    /^(?:[1-9]\d?|100)?$/.test(c.level)
  );
}

export function detected(game: Game, event: Activity['character']): Character | null {
  if (!event || typeof event.role !== 'string') return null;
  const role =
    game === 'poe2' ? (russianRoles.get(roleKey(event.role)) ?? event.role) : event.role;
  const base = Object.keys(classes[game]).find(
    (b) => b === role || classes[game][b]?.includes(role),
  );
  if (!base) return null;
  const c = {
    name: event.name,
    base,
    ascendancy: role === base ? '' : role,
    level: String(event.level),
  };
  return validCharacter(game, c) ? c : null;
}

// A pinned character must never inherit an unrelated player's level or class.
export function resolveCharacter(saved: Character | null, latest: Character | null) {
  if (!saved) return latest;
  if (!latest || !saved.name || saved.name !== latest.name || saved.base !== latest.base)
    return saved;
  return {
    ...saved,
    level: String(Math.max(Number(saved.level), Number(latest.level))),
    ascendancy: latest.ascendancy || saved.ascendancy,
  };
}
