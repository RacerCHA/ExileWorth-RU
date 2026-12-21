import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  NativeModules,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { openSystemSettings } from '../native/VLPermissions';
import { parseItemText } from '@vaaluation/item-parser';
import { gameLabel, itemStateSuffix } from '@vaaluation/shared-types';
import type { Game, ListingStatus, ParsedItem } from '@vaaluation/shared-types';
import type {
  PriceDistribution,
  PriceWarning,
  PricedListing,
  SelectableFilter,
  ExchangeQuote,
} from '@vaaluation/trade-client';
import {
  buildPriceFilters,
  skippedRussianRolls,
  buildQuery,
  detectPriceWarnings,
  russianTradeMessage,
  russianTradeWarning,
  distribution,
  formatAmount,
  listingAge,
  relaxWeakest,
  gameProfile,
  toPricedListings,
  tradeSearchUrl,
} from '@vaaluation/trade-client';
import {
  borders,
  fonts,
  radii,
  semantic,
  spacing,
  surfaces,
  text as palette,
  type as scale,
  useTheme,
} from '@vaaluation/ui';
import type { Theme } from '@vaaluation/ui';
import { rewardRates, scanPrices, type Panel } from '../state/runeshapePanel';
import { loadMarket, marketProfile } from '@vaaluation/trade-client';
import {
  getTradeClient,
  getCurrencyHistoryClient,
  getMarketCatalog,
} from '../services/trade';
import { onHotkey, onItemCopied, type ItemCopiedPayload } from '../native/VLEvents';
import { useTradeCooldown } from '../hooks/useTradeCooldown';
import { PriceModifiers, PriceFilterActions } from '../components/PriceModifiers';
import { ExchangePriceCard } from '../components/ExchangePriceCard';
import { SellersMenu } from '../components/SellersMenu';

type SearchState =
  | { status: 'idle' }
  | { status: 'searching'; preview?: string }
  | { status: 'exchange'; quote: ExchangeQuote }
  | {
      status: 'done';
      total: number;
      queryId: string;
      listings: PricedListing[];
      spread: PriceDistribution | null;
      warnings: PriceWarning[];
      skippedRolls: number;
    }
  | { status: 'error'; message: string; rateLimited?: boolean };

const round = formatAmount;

/**
 * The only currency a chaos price is worth restating in.
 *
 * Exalted used to be here and made things worse: at roughly two chaos it
 * turned "5 chaos" into "2.5 exalted", which is the same price said less
 * clearly, and left two numbers on screen for one figure. Divine is worth
 * hundreds of chaos, so it is the one currency that genuinely shortens a
 * large price.
 */

// Match the Windows automatic retry budget. Manual searches stay exact.
const MAX_RELAXATIONS = 2;

/**
 * Table-width currency names. A bare initial ("c", "d") was ambiguous once
 * the panel could quote in more than one currency — "d" reads as divine to
 * one player and nothing at all to another.
 */
const SHORT_CURRENCY: Record<string, string> = {
  chaos: 'chaos',
  divine: 'div',
  exalted: 'ex',
};

function shortCurrency(currency: string): string {
  return SHORT_CURRENCY[currency] ?? currency;
}

const ageUnit: Record<string, string> = {
  m: 'мин',
  h: 'ч',
  d: 'дн.',
  mo: 'мес.',
  y: 'г.',
};

function nameOf(item: ParsedItem): string {
  return (item.displayName ?? item.name) + itemStateSuffix(item, 'ru');
}

function subtitleOf(item: ParsedItem): string {
  const parts: string[] = [];
  switch (item.kind) {
    case 'equipment':
      if (item.name !== item.baseType) parts.push(item.displayBaseType ?? item.baseType);
      if (item.itemLevel !== undefined) parts.push(`Ур. предм. ${item.itemLevel}`);
      break;
    case 'map':
      parts.push(item.displayBaseType ?? item.baseType);
      if (item.mapTier !== undefined) parts.push(`T${item.mapTier}`);
      break;
    case 'gem':
      parts.push(`Ур. ${item.level}`, `${item.quality}%`);
      break;
    default:
      parts.push(item.displayItemClass ?? item.itemClass);
  }
  return parts.join(' · ');
}

