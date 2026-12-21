import { russianTradeMessage } from '@vaaluation/trade-client';
import React, { useEffect, useState, useRef } from 'react';
import {
  AppState,
  Settings,
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  leagueChange,
  resolveLeagueId,
  selectedLeagueId,
  LISTING_STATUSES,
  isListingStatus,
  type ListingStatus,
  type Game,
} from '@vaaluation/shared-types';
import { ChoiceMenu } from '../components/ChoiceMenu';
import { shortListingStatus } from '../components/SellersMenu';
import { CharacterBanner } from '../components/CharacterBanner';
import { GameSwitch } from '../components/GameSwitch';
import { LeaguePicker } from '../components/LeaguePicker';
import { useSettings } from '../state/SettingsContext';
import { useLeagues } from '../hooks/useLeagues';
import { openSystemSettings } from '../native/VLPermissions';
import { watchNotifications, homeActivity, type Activity } from '../native/VLTrade';
import {
  fastWatchEnabled,
  watchSoundEnabled,
  setFastWatch,
  liveWatchLink,
  atTarget,
  refreshable,
  onWatchChange,
  amount,
  validAmount,
  tradeLink,
  displayAreas,
  duration,
  itemIcon,
  readWatch,
  saveWatch,
  type WatchItem,
} from '../state/home';

import { watchSearch } from '../services/watchSearch';
import { useTradeCooldown } from '../hooks/useTradeCooldown';

function Button({
  label,
  press,
  primary = false,
  disabled = false,
}: {
  label: string;
  press: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        s.button,
        primary && s.primary,
        disabled && { opacity: 0.65 },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={s.action}>{label}</Text>
    </Pressable>
  );
}

function Field({
  label,
  value,
  set,
  submit,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  submit?: () => void;
}) {
  return (
    <TextInput
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor="#b5a9ac"
      style={s.input}
      value={value}
      onChangeText={set}
      onSubmitEditing={submit}
      autoCorrect={false}
      autoCapitalize="none"
    />
  );
}

function Thumbnail({ icon }: { icon?: string }) {
  const [failed, setFailed] = useState(false);
  const uri = itemIcon(icon);
  return uri && !failed ? (
    <Image
      style={s.image}
      source={{ uri }}
      resizeMode="contain"
      onError={() => setFailed(true)}
    />
  ) : (
    <View style={[s.image, s.center]}>
      <Text style={s.star}>◇</Text>
    </View>
  );
}

function checkedLabel(timestamp: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes === 0) return 'Проверено только что';
  if (minutes < 60) return 'Проверено ' + minutes + ' мин назад';
  if (minutes < 1440) return 'Проверено ' + Math.floor(minutes / 60) + ' ч назад';
  return 'Проверено ' + new Date(timestamp).toLocaleDateString();
}

function WatchSellers({
  item,
  disabled,
  change,
}: {
  item: WatchItem;
  disabled: boolean;
  change: (status: ListingStatus) => void;
}) {
  const selected = isListingStatus(item.sellerStatus) ? item.sellerStatus : null;
  return (
    <View style={{ alignSelf: 'flex-start', zIndex: 10 }}>
      <ChoiceMenu
        name="Фильтр продавцов"
        menuMinWidth={110}
        label={selected ? shortListingStatus(selected) : 'Продавцы'}
        choices={LISTING_STATUSES.map((id) => ({ id, label: shortListingStatus(id) }))}
        selected={selected}
        onChange={(id) => {
          if (isListingStatus(id)) change(id);
        }}
        opensUp
        disabled={disabled}
      />
    </View>
  );
}

