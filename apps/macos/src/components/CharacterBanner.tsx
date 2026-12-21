import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Image,
  NativeModules,
  Pressable,
  Settings,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { Game } from '@vaaluation/shared-types';
import { ChoiceRow } from './ChoiceMenu';
import { duration } from '../state/duration';
import type { Activity } from '../native/VLTrade';
import {
  classes,
  classLabel,
  blank,
  detected,
  resolveCharacter,
  validCharacter,
  type Character,
} from '../state/character';
import agility from '../assets/classes/agility.png';
import strength from '../assets/classes/strength.png';
import spirit from '../assets/classes/spirit.png';
import witch from '../assets/classes/witch.png';

// Each sheet contains four panoramic strips. Crop inside the seams, keeping
// the eyes in frame at both compact and expanded heights.
const art: Record<string, [number, number]> = {
  Ranger: [agility, 0],
  Duelist: [agility, 1],
  Shadow: [agility, 2],
  Scion: [agility, 3],
  Marauder: [strength, 0],
  Templar: [strength, 1],
  Warrior: [strength, 2],
  Mercenary: [strength, 3],
  Monk: [spirit, 0],
  Sorceress: [spirit, 1],
  Huntress: [spirit, 2],
  Druid: [spirit, 3],
  Witch: [witch, 0],
};

function Portrait({
  portrait,
  width,
  height,
  selected,
  onReady,
}: {
  portrait: string;
  width: number;
  height: number;
  selected: boolean;
  onReady: (name: string) => void;
}) {
  const [source, row] = art[portrait]!;
  const strip = Math.max(height + 12, width / 3);
  // Keep these high eye lines visible even when the banner gets very wide.
  const overflow = strip - height;
  const cropTop =
    portrait === 'Duelist'
      ? Math.min(overflow * 0.15, strip * 0.18 - height * 0.22)
      : portrait === 'Warrior'
        ? Math.min(overflow * 0.2, strip * 0.17 - height * 0.18)
        : overflow * 0.34;
  return (
    <Image
      accessible={false}
      testID={selected ? 'portrait-' + portrait : 'previous-' + portrait}
      onLoad={selected ? () => onReady(portrait) : undefined}
      source={source}
      resizeMode="stretch"
      style={{
        position: 'absolute',
        width: strip * 3,
        height: strip * (source === witch ? 1 : 4),
        left: (width - strip * 3) * 0.7,
        top: -row * strip - Math.max(0, cropTop),
      }}
    />
  );
}

function Action({
  label,
  press,
  active = false,
  disabled = false,
}: {
  label: string;
  press?: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={press}
      style={[s.button, active && s.active, disabled && { opacity: 0.7 }]}
    >
      <Text style={s.action}>{label}</Text>
    </Pressable>
  );
}

