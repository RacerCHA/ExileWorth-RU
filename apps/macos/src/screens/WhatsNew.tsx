import React, { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Settings,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { HotkeyConfig } from '@vaaluation/shared-types';
import { formatCombo } from '../state/formatCombo';
import notes from '../assets/changes.json';
import screenshot from '../assets/runeshapes.png';

const dismissed = 'ew.release.dismissed';
const seen = 'ew.release.seen';

export function useReleaseNews() {
  const [unread, setUnread] = useState(() => Settings.get(seen) !== notes.id);
  const [preview, setPreview] = useState(() => Settings.get(dismissed) !== notes.id);
  return {
    unread,
    preview,
    read: () => {
      Settings.set({ [seen]: notes.id });
      setUnread(false);
    },
    dismiss: () => {
      Settings.set({ [dismissed]: notes.id });
      setPreview(false);
    },
  };
}

export function ReleaseCard({
  open,
  dismiss,
}: {
  open: () => void;
  dismiss: () => void;
}) {
  return (
    <View style={s.card}>
      <View style={s.flex}>
        <Text style={s.kicker}>✧ ЧТО НОВОГО</Text>
        <Text style={s.heading}>{notes.title}</Text>
        <Text style={s.body}>{notes.summary}</Text>
      </View>
      <Pressable style={s.button} onPress={open}>
        <Text style={s.action}>Что нового →</Text>
      </Pressable>
      <Pressable accessibilityLabel="Скрыть объявление" style={s.close} onPress={dismiss}>
        <Text style={s.body}>✕</Text>
      </Pressable>
    </View>
  );
}

export function WhatsNew({ hotkeys }: { hotkeys: HotkeyConfig }) {
  const [zoom, setZoom] = useState(false);
  return (
    <ScrollView contentContainerStyle={s.page}>
      <Text style={s.title}>Новое</Text>
      <Text style={s.kicker}>POE 1 И POE 2 / MAC</Text>
      <Text style={s.heading}>{notes.title}</Text>
      <Text style={s.body}>{notes.summary}</Text>
      <View style={s.history}>
        <Text style={s.heading}>Главное</Text>
        {notes.changes.map((change) => (
          <Text key={change} style={s.body}>
            • {change}
          </Text>
        ))}
        <Text style={s.body}>• {notes.mac}</Text>
      </View>
      {notes.previous.map((update) => (
        <View key={update.version} style={s.history}>
          <Text style={s.kicker}>ПРЕДЫДУЩЕЕ ОБНОВЛЕНИЕ · {update.version}</Text>
          <Text style={s.heading}>{update.title}</Text>
          <Text style={s.body}>{update.summary}</Text>
          {update.changes.map((change) => (
            <Text key={change} style={s.body}>
              • {change}
            </Text>
          ))}
          {update.mac ? <Text style={s.body}>• {update.mac}</Text> : null}
        </View>
      ))}
      <Text style={s.heading}>Комбинации рун · PoE 2</Text>
      <Pressable
        onPress={() => setZoom(!zoom)}
        accessibilityLabel="Изменить размер снимка"
      >
        <Image
          source={screenshot}
          resizeMode="contain"
          style={[s.image, zoom && s.zoom]}
        />
        <Text style={s.link}>{zoom ? 'Уменьшить снимок' : 'Увеличить снимок ↗'}</Text>
      </Pressable>
      <Text style={s.body}>{notes.caption}</Text>
      <View style={s.history}>
        <Text style={s.heading}>Длинные списки</Text>
        {notes.steps.map((step, i) => (
          <Text key={step} style={s.body}>
            {i + 1}. {step}
          </Text>
        ))}
      </View>
      <View style={s.history}>
        <Text style={s.heading}>Как читать результат</Text>
        <Text style={s.body}>{notes.pricing}</Text>
        <Text style={s.body}>{notes.partial}</Text>
      </View>
      <View style={s.history}>
        <Text style={s.kicker}>СПИСОК НАБЛЮДЕНИЯ · POE 1 И POE 2</Text>
        <Text style={s.heading}>{notes.watchlist.title}</Text>
        <Text style={s.body}>{notes.watchlist.intro}</Text>
        {notes.watchlist.steps.map((step, i) => (
          <Text key={step} style={s.body}>
            {i + 1}. {step}
          </Text>
        ))}
        <Text style={s.body}>{notes.watchlist.live}</Text>
      </View>
      <View style={s.history}>
        <Text style={s.kicker}>НАСТРОЙКИ MAC</Text>
        <Text style={s.heading}>
          Проверка цены · {formatCombo(hotkeys.priceCheck)}
          {'\u3000'} Проверка с закреплением · {formatCombo(hotkeys.priceCheckPersistent)}
        </Text>
        <Text style={s.body}>
          Изменить сочетания можно в разделе «Настройки → Сочетания клавиш».
        </Text>
        <Text style={s.body}>
          Откройте «Системные настройки → Конфиденциальность и безопасность». Включите оба
          разрешения для ExileWorth и перезапустите приложение.
        </Text>
        <Text style={s.body}>
          1. Универсальный доступ (на некоторых Mac — управление устройством и доступ к
          данным) нужен для копирования предметов под курсором.
        </Text>
        <Text style={s.body}>
          2. Запись экрана и системного звука нужна для чтения наград. Звук не
          записывается.
        </Text>
        <Text style={s.body}>{notes.display}</Text>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    borderRadius: 12,
    borderColor: '#80343d',
    borderWidth: 1,
    backgroundColor: '#28171c',
    marginVertical: 7,
  },
  flex: { flex: 1, gap: 4 },
  kicker: { color: '#ffadb4', fontSize: 11, fontWeight: '600', letterSpacing: 1 },
  heading: { fontSize: 17, fontWeight: '700', color: '#fff7f2' },
  body: { fontSize: 13, lineHeight: 19, color: '#d8ccc9' },
  button: {
    backgroundColor: '#ab1d31',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 7,
  },
  action: { fontWeight: '600', color: '#fff' },
  close: { alignSelf: 'flex-start', padding: 3 },
  page: { padding: 24, gap: 13 },
  title: { fontSize: 25, fontWeight: '700', color: '#fff' },
  image: {
    width: '100%',
    aspectRatio: 1756 / 1234,
    maxHeight: 300,
    backgroundColor: '#191516',
    borderRadius: 10,
  },
  zoom: { maxHeight: 1400 },
  link: { color: '#ffadb4', marginTop: 6 },
  history: { padding: 14, borderRadius: 9, backgroundColor: '#1e191b', gap: 6 },
});