function Watchlist({
  game,
  league,
  draft,
  onDismiss,
  onPrice,
}: {
  game: Game;
  league: string;
  draft?: WatchItem;
  onDismiss: () => void;
  onPrice: () => void;
}) {
  const [items, setItems] = useState(() => readWatch(game, league));
  const [sound, setSound] = useState(watchSoundEnabled);
  const [fast, setFast] = useState(fastWatchEnabled);
  function changeMode(value: boolean) {
    setFastWatch(value);
    setFast(value);
  }
  function openListings(item: WatchItem) {
    const url =
      tradeLink(item.resultUrl ?? '', game, league) ?? tradeLink(item.url, game, league);
    if (!url) return fail('Проверьте сохранённый поиск и выбранную лигу.');
    void Linking.openURL(url).catch(() => fail('Не удалось открыть сайт торговли.'));
  }
  function openLive(item: WatchItem) {
    const link = liveWatchLink(item, game, league);
    if (!link) return fail('Проверьте сохранённый поиск и выбранную лигу.');
    void Linking.openURL(link).catch(() => fail('Не удалось открыть сайт торговли.'));
  }
  const [allowed, setAllowed] = useState<boolean>();
  const hasTargets = items.some((i) => i.target && refreshable(i));
  useEffect(() => onWatchChange(() => setItems(readWatch(game, league))), [game, league]);
  const [hidden, setHidden] = useState(
    () => Settings.get('ew.hideWatchReminder') === true,
  );
  const permissionCheck = useRef(0);
  const checkPermission = React.useCallback(async (request = false) => {
    const check = ++permissionCheck.current;
    const result = await watchNotifications(request).catch(() => undefined);
    if (check !== permissionCheck.current || result === undefined) return;
    setAllowed(result);
    if (result && Settings.get('ew.hideWatchReminder') === true) {
      Settings.set({ 'ew.hideWatchReminder': false });
      setHidden(false);
    }
  }, []);
  useEffect(() => {
    if (!hasTargets) return;
    const check = () => void checkPermission();
    check();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    const timer = setInterval(check, 30000);
    return () => {
      ++permissionCheck.current;
      subscription.remove();
      clearInterval(timer);
    };
  }, [hasTargets, checkPermission]);
  function dismissReminder() {
    Settings.set({ 'ew.hideWatchReminder': true });
    setHidden(true);
    void checkPermission();
  }
  const [editing, edit] = useState<WatchItem | null>(() =>
    draft && tradeLink(draft.url, game, league)
      ? { ...items.find((i) => i.url === draft.url), ...draft }
      : null,
  );
  const [saved, setSaved] = useState('');
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(''), 3500);
    return () => clearTimeout(timer);
  }, [saved]);
  const [error, fail] = useState('');
  const [target, setTarget] = useState(editing?.target?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const cooldown = useTradeCooldown();
  const revision = useRef(0);
  const link = editing && !editing.checked ? tradeLink(editing.url, game, league) : null;
  const lookup = async (item: WatchItem, refresh: boolean) => {
    if (busy || cooldown.seconds) return;
    const id = ++revision.current;
    setBusy(true);
    fail('');
    try {
      const next = await watchSearch(game, league, item);
      if (revision.current !== id) return;
      if (refresh)
        commit(readWatch(game, league).map((i) => (i.url === item.url ? next : i)));
      else if (item.checked) {
        edit((prev) => (prev ? { ...next, name: prev.name } : prev));
      } else {
        const prior = readWatch(game, league).find((i) => i.url === next.url);
        const merged = prior
          ? {
              ...next,
              name: prior.name,
              target: prior.target,
              targetCurrency:
                prior.targetCurrency ?? (prior.target ? prior.currency : undefined),
            }
          : next;
        edit(merged);
        setTarget(merged.target?.toString() ?? '');
      }
    } catch (e) {
      if (revision.current === id && !cooldown.start(e))
        fail(
          e instanceof Error
            ? russianTradeMessage(e.message)
            : 'Не удалось загрузить объявления.',
        );
    } finally {
      if (id === revision.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!link || !editing || !link.split('/').pop()?.startsWith('H4sI')) return;
    const id = revision.current;
    const timer = setTimeout(() => {
      if (revision.current === id) void lookup({ ...editing, url: link }, false);
    }, 500);
    return () => clearTimeout(timer);
  }, [link]);
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  function begin(item: WatchItem | null) {
    revision.current++;
    setBusy(false);
    setSaved('');
    edit(item);
    setTarget(item?.target?.toString() ?? '');
    fail('');
    onDismiss();
  }
  function commit(next: WatchItem[], permission?: Promise<boolean>) {
    saveWatch(game, league, next, permission);
    setItems(readWatch(game, league));
    begin(null);
  }
  function save() {
    if (!editing || busy) return;
    const url = tradeLink(editing.url, game, league);
    if (!url) return fail('Вставьте полную ссылку на поиск с лигой и кодом запроса.');
    if (!editing.checked && url.split('/').pop()?.startsWith('H4sI')) {
      void lookup(editing, false);
      return;
    }
    if (target.trim() && (!validAmount(target) || amount(target) <= 0))
      return fail('Укажите положительную сумму или оставьте поле пустым.');
    const newTarget = target.trim() ? amount(target) : undefined;
    const current = readWatch(game, league);
    const old = current.find((i) => i.url === url);
    const entry = {
      ...(editing.checked ? {} : old),
      ...editing,
      ...(old &&
      old.sellerStatus === editing.sellerStatus &&
      (old.checked ?? 0) > (editing.checked ?? 0)
        ? old
        : {}),
      url,
      name: editing.name.trim() || old?.name || 'Сохранённый поиск',
      target: newTarget,
      targetCurrency: newTarget
        ? (editing.targetCurrency ?? editing.currency)
        : undefined,
    };
    // Notification permission can stay pending indefinitely. Only alert delivery waits.
    const permission =
      newTarget && refreshable(editing)
        ? watchNotifications(true).catch(() => false)
        : undefined;
    commit([entry, ...current.filter((i) => i.url !== url)], permission);
    setSaved('✓ Сохранено ' + entry.name);
    if (permission) void permission.then(() => checkPermission());
  }
  const needsLookup = !editing?.checked && link?.split('/').pop()?.startsWith('H4sI');
  const existing = editing && items.some((i) => i.url === editing.url);
  return (
    <View style={[s.panel, s.column, { flex: 1.25 }]}>
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        <Text style={s.title}>Список наблюдения</Text>
        {!editing && !busy && (
          <Button
            label="＋ Добавить"
            primary
            press={() => begin({ name: '', url: '', currency: 'divine' })}
          />
        )}
      </View>
      {!editing && (
        <View style={s.group}>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            <Text style={s.small}>Автообновление</Text>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <Button
                label="Раз в 5 мин"
                primary={!fast}
                press={() => changeMode(false)}
              />
              <Button
                label="Раз в минуту"
                primary={fast}
                press={() => changeMode(true)}
              />
            </View>
          </View>
          <View style={s.row}>
            <Text style={s.small}>Звук уведомлений</Text>
            <Button
              label={sound ? '♪ Вкл.' : 'Выкл.'}
              primary={sound}
              press={() => {
                Settings.set({ 'ew.watchSound': !sound });
                setSound(!sound);
              }}
            />
          </View>
          {fast && (
            <Text style={s.small}>
              Поиски проверяются по очереди. Нагрузка и лимиты сайта могут задерживать
              обновления.
            </Text>
          )}
        </View>
      )}
      {!!saved && (
        <Text style={s.green} numberOfLines={1}>
          {saved}
        </Text>
      )}
      {busy && !editing && <Text style={s.small}>Проверка объявлений…</Text>}
      {cooldown.seconds > 0 && <Text style={s.link}>{cooldown.message}</Text>}
      {editing ? (
        <View style={s.group}>
          {editing.checked || existing ? (
            <Text style={s.small} numberOfLines={1}>
              {game === 'poe2' ? 'PoE 2' : 'PoE 1'} · {league}
            </Text>
          ) : (
            <Field
              label="Вставьте ссылку на поиск (⌘V или Ctrl+V)"
              value={editing.url}
              submit={save}
              set={(url) => begin({ url: url.trim(), name: '', currency: 'divine' })}
            />
          )}
          {editing.checked ? (
            <View style={s.row}>
              <Thumbnail icon={editing.icon} />
              <View style={s.column}>
                <Text style={s.body}>{editing.name}</Text>
                <Text style={s.small}>
                  {editing.price === undefined
                    ? 'Нет предложений'
                    : editing.firstAsk
                      ? 'Минимум'
                      : 'Медиана цен продавцов'}
                </Text>
              </View>
              <Text style={s.body}>
                {editing.price === undefined
                  ? '—'
                  : editing.price + ' ' + editing.currency}
              </Text>
            </View>
          ) : null}
          {editing.checked ||
          existing ||
          (link && !link.split('/').pop()?.startsWith('H4sI')) ? (
            <View style={s.group}>
              {!editing.checked && (
                <Text style={s.small}>
                  Только ссылка · Для цен скопируйте поиск с фильтрами или откройте
                  «Оценку».
                </Text>
              )}
              <Text style={s.small}>Название в списке</Text>
              <Field
                submit={save}
                label="Название поиска"
                value={editing.name}
                set={(name) => edit({ ...editing, name })}
              />
              {refreshable(editing) && (
                <>
                  <View style={s.row}>
                    <Text style={s.small}>Тип продавца</Text>
                    <WatchSellers
                      item={editing}
                      disabled={busy || !!cooldown.seconds}
                      change={(sellerStatus) =>
                        void lookup({ ...editing, sellerStatus }, false)
                      }
                    />
                  </View>
                  <Text style={s.small}>Уведомлять при цене не выше (необязательно)</Text>
                  <View style={s.row}>
                    <View style={s.column}>
                      <Field
                        label="Целевая цена"
                        value={target}
                        set={setTarget}
                        submit={save}
                      />
                    </View>
                    <Text style={s.price}>
                      {editing.targetCurrency ?? editing.currency}
                    </Text>
                  </View>
                </>
              )}
            </View>
          ) : null}
          {error ? <Text style={s.link}>{error}</Text> : null}
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            <Button
              label={
                busy
                  ? 'Проверка цены…'
                  : needsLookup
                    ? 'Проверить цену'
                    : existing
                      ? 'Сохранить изменения'
                      : 'Добавить в список'
              }
              primary
              disabled={busy}
              press={save}
            />
            <Button label="Отмена" press={() => begin(null)} />
            {existing && (
              <Button
                label="Удалить"
                press={() => commit(items.filter((i) => i.url !== editing.url))}
              />
            )}
          </View>
        </View>
      ) : items.length === 0 ? (
        <View style={s.empty}>
          <Text style={s.star}>☆</Text>
          <Text style={s.body}>Добавьте первый предмет</Text>
          <Text style={[s.small, s.centerText]}>
            Нажмите «＋ Добавить» и вставьте ссылку на поиск или выберите «Отслеживать»
            после проверки цены в приложении.
          </Text>
          <Button label="Открыть оценку" press={onPrice} />
        </View>
      ) : (
        items.map((item) => (
          <View key={item.url} style={[s.group, s.divider]}>
            <View style={s.row}>
              <Thumbnail key={item.icon} icon={item.icon} />
              <View style={s.column}>
                <Pressable accessibilityRole="link" onPress={() => openListings(item)}>
                  <Text style={s.body} numberOfLines={2}>
                    {item.name} ↗
                  </Text>
                </Pressable>
                {!!item.seller && item.price !== undefined && (
                  <Text style={s.small} numberOfLines={1}>
                    {item.seller}
                  </Text>
                )}
                <Text style={s.small}>
                  {item.checked && item.autoChecked === item.checked
                    ? 'Автопроверка ' + new Date(item.checked).toTimeString().slice(0, 8)
                    : item.checked
                      ? checkedLabel(item.checked)
                      : 'Сохранённый поиск'}
                </Text>
              </View>
              <View style={s.priceColumn}>
                <Text style={[s.price, atTarget(item) && s.green]}>
                  {item.price === undefined ? '—' : item.price + ' ' + item.currency}
                </Text>
                <Text style={s.small}>
                  {item.firstAsk
                    ? item.price === undefined
                      ? 'Нет предложений'
                      : 'Минимум'
                    : item.checked
                      ? 'Медиана'
                      : 'Только ссылка'}
                </Text>
                {item.target !== undefined && (
                  <Text style={s.small}>
                    {atTarget(item) ? '✓ Достигнута' : 'Цель'} {item.target}{' '}
                    {item.targetCurrency ?? item.currency}
                  </Text>
                )}
              </View>
            </View>
            <View style={[s.row, { flexWrap: 'wrap' }]}>
              <Button label="⌂ К торговле ↗" primary press={() => openListings(item)} />
              <Button label="Живой поиск ↗" press={() => openLive(item)} />
            </View>
            <View style={[s.row, { flexWrap: 'wrap' }]}>
              {refreshable(item) && (
                <WatchSellers
                  item={item}
                  disabled={busy || !!cooldown.seconds}
                  change={(sellerStatus) => void lookup({ ...item, sellerStatus }, true)}
                />
              )}
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {!busy && !cooldown.seconds && refreshable(item) && (
                  <Button label="Обновить" press={() => void lookup(item, true)} />
                )}

                <Button label="Изменить" press={() => begin(item)} />
              </View>
            </View>
          </View>
        ))
      )}
      {!editing && error ? <Text style={s.link}>{error}</Text> : null}
      {hasTargets && allowed === false && !hidden && (
        <View>
          <Pressable
            accessibilityLabel="Открыть настройки уведомлений"
            accessibilityRole="link"
            onPress={() => openSystemSettings('notifications')}
          >
            <Text style={s.link}>Настроить уведомления о цене ↗</Text>
          </Pressable>
          <View style={[s.row, { flexWrap: 'wrap', marginTop: 6 }]}>
            <Button label="Уже разрешено · Скрыть" press={dismissReminder} />
          </View>
        </View>
      )}
      {!editing && items.length > 0 && (
        <Text style={s.small}>
          При мгновенном выкупе подтвердите переход в убежище на сайте торговли. Чтобы
          следить за новыми объявлениями, включите живой поиск и оставьте вкладку
          открытой.
        </Text>
      )}
    </View>
  );
}