function CharacterFinder({
  game,
  select,
  close,
}: {
  game: Game;
  select: (value: Character) => void;
  close: () => void;
}) {
  const [matches, setMatches] = useState<Character[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, show] = useState('');
  async function scan() {
    setBusy(true);
    show('');
    setMatches([]);
    try {
      const events: Activity['character'][] =
        await NativeModules.VLTrade.recentCharacters(game);
      const results = events
        .map((event) => detected(game, event))
        .filter((c): c is Character => !!c);
      setMatches(results);
      show(
        results.length
          ? 'Выберите запись о повышении уровня и проверьте данные перед закреплением. Уровень мог измениться.'
          : 'Повышений уровня не найдено. Смена локаций по-прежнему отслеживается. Повторите после повышения уровня.',
      );
    } catch {
      show(
        'Не удалось прочитать журнал игры. Запустите игру на этом Mac или введите данные вручную.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.editor}>
      <Text style={s.caption}>Найти персонажа на этом Mac</Text>
      <Text style={s.note}>
        Поиск в последних 8 МБ журнала {game === 'poe1' ? 'PoE 1' : 'PoE 2'} находит
        системные сообщения о повышении уровня. Имя, класс и уровень персонажа остаются на
        этом Mac.
      </Text>
      <View style={s.row}>
        <Action
          label={busy ? 'Поиск…' : 'Проверить журнал'}
          disabled={busy}
          active
          press={scan}
        />
        <Action label="Ввести вручную" press={() => select(blank)} />
        <View style={{ flex: 1 }} />
        <Action label="Отмена" press={close} />
      </View>
      {!!message && <Text style={s.note}>{message}</Text>}
      {matches.map((c) => (
        <Action
          key={c.name}
          label={[
            c.name,
            classLabel(game, c.ascendancy || c.base),
            'Уровень ' + c.level,
          ].join(' · ')}
          press={() => select(c)}
        />
      ))}
    </View>
  );
}

export function CharacterBanner({
  game,
  activity,
  watching,
}: {
  game: Game;
  activity: Activity | null;
  watching: boolean;
}) {
  const key = 'ew.character.' + game;
  const [saved, setSaved] = useState<Character | null>(() => {
    const value = Settings.get(key);
    return validCharacter(game, value) ? value : null;
  });
  const [draft, setDraft] = useState<Character | null>(null);
  const [compact, collapse] = useState(
    () => Settings.get('ew.character.compact') === true,
  );
  const [width, resize] = useState(0);
  const latest = detected(game, activity?.character);
  const current = resolveCharacter(saved, latest);
  useEffect(() => {
    if (
      saved &&
      current &&
      (saved.level !== current.level || saved.ascendancy !== current.ascendancy)
    ) {
      Settings.set({ [key]: current });
      setSaved(current);
    }
  }, [saved, current, key]);
  const artworkKey = 'ew.artwork.' + game;
  const portraits = Object.keys(classes[game]);
  const [chosen, choose] = useState<string>(() => {
    const value = Settings.get(artworkKey);
    return portraits.includes(value) ? value : '';
  });
  const [finding, find] = useState(false);
  const [picking, pick] = useState(false);
  const [index, advance] = useState(() => Math.floor(Math.random() * portraits.length));
  const [reduced, reduce] = useState(true);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (mounted) reduce(value);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      reduce,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  const profile = draft ?? current;
  const rotate = !reduced && !chosen && !profile && !picking && !finding;
  useEffect(() => {
    if (!rotate) return;
    const timer = setInterval(() => advance((i) => (i + 1) % portraits.length), 30000);
    return () => clearInterval(timer);
  }, [rotate, portraits.length]);
  const portrait = draft?.base || chosen || current?.base || portraits[index]!;
  const small = compact && !draft;
  const height = small ? (activity?.area ? 82 : 68) : 144;
  // Keep the last loaded crop underneath until the new native image is ready.
  const [loaded, setLoaded] = useState<string | null>(null);
  const layers = loaded && loaded !== portrait ? [loaded, portrait] : [portrait];
  const area = !draft && activity?.area;
  const visit = [
    activity?.areaLevel && 'Уровень области ' + activity.areaLevel,
    activity?.visitSeconds != null && duration(activity.visitSeconds) + ' за посещение',
  ]
    .filter(Boolean)
    .join('   ·   ');
  const info = [
    profile?.level && 'Уровень ' + profile.level,

    current && !draft && (saved ? 'Закреплён' : 'Последнее повышение'),
  ]
    .filter(Boolean)
    .join('   ·   ');
  function save(value: Character | null) {
    Settings.set({ [key]: value ?? {} });
    setSaved(value);
    setDraft(null);
  }
  return (
    <View style={s.panel}>
      <View
        style={[s.banner, { height }]}
        onLayout={(e) => resize(e.nativeEvent.layout.width)}
      >
        {width > 0 &&
          layers.map((name) => (
            <Portrait
              key={name}
              portrait={name}
              width={width}
              height={height}
              selected={name === portrait}
              onReady={setLoaded}
            />
          ))}
        <View style={s.shade} />
        <View style={s.copy}>
          <Text style={s.gold} numberOfLines={1}>
            {area && !profile
              ? 'ОБЛАСТЬ   /   ' + (game === 'poe1' ? 'POE 1' : 'POE 2')
              : profile?.base
                ? [profile.base, profile.ascendancy]
                    .map((role) => classLabel(game, role))
                    .filter(Boolean)
                    .join('   /   ')
                    .toUpperCase()
                : 'EXILEWORTH   /   ' + (game === 'poe1' ? 'POE 1' : 'POE 2')}
          </Text>
          <Text
            style={[s.name, small && { fontSize: 18 }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.65}
          >
            {profile?.name ||
              classLabel(game, profile?.base ?? '') ||
              area ||
              'Добро пожаловать, изгнанник'}
            {(small || area) && profile?.level ? '  ·  Ур. ' + profile.level : ''}
          </Text>
          {area || !small ? (
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={s.caption}
            >
              {area
                ? [profile && area, visit].filter(Boolean).join('   ·   ')
                : profile
                  ? info
                  : 'Найдите персонажа по недавним повышениям уровня.'}
            </Text>
          ) : null}
          {!small && !draft && (
            <View style={s.row}>
              <Action
                label="Найти персонажа"
                active={!current || finding}
                press={() => {
                  pick(false);
                  find(!finding);
                }}
              />
              <Action
                label="Выбрать фон"
                active={picking}
                press={() => {
                  find(false);
                  pick(!picking);
                }}
              />
              {current && (
                <Action
                  label="Изменить"
                  press={() => {
                    pick(false);
                    find(false);
                    setDraft(current);
                  }}
                />
              )}
            </View>
          )}
        </View>
        {!draft && (
          <View style={s.corner}>
            <Action
              label={small ? 'Развернуть ⌄' : 'Свернуть ⌃'}
              press={() => {
                Settings.set({ 'ew.character.compact': !compact });
                pick(false);
                find(false);
                collapse(!compact);
              }}
            />
          </View>
        )}
      </View>
      {finding && (
        <CharacterFinder
          game={game}
          close={() => find(false)}
          select={(c) => {
            find(false);
            setDraft(c);
          }}
        />
      )}
      {picking && (
        <View style={s.editor}>
          <Text style={s.note}>
            В автоматическом режиме фон зависит от класса персонажа. Если класс
            неизвестен, фоны будут сменяться.
          </Text>
          <View style={s.artworkMenu}>
            {['', ...portraits].map((base) => (
              <ChoiceRow
                artwork
                key={base}
                label={classLabel(game, base) || 'Автоматически'}
                active={base === chosen}
                onPress={() => {
                  Settings.set({ [artworkKey]: base });
                  choose(base);
                }}
              />
            ))}
          </View>
          <View style={s.row}>
            <View style={{ flex: 1 }} />
            <Action label="Готово" press={() => pick(false)} />
          </View>
        </View>
      )}
      {draft && (
        <View style={s.editor}>
          <Text style={s.caption}>
            Выберите класс для просмотра фона. Имя и уровень можно не указывать.
          </Text>
          <View style={s.row}>
            {Object.keys(classes[game]).map((base) => (
              <Action
                label={classLabel(game, base)}
                key={base}
                active={draft.base === base}
                press={() => {
                  if (base !== draft.base) setDraft({ ...draft, base, ascendancy: '' });
                }}
              />
            ))}
          </View>
          {draft.base !== '' && (
            <View style={s.row}>
              <Text style={s.note}>Восхождение</Text>
              {['', ...classes[game][draft.base]!].map((a) => (
                <Action
                  key={a}
                  label={classLabel(game, a) || 'Нет'}
                  active={draft.ascendancy === a}
                  press={() => setDraft({ ...draft, ascendancy: a })}
                />
              ))}
            </View>
          )}
          <View style={s.row}>
            <TextInput
              accessibilityLabel="Имя персонажа"
              placeholder="Имя персонажа"
              placeholderTextColor="#bdb2b5"
              style={[s.field, { flex: 1 }]}
              maxLength={64}
              value={draft.name}
              onChangeText={(name) => setDraft({ ...draft, name })}
            />
            <TextInput
              accessibilityLabel="Уровень персонажа"
              placeholder="Уровень 1–100"
              placeholderTextColor="#bdb2b5"
              style={[s.field, { width: 116 }]}
              value={draft.level}
              onChangeText={(level) => setDraft({ ...draft, level })}
            />
          </View>
          {draft.level !== '' && !/^(?:[1-9]\d?|100)$/.test(draft.level) && (
            <Text style={s.caption}>Введите целое число от 1 до 100.</Text>
          )}
          <Text style={s.note}>
            {watching
              ? 'В автоматическом режиме берётся последнее повышение уровня из журнала этой игры. Закрепите имя, чтобы следить за конкретным персонажем.'
              : 'Для автоматического определения уровня включите отслеживание торговых сообщений в настройках.'}
          </Text>
          <View style={s.row}>
            <Action label="Автоматически по журналу" press={() => save(null)} />
            <View style={{ flex: 1 }} />
            <Action label="Отмена" press={() => setDraft(null)} />
            <Action
              label="Закрепить персонажа"
              disabled={!validCharacter(game, draft)}
              active
              press={() => save({ ...draft, name: draft.name.trim() })}
            />
          </View>
        </View>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  panel: {
    backgroundColor: '#1a1619',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#493338',
    overflow: 'hidden',
  },
  banner: {
    justifyContent: 'center',
    paddingHorizontal: 20,
    backgroundColor: '#180f12',
    overflow: 'hidden',
  },
  shade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(12,6,10,.21)' },
  copy: { width: '62%', gap: 4, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  gold: { color: '#f6cd96', fontWeight: '600', letterSpacing: 1.4, fontSize: 11 },
  name: { fontFamily: 'Georgia', fontSize: 28, color: '#fff4e1' },
  caption: { fontSize: 13, color: '#f4e9e7', marginBottom: 4 },
  note: { fontSize: 12, color: '#d2c5c6' },
  corner: { position: 'absolute', right: 12, bottom: 12, flexDirection: 'row', gap: 6 },
  button: {
    borderWidth: 1,
    borderRadius: 6,
    borderColor: '#60494b',
    backgroundColor: 'rgba(26,19,22,.88)',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  active: { backgroundColor: '#ae1728', borderColor: '#da3b4b' },
  action: { fontSize: 12, fontWeight: '500', color: '#fff4ee' },
  artworkMenu: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    padding: 5,
    borderRadius: 9,
    backgroundColor: '#211c1e',
    borderWidth: 1,
    borderColor: '#403539',
  },
  editor: { padding: 16, gap: 11 },
  field: {
    padding: 7,
    color: '#fff4ee',
    backgroundColor: '#100e10',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#493d41',
    fontSize: 13,
  },
});
