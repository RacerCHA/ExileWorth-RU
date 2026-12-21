import React, { useCallback, useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  effectiveListingStatus,
  GAMES,
  gameLabel,
  LISTING_STATUSES,
  leagueChange,
  listingStatusChange,
  resolveLeagueId,
  selectedLeagueId,
} from '@vaaluation/shared-types';
import type { CopyModifiers, HotkeyAction } from '@vaaluation/shared-types';
import { colors, radii, spacing, typography } from '@vaaluation/ui';
import { listingStatusLabel } from '../components/SellersMenu';
import { Section } from '../components/Section';
import { useSettings } from '../state/SettingsContext';
import { usePermissions } from '../hooks/usePermissions';
import { useLeagues } from '../hooks/useLeagues';
import { useLoginItem } from '../hooks/useLoginItem';
import { describeLastCheck, useUpdates } from '../hooks/useUpdates';
import { formatCombo } from '../state/formatCombo';
import type { HotkeyErrors } from '../native/VLHotkeys';
import {
  applyHotkeysFromSettings,
  cancelCapture,
  captureNextKeyCombo,
} from '../native/VLHotkeys';
import { openSystemSettings } from '../native/VLPermissions';
import { AccessibilityHelp } from '../components/AccessibilityHelp';
import { copySteamLaunchOption } from '../native/VLClipboard';

/** Where to get ExileWorth by hand when the in-app update can't reach the server. */
const WEBSITE_DOWNLOAD = 'https://wild-butterfly.github.io/ExileWorth/';

/**
 * Plain names, each with a line saying what it does.
 *
 * "Persistent overlay" described the implementation rather than the
 * difference a user would feel, so the two price checks could not be told
 * apart from their labels at all.
 */
const HOTKEY_LABELS: Record<HotkeyAction, { title: string; detail: string }> = {
  priceCheck: {
    title: 'Проверить цену',
    detail:
      'Наведите курсор на предмет и нажмите сочетание. Щелчок вне окна закроет его.',
  },
  priceCheckPersistent: {
    title: 'Проверить цену и закрепить',
    detail: 'Окно останется на экране, пока вы не нажмёте Escape или ✕.',
  },
  toggleOverlay: {
    title: 'Показать или скрыть окно',
    detail: 'Показывает последний результат поверх активного окна Path of Exile.',
  },
};

const HOTKEY_ACTIONS = Object.keys(HOTKEY_LABELS) as HotkeyAction[];

const COPY_MODIFIER_OPTIONS: ReadonlyArray<{ value: CopyModifiers; label: string }> = [
  { value: 'control-option', label: '⌃⌥C (по умолчанию)' },
  { value: 'control', label: '⌃C' },
  { value: 'control-shift', label: '⌃⇧C' },
  { value: 'command', label: '⌘C' },
];