function isVisit(name: string) {
  return !/hideout|убежище/i.test(name) && name !== 'Other areas' && name !== 'Loading';
}

function Times({ areas, enabled }: { areas: Activity['areas']; enabled: boolean }) {
  const all = Object.entries(areas).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  const total = all.reduce((sum, [, v]) => sum + v, 0);
  const namedTime = all.reduce((sum, [name, v]) => (isVisit(name) ? sum + v : sum), 0);
  const otherTime = total - namedTime;
  const longest = all[0]?.[1] || 1;
  return (
    <View style={[s.panel, s.column]}>
      <View style={s.row}>
        <Text style={s.title}>Время на картах</Text>
        {total > 0 && <Text style={s.body}>{duration(total)}</Text>}
      </View>
      {all.length > 0 && (
        <ScrollView
          testID="map-times"
          accessibilityLabel="Время на картах по убыванию"
          nestedScrollEnabled
          showsVerticalScrollIndicator
          indicatorStyle="white"
          style={{ height: Math.min(all.length, 5) * 42, flexGrow: 0 }}
          contentContainerStyle={{ paddingRight: 12 }}
        >
          {all.map(([name, seconds]) => {
            const visit = isVisit(name);
            return (
              <View key={name} style={s.mapRow}>
                <View style={s.row}>
                  <Text numberOfLines={1} style={[s.body, s.column]}>
                    {name === 'Other areas'
                      ? 'Другие области'
                      : name === 'Loading'
                        ? 'Загрузка'
                        : name}
                  </Text>
                  <Text style={[s.mapDuration, !visit && s.small]}>
                    {duration(seconds)}
                  </Text>
                </View>
                <View style={s.track}>
                  <View
                    style={[
                      s.fill,
                      !visit && { backgroundColor: '#a29890' },
                      {
                        width: `${(100 * seconds) / longest}%`,
                        minWidth: seconds > 0 ? 5 : 0,
                      },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
      {!all.length && (
        <View style={s.empty}>
          <Text style={s.star}>◷</Text>
          <Text style={s.body}>История карт</Text>
          <Text style={[s.small, s.centerText]}>
            {enabled
              ? 'Посетите область, чтобы узнать, сколько времени вы там провели.'
              : 'Включите отслеживание торговых сообщений в настройках, чтобы читать смену областей из журнала игры.'}
          </Text>
        </View>
      )}
      {total > 0 && (
        <View style={[s.row, s.divider]}>
          {namedTime > 0 && (
            <Text style={s.small}>{`В областях ${duration(namedTime)}`}</Text>
          )}
          {otherTime > 0 && (
            <Text style={s.small}>{`Другое время ${duration(otherTime)}`}</Text>
          )}
        </View>
      )}
    </View>
  );
}

function Daily({ activity, enabled }: { activity: Activity; enabled: boolean }) {
  const visits = Object.keys(activity.areas).filter(isVisit).length;
  const time = Object.values(activity.areas).reduce((a, b) => a + b, 0);
  return (
    <View style={[s.panel, s.daily]}>
      <View style={s.row}>
        <Text style={s.title}>Сегодня</Text>
        <Text style={s.small}>
          {new Date(activity.day * 1000).toLocaleDateString(undefined, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </Text>
      </View>
      {time || activity.checks ? (
        <View style={s.row}>
          {[
            ['◷', 'В игре', duration(time)],
            ['◇', 'Проверок цены', String(activity.checks)],
            ...(enabled || visits ? [['⌖', 'Посещено областей', String(visits)]] : []),
          ].map(([icon, label, value], i) => (
            <View key={label} style={[s.column, s.metric, i > 0 && s.sep]}>
              <Text accessible={false} style={s.metricIcon}>
                {icon}
              </Text>
              <View>
                <Text style={s.small}>{label}</Text>
                <Text style={s.value}>{value}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={s.metric}>
          <Text accessible={false} style={s.metricIcon}>
            ◷
          </Text>
          <View style={s.column}>
            <Text style={s.body}>Начните игру</Text>
            <Text style={s.small}>
              Пока ExileWorth открыт, здесь автоматически отображаются время в игре и
              проверки цен.
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

export function HomeScreen({
  announcement,
  onLeague,
  draft,
  onDismiss,
  onPrice,
}: {
  announcement?: React.ReactNode;
  onLeague?: (value: {
    game: Game;
    league: string | null;
    preferred: string | null;
  }) => void;
  draft?: WatchItem;
  onDismiss: () => void;
  onPrice: () => void;
}) {
  const { settings, update } = useSettings();
  const preferred = selectedLeagueId(settings);
  const game = settings.game;
  const { leagues, error, reload } = useLeagues(game);
  const league =
    resolveLeagueId(leagues, selectedLeagueId(settings)) ?? selectedLeagueId(settings);
  useEffect(
    () => onLeague?.({ game, league, preferred }),
    [game, league, preferred, onLeague],
  );
  const [stats, setStats] = useState<{ game: Game; data: Activity }>();
  useEffect(() => {
    let alive = true;
    const load = () =>
      homeActivity(game)
        .then((data) => {
          if (!alive) return;
          const areas = displayAreas(data.areas);
          // When this is the only visit, share the row's rounding.
          const visitSeconds =
            data.area && data.visitSeconds === data.areas[data.area]
              ? (areas[data.area] ?? 0)
              : data.visitSeconds;
          setStats({ game, data: { ...data, areas, visitSeconds } });
        })
        .catch(() => {
          if (alive) setStats(undefined);
        });
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [game]);
  const activity = stats?.game === game ? stats.data : null;
  return (
    <ScrollView contentContainerStyle={s.content}>
      <View style={s.row}>
        <Text style={[s.heading, s.column]}>Главная</Text>
        <GameSwitch
          game={game}
          onChange={(next) => {
            onDismiss();
            update({ game: next });
          }}
        />
        <LeaguePicker
          leagues={leagues}
          selected={league}
          onChange={(id) => {
            onDismiss();
            update(leagueChange(game, id));
          }}
        />
      </View>
      <CharacterBanner
        key={game}
        game={game}
        activity={activity}
        watching={settings.tradeWhispersEnabled}
      />
      {announcement}
      {activity ? (
        <Daily activity={activity} enabled={settings.tradeWhispersEnabled} />
      ) : (
        <Text style={s.small}>Загрузка активности…</Text>
      )}
      {error && <Button label="Лиги недоступны · Повторить" press={reload} />}
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        {league ? (
          <Watchlist
            key={game + league}
            game={game}
            league={league}
            draft={draft}
            onDismiss={onDismiss}
            onPrice={onPrice}
          />
        ) : (
          <Text style={[s.small, s.column]}>
            Чтобы открыть список наблюдения, выберите лигу.
          </Text>
        )}
        <Times
          key={game + String(activity?.day)}
          areas={activity?.areas ?? {}}
          enabled={settings.tradeWhispersEnabled}
        />
      </View>
      <Text style={s.small}>
        Активность за сегодня во всех лигах · Список для выбранной лиги
      </Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  content: { padding: 19, gap: 15 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 9,
  },
  column: { flex: 1, minWidth: 0 },
  panel: {
    backgroundColor: '#1a171a',
    borderColor: '#352d30',
    borderWidth: 1,
    borderRadius: 12,
    padding: 15,
    gap: 14,
  },
  metric: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  metricIcon: {
    color: '#ffa8af',
    fontSize: 23,
    width: 38,
    lineHeight: 38,
    textAlign: 'center',
    backgroundColor: '#392027',
    borderRadius: 10,
    overflow: 'hidden',
  },
  daily: { backgroundColor: '#21171b' },
  heading: { color: '#fff7f5', fontSize: 23, fontWeight: '700' },
  title: { fontSize: 16, fontWeight: '600', color: '#fff6f5' },
  value: { fontSize: 21, fontWeight: '600', color: '#faf5f4', marginVertical: 4 },
  priceColumn: { alignItems: 'flex-end', maxWidth: '35%' },
  price: { fontSize: 14, fontWeight: '600', color: '#f2cf95', textAlign: 'right' },
  body: { fontSize: 13, color: '#f6efec', fontWeight: '500' },
  small: { fontSize: 12, color: '#bdb2b5', lineHeight: 17 },
  sep: { borderLeftWidth: 1, borderColor: '#48343b', paddingLeft: 12 },
  divider: { borderTopWidth: 1, borderColor: '#392f33', paddingTop: 11 },
  link: { color: '#ffa8af', fontSize: 12, lineHeight: 17 },
  green: { color: '#afda9b' },
  center: { alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  image: { width: 40, height: 42, borderRadius: 6, backgroundColor: '#120f11' },
  star: { fontSize: 27, color: '#e9939a' },
  button: {
    backgroundColor: '#2b2428',
    borderColor: '#48393e',
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 7,
  },
  primary: { backgroundColor: '#b71629', borderColor: '#d62b42' },
  action: { color: '#fff1ee', fontWeight: '600', fontSize: 12 },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 142,
    paddingHorizontal: 12,
    gap: 9,
  },
  group: { gap: 8 },
  input: {
    fontSize: 13,
    color: '#fff5f3',
    backgroundColor: '#110f11',
    borderWidth: 1,
    borderColor: '#48393e',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 6,
  },
  mapRow: { height: 42, gap: 7 },
  mapDuration: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    color: '#ffa8af',
  },
  track: { backgroundColor: '#332b2e', height: 6, borderRadius: 3 },
  fill: { height: 6, borderRadius: 3, backgroundColor: '#cf3346' },
});
