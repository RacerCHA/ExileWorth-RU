import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, glass, radii, spacing, typography } from '@vaaluation/ui';
import {
  type PermissionState,
  openSystemSettings,
  requestAccessibility,
  resetAccessibility,
  restartApp,
} from '../native/VLPermissions';

export function AccessibilityCard({
  status,
  shortcut,
}: {
  status?: PermissionState | undefined;
  shortcut: string | null;
}) {
  const granted = status === 'granted';
  const denied = status === 'denied';
  const title = granted
    ? 'Доступ разрешён'
    : denied
      ? 'Нужен доступ'
      : 'Проверка доступа…';
  return (
    <Pressable
      testID="accessibility-card"
      accessibilityRole="button"
      accessibilityLabel={title + '. Открыть настройки универсального доступа'}
      accessibilityHint="Откроет настройки управления приложениями в macOS"
      onPress={() => openSystemSettings('accessibility')}
      style={({ pressed }) => [
        styles.card,
        granted && styles.ready,
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={[styles.heading, granted && styles.green]}>
        {granted ? '✓ ' : ''}
        {title}
      </Text>
      <Text style={styles.body}>
        {denied
          ? 'Разрешите копирование предметов.'
          : shortcut
            ? shortcut + ' при наведении'
            : 'Клавиши оценки отключены'}
      </Text>
      <Text style={styles.link}>Универсальный доступ ↗</Text>
    </Pressable>
  );
}

export function ScreenRecordingCard({ status }: { status: PermissionState | undefined }) {
  const granted = status === 'granted';
  return (
    <Pressable
      testID="screen-recording-card"
      accessibilityRole="button"
      accessibilityLabel="Открыть настройки записи экрана и системного звука"
      accessibilityHint="Запись экрана нужна только для распознавания наград за комбинации рун в PoE 2"
      onPress={() => openSystemSettings('screenRecording')}
      style={({ pressed }) => [
        styles.card,
        styles.screenCard,
        granted && styles.ready,
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={styles.link}>Запись экрана ↗</Text>
      <Text style={[styles.body, granted && styles.green]}>
        {granted ? '✓ Доступ разрешён' : 'Для комбинаций рун'}
      </Text>
    </Pressable>
  );
}

export function AccessibilityRestart() {
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  return (
    <View style={styles.box}>
      <Text style={styles.body}>
        {failed
          ? 'Не удалось перезапустить приложение. Закройте ExileWorth с помощью ⌘Q и откройте снова.'
          : 'Доступ уже разрешён? Если предупреждение осталось, перезапустите ExileWorth.'}
      </Text>
      <Pressable
        accessibilityRole="button"
        testID="accessibility-restart"
        disabled={pending}
        style={[styles.button, styles.restart]}
        onPress={async () => {
          setPending(true);
          try {
            await restartApp();
          } catch {
            setFailed(true);
            setPending(false);
          }
        }}
      >
        <Text style={styles.buttonText}>{pending ? 'Перезапуск…' : 'Перезапустить'}</Text>
      </Pressable>
    </View>
  );
}

/**
 * How to grant Accessibility, including the case that trips people up: an
 * ExileWorth entry already switched on that belongs to an older copy.
 */
export function AccessibilityHelp() {
  return (
    <View style={styles.box} testID="accessibility-help">
      <Text style={styles.body}>
        Нажмите «Разрешить доступ» и включите ExileWorth в разделе «Системные настройки →
        Конфиденциальность и безопасность → Управление устройством и доступ к данным». В
        предыдущих версиях macOS раздел называется «Универсальный доступ».
      </Text>
      <View style={styles.row}>
        <Pressable
          style={[styles.button, styles.primary]}
          onPress={() => {
            requestAccessibility().catch(() => {});
          }}
          accessibilityRole="button"
          testID="accessibility-allow"
        >
          <Text style={[styles.buttonText, styles.primaryText]}>Разрешить доступ…</Text>
        </Pressable>
        <Pressable
          style={styles.button}
          onPress={() => {
            resetAccessibility().catch(() => {});
          }}
          accessibilityRole="button"
          testID="accessibility-reset"
        >
          <Text style={styles.buttonText}>Сбросить разрешение</Text>
        </Pressable>
        <Pressable
          style={styles.button}
          onPress={() => openSystemSettings('accessibility')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Системные настройки</Text>
        </Pressable>
      </View>
      <AccessibilityRestart />
      <Text style={styles.body}>
        Если перезапуск не помог, возможно, macOS сохранила разрешение для старой копии.
        Сбросьте разрешение и снова предоставьте доступ.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 12,
    gap: 4,
    backgroundColor: '#2b191b',
    borderColor: '#75403b',
    borderWidth: 1,
    borderRadius: 10,
  },
  screenCard: {
    marginTop: 7,
    paddingVertical: 8,
    backgroundColor: glass.border,
    borderColor: glass.border,
  },
  ready: { backgroundColor: '#14251e', borderColor: '#305442' },
  heading: { fontSize: 13, fontWeight: '600', color: '#ffb5a2' },
  green: { color: '#99e3b5' },
  link: { fontSize: 12, fontWeight: '500', color: colors.textPrimary, marginTop: 3 },
  box: { gap: spacing.sm, marginTop: spacing.sm },
  body: { fontSize: typography.sizeCaption, lineHeight: 16, color: colors.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  button: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: glass.border,
  },
  restart: { alignSelf: 'flex-start', paddingVertical: spacing.sm },
  primary: { backgroundColor: colors.vaalRed, borderColor: colors.vaalRed },
  buttonText: { fontSize: typography.sizeCaption, color: colors.textPrimary },
  primaryText: { color: '#ffffff', fontWeight: '600' },
});