export function SettingsScreen() {
  const { settings, update } = useSettings();
  const { status } = usePermissions();
  const leagues = useLeagues(settings.game);
  const loginItem = useLoginItem();
  const [steamFeedback, setSteamFeedback] = useState('');
  const updates = useUpdates();
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [errors, setErrors] = useState<HotkeyErrors>({});

  // Registrations follow persisted settings; refresh error state whenever
  // the hotkey config changes.
  useEffect(() => {
    let cancelled = false;
    applyHotkeysFromSettings()
      .then((result) => {
        if (!cancelled) {
          setErrors(result);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settings.hotkeys]);

  useEffect(() => () => cancelCapture(), []);

  const record = useCallback(
    (action: HotkeyAction) => {
      setRecording(action);
      captureNextKeyCombo()
        .then((combo) => {
          setRecording(null);
          if (combo !== null) {
            update({ hotkeys: { ...settings.hotkeys, [action]: combo } });
          }
        })
        .catch(() => setRecording(null));
    },
    [settings.hotkeys, update],
  );

  const disable = useCallback(
    (action: HotkeyAction) => {
      update({ hotkeys: { ...settings.hotkeys, [action]: null } });
    },
    [settings.hotkeys, update],
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Section title="Разрешения">
        <Pressable
          style={styles.row}
          accessibilityRole="button"
          accessibilityLabel="Открыть настройки универсального доступа"
          onPress={() => openSystemSettings('accessibility')}
        >
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Универсальный доступ ↗</Text>
            <Text style={styles.hint}>
              Откроется раздел «Управление устройством и доступ к данным» или
              «Универсальный доступ». Разрешите копирование предметов под курсором.
            </Text>
          </View>
          <Text
            style={status?.accessibility === 'granted' ? styles.granted : styles.label}
          >
            {status?.accessibility === 'granted' ? 'Разрешено' : 'Настроить ↗'}
          </Text>
        </Pressable>
        {status !== null && status.accessibility !== 'granted' ? (
          <AccessibilityHelp />
        ) : null}
        <Pressable
          style={styles.row}
          accessibilityRole="button"
          accessibilityLabel="Открыть настройки записи экрана и системного звука"
          onPress={() => openSystemSettings('screenRecording')}
        >
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Запись экрана и системного звука ↗</Text>
            <Text style={styles.hint}>
              Требуется только для распознавания наград за комбинации рун в английском
              клиенте PoE 2. Сканирование делает один снимок окна без звука. Для обычной
              проверки цены разрешение не нужно.
            </Text>
          </View>
          <Text
            style={status?.screenRecording === 'granted' ? styles.granted : styles.label}
          >
            {status?.screenRecording === 'granted' ? 'Разрешено' : 'Настроить ↗'}
          </Text>
        </Pressable>
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Мониторинг ввода</Text>
            <Text style={styles.hint}>
              Для сочетаний клавиш используется системный интерфейс macOS, не требующий
              разрешения.
            </Text>
          </View>
          <Text style={styles.notRequired}>Не требуется</Text>
        </View>
      </Section>

      <Section title="Сочетания клавиш">
        {HOTKEY_ACTIONS.map((action) => {
          const error = errors[action];
          return (
            <View key={action} style={styles.hotkeyBlock}>
              <View style={styles.row}>
                <View style={styles.hotkeyText}>
                  <Text style={styles.label}>{HOTKEY_LABELS[action].title}</Text>
                  <Text style={styles.hotkeyDetail}>{HOTKEY_LABELS[action].detail}</Text>
                </View>
                <View style={styles.hotkeyControls}>
                  <Text style={styles.combo}>
                    {recording === action
                      ? 'Нажмите клавиши…'
                      : formatCombo(settings.hotkeys[action])}
                  </Text>
                  <Pressable
                    style={styles.smallButton}
                    onPress={() => record(action)}
                    disabled={recording !== null}
                  >
                    {/* "Record" described the mechanism rather than the
                        intent, and readers had to work out that it was how a
                        shortcut gets rebound at all. */}
                    <Text style={styles.smallButtonText}>
                      {recording === action ? 'Ожидание…' : 'Изменить'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.smallButton}
                    onPress={() => disable(action)}
                    disabled={settings.hotkeys[action] === null}
                  >
                    <Text style={styles.smallButtonText}>Отключить</Text>
                  </Pressable>
                </View>
              </View>
              {error ? <Text style={styles.error}>{error.message}</Text> : null}
            </View>
          );
        })}
        <Text style={styles.hint}>
          Нажмите «Изменить», затем зажмите нужные клавиши. Добавьте хотя бы одну клавишу
          ⌃, ⌥, ⇧ или ⌘. Escape отменяет изменение.
        </Text>
      </Section>

      <Section title="Ответы покупателям">
        <Text style={styles.hint}>
          Каждый щелчок по соответствующей кнопке отправляет одно сообщение.
        </Text>

        <Text style={styles.fieldLabel}>Кнопка «Спасибо»</Text>
        <TextInput
          style={styles.textField}
          value={settings.thanksMessage}
          onChangeText={(value) => update({ thanksMessage: value })}
          placeholder="Спасибо, хорошего дня!"
          placeholderTextColor={colors.textDisabled}
        />

        <Text style={styles.fieldLabel}>Быстрые ответы</Text>
        {settings.quickReplies.map((reply, index) => (
          <View key={index} style={styles.replyEditRow}>
            <TextInput
              style={[styles.textField, styles.replyField]}
              value={reply}
              onChangeText={(value) =>
                update({
                  quickReplies: settings.quickReplies.map((existing, position) =>
                    position === index ? value : existing,
                  ),
                })
              }
            />
            <Pressable
              style={styles.smallButton}
              onPress={() =>
                update({
                  quickReplies: settings.quickReplies.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              <Text style={styles.smallButtonText}>Удалить</Text>
            </Pressable>
          </View>
        ))}
        <Pressable
          style={styles.smallButton}
          onPress={() =>
            update({ quickReplies: [...settings.quickReplies, 'Новый ответ'] })
          }
        >
          <Text style={styles.smallButtonText}>Добавить ответ</Text>
        </Pressable>
      </Section>

      <Section title="Копирование предметов">
        <Text style={styles.hint}>
          Path of Exile копирует расширенное описание по Ctrl + клавиша подсветки + C. По
          умолчанию подсветка — Alt (Option на Mac). Меняйте сочетание, только если
          переназначили подсветку в игре.
        </Text>
        <View style={styles.copyRow}>
          {COPY_MODIFIER_OPTIONS.map((option) => {
            const active = settings.copyModifiers === option.value;
            return (
              <Pressable
                key={option.value}
                style={[styles.smallButton, active && styles.smallButtonActive]}
                onPress={() => update({ copyModifiers: option.value })}
              >
                <Text style={styles.smallButtonText}>{option.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Section>

      <Section title="Игра">
        <View style={styles.leagueList}>
          {GAMES.map((game) => (
            <Pressable
              key={game}
              style={[
                styles.smallButton,
                settings.game === game && styles.smallButtonActive,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: settings.game === game }}
              accessibilityLabel={gameLabel(game)}
              onPress={() => update({ game })}
            >
              <Text style={styles.smallButtonText}>{gameLabel(game)}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.hint}>
          Выбор действует во всех разделах. При переходе в игру она выбирается
          автоматически. Для каждой игры сохраняются своя лига, фильтры продавцов и список
          наблюдения.
        </Text>
      </Section>

      <Section title={`Продавцы · ${gameLabel(settings.game)}`}>
        <View style={styles.leagueList}>
          {LISTING_STATUSES.map((status) => (
            <Pressable
              key={status}
              style={[
                styles.smallButton,
                effectiveListingStatus(settings) === status && styles.smallButtonActive,
              ]}
              onPress={() => update(listingStatusChange(settings.game, status))}
            >
              <Text style={styles.smallButtonText}>{listingStatusLabel(status)}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.hint}>
          Выберите тип объявлений для проверки цены. При личном обмене продавец может не
          ответить. При мгновенном выкупе предмет доступен по указанной цене.
        </Text>
      </Section>

      <Section title={`Лига · ${gameLabel(settings.game)}`}>
        {leagues.loading && leagues.leagues.length === 0 ? (
          <Text style={styles.hint}>Загрузка лиг…</Text>
        ) : leagues.error !== null ? (
          <View>
            <Text style={styles.error}>{leagues.error}</Text>
            <Pressable style={styles.smallButton} onPress={leagues.reload}>
              <Text style={styles.smallButtonText}>Повторить</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.leagueList}>
            {leagues.leagues.map((entry) => {
              const active =
                resolveLeagueId(leagues.leagues, selectedLeagueId(settings)) === entry.id;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="radio"
                  accessibilityLabel={entry.text}
                  accessibilityState={{ selected: active }}
                  style={[styles.smallButton, active && styles.smallButtonActive]}
                  onPress={() => update(leagueChange(settings.game, entry.id))}
                >
                  <Text style={styles.smallButtonText}>{entry.text}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {leagues.leagues.length > 0 &&
        leagues.leagues.every((entry) => entry.fallback === true) ? (
          <Text style={styles.hint}>
            Список лиг недоступен. Пока показаны постоянные лиги. Новая лига появится,
            когда её добавят на сайт торговли.
          </Text>
        ) : null}
        <Text style={styles.hint}>
          Новые лиги появляются на сайте торговли и в приложении одновременно. По
          умолчанию выбирается последняя торговая лига.
        </Text>
        <Text style={styles.hint}>
          Без входа в аккаунт сайт показывает только публичные лиги. Частные лиги здесь
          недоступны.
        </Text>
      </Section>

      <Section title="Запуск">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Открывать при входе в систему</Text>
            <Text style={styles.hint}>
              При запуске PoE или PoE 2 главное окно ExileWorth откроется снова, даже если
              его закрыли или свернули.
            </Text>
          </View>
          <Switch
            value={
              loginItem.status === 'enabled' || loginItem.status === 'requiresApproval'
            }
            disabled={loginItem.status === null}
            onValueChange={(value) => {
              void loginItem.set(value);
              update({ startupPromptAnswered: true });
            }}
          />
        </View>
        {loginItem.status === 'requiresApproval' ? (
          <View style={styles.row}>
            <Text style={[styles.hint, styles.labelBlock]}>
              Подтвердите запуск в macOS, открыв «Системные настройки → Основные → Объекты
              входа».
            </Text>
            <Pressable style={styles.smallButton} onPress={loginItem.openSystemSettings}>
              <Text style={styles.smallButtonText}>Системные настройки</Text>
            </Pressable>
          </View>
        ) : null}
        {loginItem.error !== null ? (
          <Text style={styles.error}>{loginItem.error}</Text>
        ) : null}
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Запуск вместе с игрой (Steam)</Text>
            <Text style={styles.hint}>
              {steamFeedback ||
                'Скопируйте параметр, затем вставьте его в Steam → Свойства → Параметры запуска для каждой игры. После перемещения ExileWorth повторите копирование.'}
            </Text>
          </View>
          <Pressable
            style={styles.smallButton}
            accessibilityLabel="Скопировать параметр запуска Steam"
            onPress={async () => {
              try {
                await copySteamLaunchOption();
                setSteamFeedback(
                  'Скопировано. Вставьте в Steam → Свойства → Параметры запуска для каждой игры вместо прежней команды ExileWorth. После перемещения приложения повторите копирование.',
                );
              } catch (error) {
                setSteamFeedback(
                  error instanceof Error
                    ? error.message
                    : 'Не удалось скопировать параметр запуска Steam.',
                );
              }
            }}
          >
            <Text style={styles.smallButtonText}>Скопировать</Text>
          </Pressable>
        </View>
      </Section>

      <Section title="Обновления">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>
              {updates.status?.updateAvailable
                ? `Доступна версия ExileWorth ${updates.status.latestVersion}`
                : `ExileWorth RU ${updates.status?.currentVersion ?? ''}`}
            </Text>
            <Text style={styles.hint}>
              {updates.status === null
                ? 'Загрузка…'
                : !updates.status.configured
                  ? 'В русской сборке отключены обновления из исходного проекта.'
                  : updates.status.checking
                    ? 'Проверка обновлений…'
                    : [
                        updates.status.updateAvailable
                          ? `Установлена версия ${updates.status.currentVersion}.`
                          : updates.status.problem
                            ? `${updates.status.problem} Возможно, доступна новая версия.`
                            : 'Установлена последняя версия.',
                        updates.status.problem
                          ? null
                          : describeLastCheck(updates.status.lastChecked)?.concat('.'),
                      ]
                        .filter(Boolean)
                        .join(' ')}
            </Text>
          </View>
          {updates.status?.configured ? (
            <Pressable
              style={styles.smallButton}
              onPress={updates.check}
              accessibilityRole="button"
            >
              <Text style={styles.smallButtonText}>
                {updates.status.updateAvailable ? 'Обновить' : 'Проверить'}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {updates.status?.configured && updates.status.problem ? (
          <Pressable
            onPress={() => {
              Linking.openURL(WEBSITE_DOWNLOAD).catch(() => {});
            }}
            accessibilityRole="link"
            testID="update-website"
          >
            <Text style={styles.link}>Скачать последнюю версию с сайта ↗</Text>
          </Pressable>
        ) : null}
        {/* Builds that cannot update (no signing key) show no controls that do nothing. */}
        {updates.status?.configured ? (
          <View style={styles.row}>
            <View style={styles.labelBlock}>
              <Text style={styles.label}>Автоматически проверять обновления</Text>
              <Text style={styles.hint}>
                Проверка выполняется при запуске ExileWorth и каждые 15 минут. Уведомления
                выводятся в приложении и в строке меню. При установке настройки
                сохраняются.
              </Text>
            </View>
            <Switch
              value={updates.status.automatic}
              onValueChange={updates.setAutomatic}
            />
          </View>
        ) : null}
      </Section>

      <Section title="Журнал">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Отладочный журнал</Text>
            <Text style={styles.hint}>
              Сохранять в локальном журнале описания предметов, скопированные при проверке
              цены.
            </Text>
          </View>
          <Switch
            value={settings.debugLogging}
            onValueChange={(value) => update({ debugLogging: value })}
          />
        </View>
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.xl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  hotkeyText: { flex: 1, paddingRight: spacing.md },
  hotkeyDetail: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginTop: 1,
  },
  labelBlock: {
    flex: 1,
    paddingRight: spacing.lg,
  },
  hotkeyBlock: {
    marginBottom: spacing.xs,
  },
  hotkeyControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  label: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
  value: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
  combo: {
    color: colors.goldBright,
    fontSize: typography.sizeBody,
    fontVariant: ['tabular-nums'],
    minWidth: 70,
    textAlign: 'right',
  },
  smallButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  smallButtonActive: {
    backgroundColor: colors.vaalRed,
    borderColor: colors.vaalRedBright,
  },
  fieldLabel: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  textField: {
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  replyEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  replyField: {
    flex: 1,
  },
  leagueList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  copyRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  smallButtonText: {
    color: colors.textPrimary,
    fontSize: typography.sizeCaption,
  },
  granted: {
    color: colors.success,
    fontSize: typography.sizeBody,
  },
  notRequired: {
    color: colors.textSecondary,
    fontSize: typography.sizeBody,
  },
  error: {
    color: colors.danger,
    fontSize: typography.sizeCaption,
    marginTop: 2,
  },
  hint: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginTop: spacing.xs,
  },
  link: {
    color: colors.textPrimary,
    fontSize: typography.sizeCaption,
    textDecorationLine: 'underline',
    marginTop: spacing.xs,
  },
});
