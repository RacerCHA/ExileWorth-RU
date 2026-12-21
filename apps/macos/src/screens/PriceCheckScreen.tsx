import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { parseItemText } from '@vaaluation/item-parser';
import type { Game, ParsedItem } from '@vaaluation/shared-types';
import type {
  PriceSummary,
  PriceWarning,
  PricedListing,
  SelectableFilter,
  ExchangeQuote,
} from '@vaaluation/trade-client';
import {
  buildPriceFilters,
  buildQuery,
  detectPriceWarnings,
  russianTradeMessage,
  russianTradeWarning,
  summarize,
  toPricedListings,
  tradeSearchUrl,
  firstAsk,
} from '@vaaluation/trade-client';
import { borders, colors, radii, spacing, surfaces, typography } from '@vaaluation/ui';
import { useTheme } from '@vaaluation/ui';
import { useSettings } from '../state/SettingsContext';
import { GameSwitch } from '../components/GameSwitch';
import { LeaguePicker } from '../components/LeaguePicker';
import { SellersMenu } from '../components/SellersMenu';
import {
  effectiveListingStatus,
  itemStateSuffix,
  listingStatusChange,
  resolveLeagueId,
  selectedLeagueId,
  leagueChange,
} from '@vaaluation/shared-types';
import { useLeagues } from '../hooks/useLeagues';
import { getTradeClient } from '../services/trade';
import { onItemCopied } from '../native/VLEvents';
import { readClipboardText } from '../native/VLClipboard';
import { log } from '../native/VLLog';
import { useTradeCooldown } from '../hooks/useTradeCooldown';
import { PriceModifiers, PriceFilterActions } from '../components/PriceModifiers';
import { ExchangePriceCard } from '../components/ExchangePriceCard';
import { itemIcon, readWatch, saveWatch, type WatchItem } from '../state/home';
import { recordDesktopCheck } from '../native/VLTrade';

type SearchState =
  | { status: 'idle' }
  | { status: 'searching'; preview?: string }
  | { status: 'exchange'; quote: ExchangeQuote }
  | {
      status: 'done';
      total: number;
      queryId: string;
      watch: WatchItem;
      listings: PricedListing[];
      summary: PriceSummary | null;
      warnings: PriceWarning[];
    }
  | { status: 'error'; message: string; retryAfterMs?: number; rateLimited?: boolean };

function relativeAge(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  return `${Math.round(hours / 24)} дн. назад`;
}

function itemTitle(item: ParsedItem): string {
  const name = item.displayName ?? item.name;
  const title =
    (item.kind === 'equipment' || item.kind === 'map') && item.name !== item.baseType
      ? `${name} — ${item.displayBaseType ?? item.baseType}`
      : name;
  return title + itemStateSuffix(item, 'ru');
}