export function PriceCheckOverlay({
  onContentHeight,
  league,
  leagueError,
  game,
  listingStatus,
  onListingStatusChange,
}: {
  league: string | null;
  /** Which game's trade site the league belongs to. */
  game: Game;
  /** Which sellers to count: Instant Buyout, In Person, or both. */
  listingStatus: ListingStatus;
  onListingStatusChange: (status: ListingStatus) => void;
  leagueError: string | null;
  onContentHeight: (height: number) => void;
}) {
  const searchRevision = useRef(0);
  const activeCheck = useRef<AbortController | null>(null);
  const cooldown = useTradeCooldown();
  const theme = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [rewards, setRewards] = useState<string[]>([]);
  const [estimate, setEstimate] = useState<{
    input: string[];
    league: string;
    panel: Panel;
  } | null>(null);
  const rates = useMemo(
    () =>
      rewardRates(async () => {
        const empty = { rates: [], partial: true };
        if (game !== 'poe2' || !league) return empty;
        const catalog = await getMarketCatalog('poe2', 'rewards');
        const deadline = Date.now() + 35000;
        const snapshot = await loadMarket(
          getCurrencyHistoryClient('poe2'),
          catalog,
          league,
          '24h',
          () => Date.now() >= deadline,
        );
        if (
          snapshot.game !== 'poe2' ||
          snapshot.league !== league ||
          !snapshot.rows.length
        )
          return empty;
        return {
          partial: snapshot.failedHours > 0,
          rates: [
            ...snapshot.rows.map((row) => ({ name: row.item.name, rate: row.chaos })),
            { name: marketProfile('poe2').baseName, rate: 1 },
          ],
        };
      }),
    [game, league],
  );
  useEffect(() => {
    if (game !== 'poe2' || !league) return;
    const timer = setTimeout(() => {
      void rates();
    }, 1500);
    const unsubscribe = onHotkey((action) => {
      if (action === 'priceCheck' || action === 'priceCheckPersistent') void rates();
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [game, league, rates]);
  const readingRewards = game === 'poe2' && rewards.length > 0;
  useEffect(() => {
    if (!readingRewards || !league) return;
    let cancelled = false;
    void scanPrices(
      rewards,
      league,
      getTradeClient('poe2'),
      rates,
      (panel) => setEstimate({ input: rewards, league, panel }),
      () => cancelled,
    );
    return () => {
      cancelled = true;
    };
  }, [league, readingRewards, rewards, rates]);
  const [item, setItem] = useState<ParsedItem | null>(null);
  /**
   * The client the item was copied from. A copy from the other game switches
   * games first; until `game` has caught up, nothing is searched, so the item
   * never reaches the wrong game's trade site.
   */
  const [itemGame, setItemGame] = useState<Game | null>(null);
  const [switchedTo, setSwitchedTo] = useState<Game | null>(null);
  const ready = itemGame === null || itemGame === game;
  // Once the games match the wait is over; a later manual switch re-prices
  // the same item on the other game, as it always has.
  useEffect(() => {
    if (itemGame !== null && itemGame === game) setItemGame(null);
  }, [itemGame, game]);
  const [showScreenLink, setShowScreenLink] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [filters, setFilters] = useState<SelectableFilter[]>([]);
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [scrollContentHeight, setScrollContentHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const [validMinimums, setValidMinimums] = useState(true);
  const [dirty, setDirty] = useState(false);

  // Ask the native panel for the natural height, while keeping the footer
  // outside the scrolling region. If the panel reaches its native height
  // cap, only the results scroll; the primary actions remain fully visible.
  useEffect(() => {
    if (scrollContentHeight > 0 && footerHeight > 0) {
      onContentHeight(scrollContentHeight + footerHeight);
    }
  }, [footerHeight, onContentHeight, scrollContentHeight]);

  useEffect(() => {
    let current = true;
    const receive = ({
      text,
      game: copiedFrom,
      switched,
      rewards: lines,
      scanIssue,
      needsScreenAccess,
    }: ItemCopiedPayload) => {
      setRewards(lines ?? []);
      setShowScreenLink(
        !text &&
          (!!needsScreenAccess ||
            /Screen Recording|запись экрана/i.test(scanIssue ?? '')),
      );
      const parsed = parseItemText(text);
      setItemGame(copiedFrom);
      setSwitchedTo(switched ? copiedFrom : null);
      activeCheck.current?.abort();
      searchRevision.current++;
      setFilters([]);
      setState({ status: 'idle' });
      setDirty(false);
      if (parsed.ok) {
        setItem(parsed.item);
        setParseError(null);
      } else {
        setItem(null);
        const copyHint =
          'Предмет не скопирован. Дождитесь всплывающей подсказки и повторите попытку. Если это не помогло, проверьте «Настройки → Копирование предметов».';
        const scanHint = needsScreenAccess
          ? 'Запись экрана нужна только для распознавания наград за комбинации рун.'
          : scanIssue;
        setParseError(
          text
            ? russianTradeMessage(parsed.message)
            : [copyHint, scanHint].filter(Boolean).join(' '),
        );
      }
    };
    const unsubscribe = onItemCopied((payload) => {
      current = false;
      void NativeModules.VLOverlay?.takeScan?.();
      receive(payload);
    });
    void NativeModules.VLOverlay?.takeScan?.().then(
      (pending: ItemCopiedPayload | null) => {
        if (current && pending) receive(pending);
      },
    );
    return () => {
      current = false;
      unsubscribe();
    };
  }, []);

  /**
   * Latest search, reachable from the effect below without making that effect
   * depend on it — the callback changes whenever a filter does, which would
   * otherwise re-run the effect and search again on every checkbox.
   */
  const runSearchRef = useRef<((withFilters: SelectableFilter[]) => void) | null>(null);

  useEffect(() => {
    activeCheck.current?.abort();
    searchRevision.current++;
    cooldown.reset();
    setState({ status: 'idle' });
    setFilters([]);
    setDirty(false);
    if (item === null || league === null || !ready) {
      setFilters([]);
      return;
    }
    runSearchRef.current?.([]);
    return () => {
      activeCheck.current?.abort();
      searchRevision.current++;
    };
  }, [item, league, game, ready, listingStatus, cooldown.reset]);

  const runSearch = useCallback(
    async function search(
      withFilters: SelectableFilter[] = filters,
      automatic = false,
      retry = false,
    ): Promise<void> {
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
          setFilters([]);
          setDirty(false);
          setState({ status: 'exchange', quote });
          return;
        }
        // A cooldown may have interrupted the initial modifier lookup.
        // Retry that lookup before searching, so recovery keeps the item rolls.
        let applied = withFilters;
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
        // An item searched on three of its exact rolls routinely matches
        // nothing, because the item is one of a kind — which is the point of
        // it. Rather than report no listings and leave the player guessing
        // which checkbox to clear, the search gives up its weakest filter and
        // asks again. Bounded, because each attempt spends a request.
        let search = await client.search(
          league,
          buildQuery(item, applied, { baseTypes, game, status: listingStatus }),
          false,
          check,
        );
        for (
          let relaxations = 0;
          automatic && search.total === 0 && relaxations < MAX_RELAXATIONS;
        ) {
          if (revision !== searchRevision.current) return;
          const loosened = relaxWeakest(applied);
          if (loosened === null) break;
          applied = loosened;
          relaxations += 1;
          search = await client.search(
            league,
            buildQuery(item, applied, { baseTypes, game, status: listingStatus }),
            false,
            check,
          );
        }
        if (revision !== searchRevision.current) return;
        // The checkboxes must show what was actually searched, or the panel
        // would be reporting prices for a query it is not displaying.
        if (applied !== withFilters) setFilters(applied);
        const first = await client.fetchListings(
          search.result.slice(0, 10),
          search.id,
          false,
          check,
        );
        if (revision !== searchRevision.current) return;
        const publish = (entries: typeof first) => {
          const listings = toPricedListings(entries);
          setState({
            status: 'done',
            total: search.total,
            queryId: search.id,
            listings,
            spread: distribution(listings),
            warnings: detectPriceWarnings(listings),
            skippedRolls: skippedRussianRolls(item, applied),
          });
        };
        setDirty(false);
        publish(first);
        // The first ten offers are usable immediately. An optional second
        // page must never replace them with an error or a stale result.
        if (search.result.length > 10 && client.canFetchExtraPage()) {
          const second = await client
            .fetchListings(search.result.slice(10, 20), search.id, true)
            .catch(() => []);
          if (revision === searchRevision.current && second.length)
            publish([...first, ...second]);
        }
      } catch (cause: unknown) {
        if (revision !== searchRevision.current) return;
        const rateLimited = cooldown.start(
          cause,
          retry
            ? undefined
            : () => {
                if (revision === searchRevision.current)
                  void search(withFilters, automatic, true);
              },
        );
        setState({
          status: 'error',
          rateLimited,
          message:
            cause instanceof Error
              ? russianTradeMessage(cause.message)
              : 'Не удалось выполнить поиск.',
        });
      }
    },
    [item, league, game, ready, listingStatus, filters, cooldown.start],
  );

  runSearchRef.current = (withFilters) => {
    void runSearch(withFilters, true);
  };

  const editFilters = (next: SelectableFilter[]) => {
    if (cooldown.seconds > 0) {
      cooldown.reset();
      setState({ status: 'idle' });
    }
    setFilters(next);
    setDirty(true);
  };

  const spread = state.status === 'done' ? state.spread : null;
  /** Chaos in PoE 1, exalted in PoE 2: the unit big prices are restated from. */
  const base = gameProfile(game).baseCurrency;
  /**
   * Chaos value of the larger currencies, so a big price can be restated in
   * them. The client caches exchange results for five minutes, so repeated
   * price checks do not each spend a request; if the lookup fails the line is
   * simply absent, since it is a convenience rather than the answer.
   */
  const [chaosRates, setChaosRates] = useState<Map<string, number>>(new Map());
  // Rates belong to one game's economy; never carry them across a switch.
  useEffect(() => setChaosRates(new Map()), [game]);
  useEffect(() => {
    if (league === null || spread === null || spread.currency !== base) return;
    let cancelled = false;
    getTradeClient(game)
      .currencyRates(league, gameProfile(game).quoteCurrencies, base, {
        background: true,
      })
      .then((rates) => {
        if (cancelled) return;
        setChaosRates(
          new Map([...rates].map(([currency, rate]) => [currency, rate.median])),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [league, spread, game, base]);

  /**
   * The listings, in the order the trade site itself would show them.
   *
   * The search asks for `price: asc` and the API returns the hashes already
   * ordered, so the rows arrive cheapest first — across currencies, converted
   * with GGG's own rates. Re-sorting them here could only be worse: the panel
   * knows the rate of two currencies, and knows neither until the exchange
   * lookup lands, so a divine listing sorted after a one-chaos one on the
   * first paint and then jumped.
   */
  const rows = state.status === 'done' ? state.listings : [];

  /**
   * The currency the panel quotes in: the largest one the median is worth at
   * least one whole unit of. Sixty exalted is how a player would say it;
   * "600c" makes them do the division themselves.
   */
  const display = useMemo(() => {
    if (spread === null || spread.currency !== base) {
      return { currency: spread?.currency ?? base, rate: 1 };
    }
    let best: { currency: string; rate: number } = { currency: base, rate: 1 };
    for (const [currency, rate] of chaosRates) {
      if (rate > best.rate && spread.median / rate >= 1) best = { currency, rate };
    }
    return best;
  }, [spread, chaosRates, base]);

  /** The price the panel leads with, and its plain-language qualifier. */
  const listingCount = state.status === 'done' ? state.total : 0;

  /**
   * The chaos figure, shown only when the headline has moved off it. Two
   * numbers for one price is a cost, so it is paid only where it buys
   * something: a divine price is worth checking against chaos, whereas
   * repeating a chaos price in another currency just doubles the reading.
   */
  const alternatives = useMemo(
    () =>
      spread !== null && spread.currency === base && display.currency !== base
        ? [{ amount: spread.median, currency: base }]
        : [],
    [spread, display, base],
  );

  const best =
    readingRewards &&
    estimate?.input === rewards &&
    estimate.league === league &&
    estimate.panel.complete &&
    !estimate.panel.missingCount
      ? estimate.panel.rows[0]
      : undefined;
  const gemUrl =
    best?.total && best.queryId && league
      ? tradeSearchUrl(league, best.queryId, 'poe2')
      : null;
  const siteDisabled = readingRewards
    ? !gemUrl
    : (state.status !== 'done' && state.status !== 'exchange') || dirty;
  return (
    <View style={styles.panel}>
      {/* Measure the complete scrollable region and the fixed footer
          separately. The native panel may cap the requested height; keeping
          the actions outside this scroller prevents that cap from clipping
          the buttons on modifier-heavy items. */}
      <ScrollView
        style={styles.contentScroller}
        contentContainerStyle={styles.content}
        onContentSizeChange={(_width, height) => {
          // Keep the collapsed panel height while the extra rows scroll inside it.
          if (!filtersOpen) setScrollContentHeight(height);
        }}
        nestedScrollEnabled
      >
        <View style={styles.header}>
          {/* Crimson bloom behind the numeral — the panel's one piece of glow. */}
          <View style={styles.bloom} pointerEvents="none" />
          <View style={styles.headerText}>
            <Text style={styles.itemName} numberOfLines={2}>
              {readingRewards
                ? 'Комбинации рун'
                : item === null
                  ? 'ExileWorth RU'
                  : nameOf(item)}
            </Text>
            {item !== null ? (
              <Text style={styles.itemMeta} numberOfLines={2}>
                {subtitleOf(item)}
              </Text>
            ) : null}
          </View>
          {spread !== null ? (
            <View style={styles.priceBlock}>
              <Text style={styles.price}>
                {round(spread.median / display.rate)}
                <Text style={styles.priceUnit}> {shortCurrency(display.currency)}</Text>
              </Text>
              {alternatives.length > 0 ? (
                <Text style={styles.priceAlt} numberOfLines={1}>
                  {alternatives
                    .map(
                      (quote) =>
                        `${round(quote.amount)} ${shortCurrency(quote.currency)}`,
                    )
                    .join(' · ')}
                </Text>
              ) : null}
              {/* "Median" is exact but reads as jargon, and "middle of" was
                clumsy. "Typical" says what the number is for without
                claiming to value the item — the trade site lists what
                sellers ask, not what anything sold for, so the panel never
                recommends a price. The figure stays a median: these listings
                run 1 to 11 chaos beside a divine, and a mean would answer
                with a price nobody is asking. */}
              <Text style={styles.priceMeta}>Предложений · {listingCount}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.body}>
          {state.status === 'exchange' ? <ExchangePriceCard quote={state.quote} /> : null}
          {item === null ? (
            readingRewards &&
            estimate &&
            estimate.input === rewards &&
            estimate.league === league ? (
              <View style={styles.mods}>
                <Text style={styles.itemMeta}>{estimate.panel.summary}</Text>
                <Text style={styles.itemMeta}>
                  {league} · цены продавцов и биржи за 24 ч
                </Text>
                <Text style={styles.itemMeta}>
                  Закрепите окно, прокрутите список в игре и остановитесь, чтобы добавить
                  награды. Закройте окно для сброса.
                </Text>
                {estimate.panel.rows.map((row, index) => {
                  const best =
                    estimate.panel.complete &&
                    !estimate.panel.missingCount &&
                    row.total !== null &&
                    row.total === estimate.panel.rows[0]?.total;
                  return (
                    <View
                      key={index}
                      style={[styles.rewardLine, best && styles.rewardBest]}
                    >
                      <Text style={[styles.rewardName, best && styles.rewardGold]}>
                        {best
                          ? estimate.panel.partial ||
                            rewards.some(
                              (line) => line.startsWith('#scans=') || line === '#retry',
                            )
                            ? '★ ЛУЧШЕЕ ПОКА  '
                            : '★ ЛУЧШЕЕ  '
                          : ''}
                        {row.label}
                      </Text>
                      <Text style={[styles.rewardValue, best && styles.rewardGold]}>
                        {row.total !== null
                          ? Number(row.total.toPrecision(4)) + ' ex '
                          : ''}
                        {row.note}
                      </Text>
                    </View>
                  );
                })}
                <Text style={styles.itemMeta}>{estimate.panel.status}</Text>
              </View>
            ) : (
              <View>
                <Text style={styles.empty}>
                  {readingRewards
                    ? (leagueError ?? 'Проверка наград за комбинации рун…')
                    : (parseError ??
                      'Наведите курсор на предмет в Path of Exile и нажмите Ctrl+E.')}
                </Text>
                {showScreenLink && !readingRewards && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Открыть настройки записи экрана и системного звука"
                    onPress={() => openSystemSettings('screenRecording')}
                  >
                    <Text
                      style={{
                        color: palette.primary,
                        padding: spacing.md,
                        textDecorationLine: 'underline',
                      }}
                    >
                      Настройки записи экрана ↗
                    </Text>
                  </Pressable>
                )}
              </View>
            )
          ) : (
            <View style={styles.mods}>
              <PriceModifiers
                filters={filters}
                onChange={editFilters}
                disabled={state.status === 'searching'}
                onExpandedChange={setFiltersOpen}
                onValidityChange={setValidMinimums}
              />

              {switchedTo !== null ? (
                <Text style={styles.notice}>
                  Предмет из {gameLabel(switchedTo)}. Цены взяты с сайта торговли этой
                  игры.
                </Text>
              ) : null}
              {leagueError !== null ? (
                <Text style={styles.error}>{leagueError}</Text>
              ) : null}
              {state.status === 'error' ? (
                <Text style={styles.error}>
                  {state.rateLimited
                    ? (cooldown.message ?? state.message)
                    : state.message}
                </Text>
              ) : null}

              {state.status === 'done' && state.skippedRolls > 0 ? (
                <Text style={styles.warning}>
                  Не учтено свойств: {state.skippedRolls}. Проверьте фильтры.
                </Text>
              ) : null}
              {state.status === 'done'
                ? state.warnings.map((warning, index) => (
                    <Text key={index} style={styles.warning}>
                      {russianTradeWarning(warning)}
                    </Text>
                  ))
                : null}

              {state.status === 'done' && state.listings.length === 0 ? (
                <Text style={styles.empty}>
                  {filters.some((row) => row.key.startsWith('base:'))
                    ? 'Совпадений нет. Откройте «⚙ Фильтры», уменьшите минимум или снимите отметку и повторите поиск.'
                    : 'Предложений с ценой нет. Попробуйте отключить одно из свойств.'}
                </Text>
              ) : null}
            </View>
          )}
        </View>
        <View style={styles.divider} />

        {/* The table keeps its place while the search is in flight. Rendering
          it only once rows existed meant the panel first opened as a
          modifiers-only page and then grew, which read as two screens for
          one keypress. */}
        {rows.length > 0 || state.status === 'searching' ? (
          <View style={styles.table}>
            <View style={styles.tableHead}>
              <Text style={[styles.headCell, styles.colPrice]}>Цена</Text>
              <Text style={[styles.headCell, styles.colIlvl]}>Ур.</Text>
              <Text style={[styles.headCell, styles.colAccount]}>Продавец</Text>
              <Text style={[styles.headCell, styles.colAge]}>Давность</Text>
            </View>
            {/* Keyed by the search, so a new item starts at the top. Without
              this the list kept the previous scroll position and opened part
              way down, hiding the cheapest listings the table exists to
              show — and making the headline median look wrong against them. */}
            <ScrollView
              key={state.status === 'done' ? state.queryId : 'idle'}
              style={styles.tableBody}
              nestedScrollEnabled
            >
              {rows.length === 0 ? (
                <View style={styles.tablePending}>
                  <ActivityIndicator size="small" color={palette.faint} />
                  {state.status === 'searching' && state.preview ? (
                    <Text style={styles.itemMeta}>
                      {russianTradeMessage(state.preview)}
                    </Text>
                  ) : null}
                </View>
              ) : null}
              {rows.map((listing) => (
                <View key={listing.id} style={styles.tableRow}>
                  <Text style={[styles.cellPrice, styles.colPrice]} numberOfLines={1}>
                    {round(listing.amount)}
                    <Text style={styles.cellUnit}>
                      {' '}
                      {shortCurrency(listing.currency)}
                    </Text>
                  </Text>
                  <Text style={[styles.cell, styles.colIlvl]}>{listing.ilvl ?? '—'}</Text>
                  <View style={[styles.colAccount, styles.accountCell]}>
                    {/* Presence decides whether a whisper gets answered, so it
                      earns a place next to the name rather than a legend. */}
                    <View
                      style={[
                        styles.presence,
                        listing.presence === 'online'
                          ? styles.presenceOnline
                          : listing.presence === 'afk'
                            ? styles.presenceAfk
                            : styles.presenceOffline,
                      ]}
                    />
                    <Text style={styles.cell} numberOfLines={1}>
                      {listing.accountName}
                    </Text>
                  </View>
                  <Text style={[styles.cellAge, styles.colAge]}>
                    {listingAge(listing.indexed).replace(
                      /[a-z]+$/,
                      (unit) => ' ' + (ageUnit[unit] ?? unit),
                    )}
                  </Text>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}
      </ScrollView>

      <View
        style={styles.footer}
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
      >
        <Pressable
          style={[styles.search, item === null && styles.disabled]}
          onPress={() => {
            void runSearch();
          }}
          disabled={
            item === null ||
            league === null ||
            state.status === 'searching' ||
            cooldown.seconds > 0 ||
            !validMinimums
          }
        >
          {state.status === 'searching' ||
          (readingRewards &&
            !!league &&
            (estimate?.input !== rewards ||
              estimate.league !== league ||
              !estimate.panel.complete)) ? (
            <ActivityIndicator size="small" color={theme.actionText} />
          ) : (
            <Text style={styles.searchText}>
              {cooldown.seconds > 0
                ? `Ждать ${cooldown.seconds} с`
                : state.status === 'exchange'
                  ? 'Обновить'
                  : 'Найти'}
            </Text>
          )}
        </Pressable>
        {/* Which sellers count, so In Person bait listings can be left out. */}
        <SellersMenu
          status={listingStatus}
          onChange={onListingStatusChange}
          opensUp
          disabled={state.status === 'searching'}
        />
        <View style={{ marginLeft: 'auto', zIndex: 30 }}>
          {state.status !== 'exchange' ? (
            <PriceFilterActions
              filters={filters}
              onChange={editFilters}
              disabled={state.status === 'searching' || !validMinimums}
            />
          ) : null}
        </View>
        <Pressable
          style={[styles.ghost, siteDisabled && styles.disabled]}
          onPress={() => {
            if (gemUrl) void Linking.openURL(gemUrl);
            else if (state.status === 'done' && league !== null) {
              void Linking.openURL(tradeSearchUrl(league, state.queryId, game));
            } else if (state.status === 'exchange') void Linking.openURL(state.quote.url);
          }}
          disabled={siteDisabled}
        >
          <Text style={styles.ghostText}>
            {state.status === 'exchange' ? 'Обмен ↗' : 'Торговля ↗'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    panel: { flex: 1 },
    contentScroller: { flex: 1 },
    content: { flexGrow: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.xxl,
      paddingTop: spacing.xl,
      paddingBottom: spacing.lg,
      gap: spacing.lg,
      position: 'relative',
      overflow: 'hidden',
    },
    bloom: {
      position: 'absolute',
      top: -38,
      right: -26,
      width: 150,
      height: 118,
      borderRadius: 75,
      backgroundColor: 'rgba(207,31,45,0.16)',
    },
    headerText: { flex: 1 },
    itemName: {
      fontFamily: fonts.sans,
      fontSize: 16,
      fontWeight: '600',
      color: palette.primary,
      letterSpacing: -0.2,
      textShadowColor: 'rgba(0,0,0,0.5)',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: 8,
    },
    itemMeta: {
      fontFamily: fonts.sans,
      fontSize: 11.5,
      color: palette.secondary,
      marginTop: 1,
    },
    priceBlock: { alignItems: 'flex-end' },
    price: {
      fontFamily: fonts.mono,
      fontSize: scale.xl,
      fontWeight: '600',
      color: '#ffffff',
      textShadowColor: 'rgba(207,31,45,0.55)',
      textShadowOffset: { width: 0, height: 2 },
      textShadowRadius: 14,
    },
    priceUnit: {
      fontFamily: fonts.sans,
      fontSize: scale.body,
      fontWeight: '400',
      color: palette.muted,
    },
    priceMeta: {
      fontFamily: fonts.mono,
      fontSize: 10.5,
      color: semantic.upText,
      marginTop: 2,
    },
    priceAlt: {
      fontFamily: fonts.mono,
      fontSize: 11,
      color: palette.secondary,
      marginTop: 3,
      textAlign: 'right',
    },
    table: { paddingHorizontal: spacing.xxl, paddingBottom: spacing.lg },
    tableHead: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingBottom: spacing.xs,
      borderBottomWidth: 1,
      borderBottomColor: borders.hairline,
    },
    headCell: {
      fontFamily: fonts.mono,
      fontSize: 9.5,
      letterSpacing: 1.1,
      textTransform: 'uppercase',
      color: palette.faint,
    },
    // Five rows before scrolling. The modifiers share the panel now, so the
    // table gives up a row rather than pushing them off the bottom.
    tableBody: { maxHeight: 5 * 21 },
    // Holds the table open at a steady size while the search runs.
    tablePending: { height: 5 * 21, alignItems: 'center', justifyContent: 'center' },
    tableRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 21,
    },
    colPrice: { width: 76 },
    colIlvl: { width: 34, textAlign: 'right' },
    colAccount: { flex: 1, paddingLeft: spacing.xl },
    colAge: { width: 60, textAlign: 'right' },
    accountCell: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    cell: {
      fontFamily: fonts.sans,
      fontSize: 11.5,
      color: palette.secondary,
      flexShrink: 1,
    },
    cellPrice: { fontFamily: fonts.mono, fontSize: 12, color: palette.primary },
    cellUnit: { color: palette.dim, fontSize: 10.5 },
    cellAge: { fontFamily: fonts.mono, fontSize: 10.5, color: palette.dim },
    presence: { width: 5, height: 5, borderRadius: 3 },
    presenceOnline: { backgroundColor: semantic.up },
    presenceAfk: { backgroundColor: semantic.down },
    presenceOffline: { backgroundColor: palette.disabled },
    divider: { height: 1, backgroundColor: borders.standard },
    body: {},
    rewardLine: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 8,
      gap: 6,
      borderRadius: 6,
    },
    rewardBest: { backgroundColor: '#392817' },
    rewardName: {
      flex: 1,
      color: palette.primary,
      fontFamily: fonts.sans,
      fontSize: scale.ui,
    },
    rewardValue: { color: palette.secondary, fontFamily: fonts.sans, fontSize: scale.ui },
    rewardGold: { color: '#FFD268', fontWeight: '700' },
    mods: { paddingVertical: spacing.xs, paddingHorizontal: spacing.md },
    empty: {
      fontFamily: fonts.sans,
      fontSize: scale.ui,
      color: palette.secondary,
      padding: spacing.h1,
      lineHeight: 19,
    },
    // Compact on purpose: the modifiers share the panel with the listings
    // now, and every point a row spends here is one the prices lose.
    modRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: 2,
      borderRadius: radii.input,
      backgroundColor: surfaces.chip,
      borderWidth: 1,
      borderColor: surfaces.chipBorder,
      marginBottom: 2,
    },
    modHit: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
    checkbox: {
      width: 12,
      height: 12,
      borderRadius: radii.tag,
      borderWidth: 1,
      borderColor: borders.checkbox,
    },
    checkboxOn: { backgroundColor: theme.accent, borderColor: theme.accent },
    modText: {
      flex: 1,
      fontFamily: fonts.sans,
      fontSize: 12,
      color: '#d6cbc4',
    },
    modTextOff: { color: palette.muted },
    propText: { fontFamily: fonts.mono, fontSize: 11.5, letterSpacing: 0.2 },
    input: {
      width: 44,
      borderRadius: radii.input,
      borderWidth: 1,
      borderColor: borders.input,
      backgroundColor: surfaces.sunkenStrong,
      color: palette.primary,
      fontFamily: fonts.mono,
      fontSize: scale.mono,
      paddingHorizontal: spacing.sm,
      paddingVertical: 1,
      textAlign: 'center',
    },
    inputDim: { backgroundColor: surfaces.sunken, borderColor: borders.inputDim },
    error: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: semantic.down,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.sm,
    },
    notice: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: palette.secondary,
      paddingHorizontal: spacing.xl,
      paddingVertical: spacing.sm,
      lineHeight: 16,
    },
    warning: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: theme.accent,
      paddingHorizontal: spacing.xl,
      paddingBottom: spacing.sm,
      lineHeight: 16,
    },
    footer: {
      // Above the scroller, so the sellers menu can open over the listings.
      zIndex: 30,
      flexShrink: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: spacing.md,
      borderTopWidth: 1,
      borderTopColor: borders.hairline,
      backgroundColor: 'rgba(0,0,0,0.24)',
    },
    search: {
      backgroundColor: theme.action,
      borderRadius: radii.field,
      borderWidth: 1,
      borderColor: 'rgba(232,116,128,0.35)',
      paddingHorizontal: 12,
      paddingVertical: 5,
      minWidth: 62,
      alignItems: 'center',
      shadowColor: theme.accent,
      shadowOpacity: 0.45,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 4 },
    },
    searchText: {
      fontFamily: fonts.sans,
      fontSize: scale.bodyTight,
      fontWeight: '600',
      color: theme.actionText,
    },
    ghost: {
      backgroundColor: 'rgba(255,255,255,0.07)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.13)',
      borderRadius: radii.field,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    ghostText: { fontFamily: fonts.sans, fontSize: scale.small, color: '#e2d8d2' },
    disabled: { opacity: 0.45 },
    hint: {
      marginLeft: 'auto',
      fontFamily: fonts.mono,
      fontSize: 10.5,
      color: palette.faint,
    },
  });
}