export function PriceCheckScreen({
  initialCopy,
  onWatch,
}: {
  initialCopy?: { text: string; game: Game | null };
  onWatch?: (item: WatchItem) => void;
} = {}) {
  const searchRevision = useRef(0);
  const activeCheck = useRef<AbortController | null>(null);
  const cooldown = useTradeCooldown();
  const theme = useTheme();
  const { settings, update } = useSettings();
  const game = settings.game;
  const listingStatus = effectiveListingStatus(settings);
  const { leagues } = useLeagues(game);
  // Keep both hotkey copies and manual input scoped to their source game.
  const [input, setInput] = useState(() => ({
    game: initialCopy?.game ?? game,
    text: initialCopy?.text ?? '',
  }));
  const ready = input.game === game;
  const text = ready ? input.text : '';
  const setText = (value: string) => setInput({ game, text: value });
  const [validMinimums, setValidMinimums] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [filters, setFilters] = useState<SelectableFilter[]>([]);
  const [state, setState] = useState<SearchState>({ status: 'idle' });

  const parsed = useMemo(() => parseItemText(text), [text]);
  const item = parsed.ok ? parsed.item : null;
  const gameRef = useRef(game);
  gameRef.current = game;

  const league = resolveLeagueId(leagues, selectedLeagueId(settings));
  useEffect(() => {
    activeCheck.current?.abort();
    searchRevision.current++;
    setState({ status: 'idle' });
    setDirty(false);
  }, [league, game]);

  // A price-check hotkey fills this screen with the copied item.
  useEffect(
    () =>
      onItemCopied(({ text: copied, game: copiedFrom }) => {
        setInput({ game: copiedFrom ?? gameRef.current, text: copied });
        setState({ status: 'idle' });
        if (copiedFrom !== null && copiedFrom !== gameRef.current) {
          update({ game: copiedFrom });
        }
      }),
    [update],
  );

  const [preflight, setPreflight] = useState(0);
  const retried = useRef(false);
  useEffect(() => {
    retried.current = false;
    cooldown.reset();
  }, [item, league, game, listingStatus, cooldown.reset]);
  // Recompute selectable filters whenever the item changes.
  useEffect(() => {
    let cancelled = false;
    activeCheck.current?.abort();
    const initialRevision = ++searchRevision.current;
    setState({ status: 'idle' });
    setFilters([]);
    setDirty(false);
    if (item === null || league === null || !ready) {
      setFilters([]);
      return;
    }
    const controller = new AbortController();
    activeCheck.current = controller;
    getTradeClient(game)
      .quoteExchangeItem(item, league, { signal: controller.signal })
      .then(async (quote) => {
        if (cancelled || initialRevision !== searchRevision.current) return null;
        if (quote) {
          recordDesktopCheck(game);
          setState({ status: 'exchange', quote });
          return null;
        }
        const client = getTradeClient(game);
        void client.getBaseTypeIndex(true).catch(() => {});
        return client.getStatIndex();
      })
      .then((stats) => {
        if (!cancelled && initialRevision === searchRevision.current && stats)
          setFilters(buildPriceFilters(item, stats));
      })
      .catch((cause: unknown) => {
        if (!cancelled && initialRevision === searchRevision.current) {
          setFilters([]);
          const rateLimited = cooldown.start(
            cause,
            retried.current
              ? undefined
              : () => {
                  if (!cancelled && initialRevision === searchRevision.current) {
                    retried.current = true;
                    setPreflight((n) => n + 1);
                  }
                },
          );
          setState({
            status: 'error',
            rateLimited,
            message:
              cause instanceof Error
                ? russianTradeMessage(cause.message)
                : 'Не удалось загрузить фильтры свойств.',
          });
        }
      });
    return () => {
      cancelled = true;
      activeCheck.current?.abort();
      searchRevision.current++;
    };
  }, [item, league, game, ready, cooldown.start, preflight]);

  const runSearch = useCallback(
    async function searchAgain(retry = false): Promise<void> {
      if (item === null || league === null || !ready) return;
      activeCheck.current?.abort();
      const controller = new AbortController();
      activeCheck.current = controller;
      const revision = ++searchRevision.current;
      const check = {
        signal: controller.signal,
        preview: (preview: string) => {
          if (revision === searchRevision.current)
            setState({ status: 'searching', preview });
        },
      };
      setState({ status: 'searching' });
      try {
        const client = getTradeClient(game);
        const quote = await client.quoteExchangeItem(item, league, check);
        if (revision !== searchRevision.current) return;
        if (quote) {
          recordDesktopCheck(game);
          setFilters([]);
          setDirty(false);
          setState({ status: 'exchange', quote });
          return;
        }
        let applied = filters;
        const [stats, baseTypes] = await Promise.all([
          applied.length === 0 ? client.getStatIndex() : null,
          client.getBaseTypeIndex(),
        ]);
        if (stats) {
          if (revision !== searchRevision.current) return;
          applied = buildPriceFilters(item, stats);
          setFilters(applied);
        }

        if (revision !== searchRevision.current) return;
        const query = buildQuery(item, applied, {
          baseTypes,
          game,
          status: listingStatus,
        });
        const search = await client.search(league, query, false, check);
        if (revision !== searchRevision.current) return;
        const results = await client.fetchListings(
          search.result.slice(0, 10),
          search.id,
          false,
          check,
        );
        if (revision !== searchRevision.current) return;
        const listings = toPricedListings(results);
        const summary = summarize(listings);
        const first = firstAsk(search.result, results);
        const watch: WatchItem = {
          url: tradeSearchUrl(league, search.id, game),
          query,
          sellerStatus: listingStatus,
          name: itemTitle(item),
          checked: Date.now(),
          currency: first?.listing.price?.currency ?? 'divine',
          seller: first?.listing.account?.name,
          price: first?.listing.price?.amount,
          firstAsk: true,
          icon: itemIcon(first?.item.icon),
        };
        const saved = readWatch(game, league);
        const prior = saved.find((w) => w.url === watch.url);
        if (
          prior &&
          (!prior.sellerStatus || prior.sellerStatus === listingStatus) &&
          watch.price !== undefined
        ) {
          saveWatch(
            game,
            league,
            saved.map((w) =>
              w === prior
                ? {
                    ...w,
                    query,
                    sellerStatus: listingStatus,
                    firstAsk: true,
                    targetCurrency:
                      w.targetCurrency ?? (w.target ? w.currency : undefined),
                    currency: watch.currency,
                    seller: watch.seller,
                    resultUrl: watch.url,
                    price: watch.price,
                    checked: watch.checked,
                    icon: watch.icon ?? w.icon,
                  }
                : w,
            ),
          );
        }
        recordDesktopCheck(game);
        setDirty(false);
        setState({
          status: 'done',
          total: search.total,
          queryId: search.id,
          listings,
          summary,
          watch,
          warnings: detectPriceWarnings(listings),
        });
        log('info', 'trade', `Search returned ${search.total} listings`);
      } catch (cause: unknown) {
        if (revision !== searchRevision.current) return;
        const rateLimited = cooldown.start(
          cause,
          retry
            ? undefined
            : () => {
                if (revision === searchRevision.current) void searchAgain(true);
              },
        );
        const message =
          cause instanceof Error
            ? russianTradeMessage(cause.message)
            : 'Ошибка поиска на сайте торговли.';
        const retryAfterMs = (cause as { retryAfterMs?: number } | null)?.retryAfterMs;
        setState({
          status: 'error',
          rateLimited,
          message,
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        });
        log('warn', 'trade', message);
      }
    },
    [item, league, game, ready, listingStatus, filters, cooldown.start],
  );

  // A new sellers choice re-prices what is on screen.
  const searchedStatus = useRef(listingStatus);
  useEffect(() => {
    if (searchedStatus.current === listingStatus) return;
    searchedStatus.current = listingStatus;
    if (
      state.status === 'done' ||
      state.status === 'searching' ||
      (state.status === 'error' && state.rateLimited)
    )
      void runSearch();
  }, [listingStatus, runSearch, state.status]);

  const editFilters = (next: SelectableFilter[]) => {
    if (cooldown.seconds > 0) {
      cooldown.reset();
      setState({ status: 'idle' });
    }
    setFilters(next);
    setDirty(true);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <Text style={styles.heading}>{item === null ? 'Оценка' : itemTitle(item)}</Text>
        <View style={styles.headerControls}>
          <GameSwitch game={game} onChange={(next) => update({ game: next })} />
          <LeaguePicker
            leagues={leagues}
            selected={league}
            onChange={(id) => update(leagueChange(game, id))}
          />
        </View>
      </View>

      {item === null ? (
        <View style={styles.card}>
          <Text style={styles.hint}>
            Наведите курсор на предмет и нажмите сочетание для проверки цены. Или вставьте
            сюда описание из русского или английского клиента PoE 2.
          </Text>
          <TextInput
            style={styles.input}
            multiline
            value={text}
            onChangeText={setText}
            placeholder={'Класс предмета: …\nРедкость: …'}
            placeholderTextColor={colors.textDisabled}
          />
          <View style={styles.row}>
            <Pressable
              style={styles.button}
              onPress={() => {
                readClipboardText()
                  .then((clip) => setText(clip ?? ''))
                  .catch(() => {});
              }}
            >
              <Text style={styles.buttonText}>Вставить из буфера</Text>
            </Pressable>
          </View>
          {text.trim() !== '' && !parsed.ok ? (
            <Text style={[styles.warning, { color: theme.accentText }]}>
              {russianTradeMessage(parsed.message)}
            </Text>
          ) : null}
        </View>
      ) : (
        <>
          {state.status === 'searching' && state.preview ? (
            <Text style={styles.hint}>{russianTradeMessage(state.preview)}</Text>
          ) : null}
          {filters.length > 0 ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Свойства для сравнения</Text>
              <Text style={styles.hint}>
                {item.kind === 'catalogue' ||
                (item.kind === 'equipment' && /Cluster Jewel(?:\s|$)/.test(item.baseType))
                  ? 'Выбраны свойства предмета. Уточните значения или снимите отметки, затем нажмите «Найти».'
                  : 'Основные свойства уже выбраны. Измените значения или отметьте нужные для сравнения свойства.'}
              </Text>
              <PriceModifiers
                filters={filters}
                onChange={editFilters}
                disabled={state.status === 'searching'}
                onValidityChange={setValidMinimums}
              />
            </View>
          ) : null}

          <View style={[styles.row, styles.searchRow]}>
            <Pressable
              style={[styles.button, styles.primaryButton]}
              onPress={() => {
                void runSearch();
              }}
              disabled={
                state.status === 'searching' ||
                league === null ||
                cooldown.seconds > 0 ||
                !validMinimums
              }
            >
              <Text style={styles.buttonText}>
                {cooldown.seconds > 0
                  ? `Ждать ${cooldown.seconds} с`
                  : state.status === 'searching'
                    ? 'Поиск…'
                    : state.status === 'exchange'
                      ? 'Обновить'
                      : 'Найти'}
              </Text>
            </Pressable>
            {/* Beside Search, as in the game window, so it is seen before searching. */}
            <SellersMenu
              status={listingStatus}
              onChange={(status) => update(listingStatusChange(game, status))}
              size="page"
              disabled={state.status === 'searching'}
            />
            <PriceFilterActions
              filters={filters}
              onChange={editFilters}
              disabled={state.status === 'searching' || !validMinimums}
            />
            <Pressable
              style={styles.button}
              onPress={() => {
                setText('');
                setState({ status: 'idle' });
              }}
            >
              <Text style={styles.buttonText}>Очистить</Text>
            </Pressable>
          </View>

          {state.status === 'error' ? (
            <View style={styles.card}>
              <Text style={[styles.warning, { color: theme.accentText }]}>
                {state.rateLimited ? (cooldown.message ?? state.message) : state.message}
              </Text>
              <Pressable
                style={styles.button}
                disabled={cooldown.seconds > 0}
                onPress={() => {
                  void runSearch();
                }}
              >
                <Text style={styles.buttonText}>Повторить</Text>
              </Pressable>
            </View>
          ) : null}

          {state.status === 'done' ? (
            <View style={styles.card}>
              <View style={styles.headerRow}>
                <Text style={styles.cardTitle}>Предложений · {state.total}</Text>
                {state.summary ? (
                  <Text style={styles.summary}>
                    {state.summary.min} – {state.summary.max} {state.summary.currency}
                    {'  ·  медиана '}
                    {state.summary.median}
                  </Text>
                ) : null}
              </View>

              {onWatch && !dirty ? (
                <Pressable style={styles.button} onPress={() => onWatch(state.watch)}>
                  <Text style={styles.buttonText}>＋ Отслеживать</Text>
                </Pressable>
              ) : null}
              <Text style={styles.disclaimer}>
                Показаны текущие цены продавцов за похожие предметы. Фактическая цена
                продажи может отличаться.
              </Text>

              {state.warnings.map((warning, index) => (
                <Text key={index} style={[styles.warning, { color: theme.accentText }]}>
                  {russianTradeWarning(warning)}
                </Text>
              ))}

              {state.listings.length === 0 ? (
                <Text style={styles.hint}>
                  {filters.some((row) => row.key.startsWith('base:'))
                    ? 'Совпадений нет. Откройте «⚙ Фильтры», уменьшите минимум или снимите отметку и повторите поиск.'
                    : 'Предложений с ценой нет. Попробуйте отключить одно из свойств.'}
                </Text>
              ) : (
                state.listings.map((listing) => (
                  <View key={listing.id} style={styles.listingRow}>
                    <Text style={styles.price}>
                      {listing.amount} {listing.currency}
                    </Text>
                    <View
                      style={[
                        styles.presenceDot,
                        listing.presence === 'online'
                          ? styles.dotOnline
                          : listing.presence === 'afk'
                            ? styles.dotAfk
                            : styles.dotOffline,
                      ]}
                    />
                    <Text style={styles.seller} numberOfLines={1}>
                      {listing.accountName}
                    </Text>
                    <Text style={styles.age}>{relativeAge(listing.indexed)}</Text>
                  </View>
                ))
              )}

              <View style={styles.row}>
                <Pressable
                  style={styles.button}
                  disabled={dirty}
                  onPress={() => {
                    if (league !== null) {
                      void Linking.openURL(tradeSearchUrl(league, state.queryId, game));
                    }
                  }}
                >
                  <Text style={styles.buttonText}>Открыть на сайте торговли</Text>
                </Pressable>
              </View>
              {league !== null && !dirty ? (
                <Text style={styles.url} selectable>
                  {tradeSearchUrl(league, state.queryId, game)}
                </Text>
              ) : null}
            </View>
          ) : null}

          {state.status === 'exchange' ? (
            <View style={styles.card}>
              <ExchangePriceCard quote={state.quote} />
              <Pressable
                style={styles.button}
                onPress={() => {
                  void Linking.openURL(state.quote.url);
                }}
              >
                <Text style={styles.buttonText}>Обмен ↗</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: spacing.xl },
  headerRow: {
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  heading: {
    color: colors.textPrimary,
    fontSize: typography.sizeHeading,
    fontWeight: '700',
    flexShrink: 1,
  },
  headerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  card: {
    backgroundColor: surfaces.card,
    borderColor: surfaces.cardBorder,
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing.h1,
    marginBottom: spacing.h1,
    // Top rim light: the detail that makes a surface read as glass.
    borderTopColor: borders.rimLight,
  },
  cardTitle: {
    color: colors.textSecondary,
    fontSize: typography.sizeTitle,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
  hint: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginBottom: spacing.sm,
  },
  disclaimer: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    marginBottom: spacing.sm,
  },
  input: {
    minHeight: 120,
    backgroundColor: surfaces.sunkenStrong,
    borderColor: borders.input,
    borderWidth: 1,
    borderRadius: radii.card,
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    padding: spacing.md,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  // Above the results, so the sellers menu opens over them.
  searchRow: { flexWrap: 'wrap', zIndex: 10, alignItems: 'center' },
  button: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderColor: borders.glass,
    borderWidth: 1,
    borderRadius: radii.field,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  primaryButton: {
    backgroundColor: '#b81527',
    borderColor: 'rgba(232,116,128,0.35)',
    shadowColor: '#9e1122',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  buttonText: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 3,
  },
  checkboxHit: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: spacing.sm,
  },
  checkbox: {
    width: 13,
    height: 13,
    borderRadius: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.gold,
  },
  checkboxOn: {
    backgroundColor: colors.vaalRed,
    borderColor: colors.vaalRedBright,
  },
  filterLabel: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    flexShrink: 1,
  },
  bound: {
    width: 56,
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    color: colors.textPrimary,
    fontSize: typography.sizeCaption,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  summary: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
  listingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 3,
    borderTopColor: colors.obsidian,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  price: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    fontWeight: '600',
    minWidth: 92,
  },
  presenceDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  dotOnline: { backgroundColor: colors.online },
  dotAfk: { backgroundColor: colors.warning },
  dotOffline: { backgroundColor: colors.offline },
  seller: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    flex: 1,
  },
  age: {
    color: colors.textDisabled,
    fontSize: typography.sizeCaption,
  },
  url: {
    color: colors.textDisabled,
    fontSize: typography.sizeCaption,
  },
  warning: {
    color: colors.warning,
    fontSize: typography.sizeCaption,
    marginBottom: spacing.sm,
  },
});
