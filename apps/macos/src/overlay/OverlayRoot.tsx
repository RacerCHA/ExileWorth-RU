import Svg, { Path } from 'react-native-svg';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GAMES,
  effectiveListingStatus,
  gameLabel,
  listingStatusChange,
  resolveLeagueId,
  selectedLeagueId,
} from '@vaaluation/shared-types';
import { useLeagues } from '../hooks/useLeagues';
import { useUpdates } from '../hooks/useUpdates';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ThemeProvider,
  alpha,
  borders,
  fonts,
  radii,
  spacing,
  surfaces,
  text as palette,
  type as scale,
  useTheme,
} from '@vaaluation/ui';
import type { Theme } from '@vaaluation/ui';
import { SettingsProvider, useSettings } from '../state/SettingsContext';
import { useTradeRequests } from '../hooks/useTradeRequests';
import { onItemCopied, onShowTrades, onOverlayPin } from '../native/VLEvents';
import { consumePendingShowTrades } from '../native/VLTrade';
import {
  beginOverlayDrag,
  positionOverlayForTrades,
  hideOverlay,
  setOverlayContentHeight,
  setOverlayPinned,
} from '../native/VLOverlay';
import { Mark } from '../components/Mark';
import { PriceCheckOverlay } from './PriceCheckOverlay';
import { TradeOverlay } from './TradeOverlay';

type Tab = 'price' | 'trades';

function Shell() {
  const theme = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const { settings, update } = useSettings();
  const { leagues, error: leagueError } = useLeagues(settings.game);
  const league = resolveLeagueId(leagues, selectedLeagueId(settings));
  const [tab, setTab] = useState<Tab>('price');
  const [seenCount, setSeenCount] = useState(0);
  /**
   * Whether clicks elsewhere leave the panel alone. The footer used to
   * advertise "⌥ pin" while nothing listened for the key, so this is a
   * control the user can actually press.
   */
  const [pinned, setPinned] = useState(false);
  useEffect(() => onOverlayPin(setPinned), []);

  const trades = useTradeRequests(
    settings.tradeWhispersEnabled,
    settings.game,
    league ?? selectedLeagueId(settings),
  );
  useEffect(() => setSeenCount(0), [settings.game, league]);

  // A price check always brings the price tab forward — that is what the
  // shortcut was pressed for. An item copied from the other game's client
  // switches games (native code does too; this covers a missed broadcast).
  const gameRef = useRef(settings.game);
  gameRef.current = settings.game;
  useEffect(
    () =>
      onItemCopied(({ game: copiedFrom }) => {
        setTab('price');
        if (copiedFrom !== null && copiedFrom !== gameRef.current) {
          update({ game: copiedFrom });
        }
      }),
    [update],
  );
  // A buy request opens straight onto the trade panel. The latch covers the
  // case where the overlay was created by that very whisper and so was not
  // yet listening when the signal fired.
  useEffect(() => onShowTrades(() => setTab('trades')), []);
  useEffect(() => {
    consumePendingShowTrades()
      .then((pending) => {
        if (pending) setTab('trades');
      })
      .catch(() => {});
  }, []);

  // Clear the badge once the user has actually looked at the list.
  useEffect(() => {
    if (tab === 'trades') setSeenCount(trades.requests.length);
  }, [tab, trades.requests.length]);

  const unread = Math.max(0, trades.requests.length - seenCount);

  // The only chrome the shell itself draws is the tab strip, and it is
  // measured rather than assumed: a hand-written total went stale every time
  // a padding changed, most recently leaving the footer buttons clipped in
  // half. Each tab reports its own full height, footer included.
  const [stripHeight, setStripHeight] = useState(36);
  // Players live in this panel, not the main window, so a new version is
  // announced here too: bug fixes reach them the same day.
  const updates = useUpdates();
  const [laterVersion, setLaterVersion] = useState<string | null>(null);
  const showUpdate =
    updates.status?.updateAvailable === true &&
    updates.status.latestVersion !== laterVersion;
  const [noticeHeight, setNoticeHeight] = useState(0);
  const lastContentHeight = useRef(0);
  const shownNoticeHeight = showUpdate ? noticeHeight : 0;
  const reportHeight = (contentHeight: number) => {
    lastContentHeight.current = contentHeight;
    setOverlayContentHeight(contentHeight + stripHeight + shownNoticeHeight);
  };
  useEffect(() => {
    if (lastContentHeight.current > 0) {
      setOverlayContentHeight(
        lastContentHeight.current + stripHeight + shownNoticeHeight,
      );
    }
  }, [stripHeight, shownNoticeHeight]);

  return (
    <View style={styles.root}>
      {/* The strip doubles as the panel's title bar. Using the bubbling
          responder rather than the capturing one lets the pills and the close
          control claim their own presses first, so only the empty chrome
          between them starts a drag. */}
      <View
        style={styles.tabStrip}
        onLayout={(event) => setStripHeight(event.nativeEvent.layout.height)}
        onStartShouldSetResponder={() => true}
        onResponderGrant={beginOverlayDrag}
      >
        <View style={styles.controls}>
          <Mark size={19} on="#120c0e" />
          <Pressable
            style={[styles.pill, tab === 'price' && styles.pillActive]}
            onPress={() => {
              if (tab !== 'price') positionOverlayForTrades(false);
              setTab('price');
            }}
          >
            <Text style={[styles.pillText, tab === 'price' && styles.pillTextActive]}>
              Цена
            </Text>
          </Pressable>
          <Pressable
            style={[styles.pill, tab === 'trades' && styles.pillActive]}
            onPress={() => {
              if (tab !== 'trades') positionOverlayForTrades(true);
              setTab('trades');
            }}
          >
            <Text style={[styles.pillText, tab === 'trades' && styles.pillTextActive]}>
              Сделки
            </Text>
            {unread > 0 ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
              </View>
            ) : null}
          </Pressable>
          {/* Which game is priced, always in view: a copy from the other
            game's client switches it too. */}
          <View style={styles.games}>
            {GAMES.map((entry) => {
              const selected = entry === settings.game;
              return (
                <Pressable
                  key={entry}
                  style={[styles.game, selected && styles.gameOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={gameLabel(entry)}
                  onPress={() => {
                    if (!selected) update({ game: entry });
                  }}
                >
                  <Text style={[styles.gameText, selected && styles.gameTextOn]}>
                    {entry === 'poe2' ? 'PoE 2' : 'PoE 1'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="overlay-pin"
            accessibilityRole="button"
            accessibilityLabel={pinned ? 'Открепить окно' : 'Закрепить окно'}
            accessibilityState={{ selected: pinned }}
            style={[styles.close, styles.pin, pinned && styles.pinOn]}
            onPress={() => {
              const next = !pinned;
              setPinned(next);
              setOverlayPinned(next);
            }}
          >
            <Svg width={15} height={15} viewBox="0 0 24 24" pointerEvents="none">
              <Path
                d="M7 3H17L16 5V10L19 13V15H5V13L8 10V5Z M12 15V22"
                transform={pinned ? 'rotate(0 12 12)' : 'rotate(35 12 12)'}
                fill={pinned ? '#ffdde1' : 'none'}
                stroke={pinned ? '#ffdde1' : '#d6c9c4'}
                strokeWidth={1.8}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </Svg>
          </Pressable>
          <Pressable style={styles.close} onPress={hideOverlay}>
            <Text style={styles.closeText}>✕</Text>
          </Pressable>
        </View>
        {/* Keep the league inside the measured strip, clear of the controls. */}
        <Text testID="overlay-league" style={styles.league}>
          {league ?? '—'}
        </Text>
      </View>

      {showUpdate && updates.status ? (
        <View
          style={styles.update}
          onLayout={(event) => setNoticeHeight(event.nativeEvent.layout.height)}
          accessibilityRole="alert"
        >
          <Text style={styles.updateText} numberOfLines={1}>
            {`ExileWorth ${updates.status.latestVersion} · доступны исправления`}
          </Text>
          <Pressable
            style={styles.updateButton}
            onPress={updates.install}
            accessibilityRole="button"
            testID="overlay-update-now"
          >
            <Text style={styles.updateButtonText}>Обновить</Text>
          </Pressable>
          <Pressable
            onPress={() => setLaterVersion(updates.status?.latestVersion ?? null)}
            accessibilityRole="button"
            accessibilityLabel="Напомнить позже"
            testID="overlay-update-later"
          >
            <Text style={styles.updateLater}>Позже</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.body}>
        {tab === 'price' ? (
          <PriceCheckOverlay
            onContentHeight={reportHeight}
            league={league}
            game={settings.game}
            listingStatus={effectiveListingStatus(settings)}
            onListingStatusChange={(status) =>
              update(listingStatusChange(settings.game, status))
            }
            leagueError={leagueError}
          />
        ) : (
          <TradeOverlay
            requests={trades.requests}
            enabled={settings.tradeWhispersEnabled}
            error={trades.error}
            quickReplies={settings.quickReplies}
            thanksMessage={settings.thanksMessage}
            onEnable={() => update({ tradeWhispersEnabled: true })}
            onDone={trades.markDone}
            onContentHeight={reportHeight}
          />
        )}
      </View>
    </View>
  );
}

function ThemedShell() {
  const { settings } = useSettings();
  return (
    <ThemeProvider name={settings.theme}>
      <Shell />
    </ThemeProvider>
  );
}

/**
 * Root of the in-game overlay. The panel itself provides the blur, gradient
 * and rounded border, so this view stays transparent.
 */
export function OverlayRoot() {
  return (
    <SettingsProvider>
      <ThemedShell />
    </SettingsProvider>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Tint over the native blur; the window itself supplies the blur.
    root: { flex: 1, backgroundColor: surfaces.glassOverlay },
    controls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    tabStrip: {
      gap: 4,
      paddingHorizontal: spacing.xl,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: borders.hairline,
      // Header sheen, and the top rim light that reads as glass.
      backgroundColor: 'rgba(255,255,255,0.06)',
      borderTopWidth: 1,
      borderTopColor: borders.rimLight,
    },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      borderRadius: radii.keycap,
      paddingHorizontal: spacing.md,
      paddingVertical: 3,
    },
    pillActive: {
      backgroundColor: alpha(theme.accent, 0.3),
      borderWidth: 1,
      borderColor: 'rgba(207,31,45,0.4)',
      shadowColor: theme.accent,
      shadowOpacity: 0.3,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
    },
    pillText: {
      fontFamily: fonts.sans,
      fontSize: scale.ui,
      fontWeight: '600',
      color: palette.muted,
    },
    pillTextActive: { color: '#ffdde1' },
    badge: {
      minWidth: 15,
      height: 15,
      borderRadius: 8,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.9)',
    },
    badgeText: {
      fontFamily: fonts.mono,
      fontSize: 10,
      fontWeight: '700',
      color: '#78060f',
    },
    close: {
      width: 20,
      height: 20,
      borderRadius: radii.keycap,
      alignItems: 'center',
      justifyContent: 'center',
    },
    closeText: {
      fontFamily: fonts.mono,
      fontSize: scale.caption,
      color: palette.muted,
    },
    pin: {
      width: 26,
      height: 24,
      marginHorizontal: 3,
      borderWidth: 1,
      borderColor: borders.hairline,
    },
    pinOn: { backgroundColor: alpha(theme.accent, 0.3) },
    games: {
      marginLeft: 'auto',
      flexDirection: 'row',
      borderRadius: radii.keycap,
      borderWidth: 1,
      borderColor: borders.hairline,
      overflow: 'hidden',
    },
    game: { paddingHorizontal: 6, paddingVertical: 2 },
    gameOn: { backgroundColor: alpha(theme.accent, 0.3) },
    gameText: {
      fontFamily: fonts.mono,
      fontSize: scale.tiny,
      color: palette.muted,
    },
    gameTextOn: { color: '#ffdde1' },
    league: {
      fontFamily: fonts.mono,
      fontSize: scale.caption,
      color: palette.muted,
      textAlign: 'center',
    },
    body: { flex: 1 },
    update: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.xl,
      paddingVertical: 5,
      backgroundColor: alpha(theme.accent, 0.22),
      borderBottomWidth: 1,
      borderBottomColor: borders.hairline,
    },
    updateText: {
      flex: 1,
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      fontWeight: '600',
      color: '#ffdde1',
    },
    updateButton: {
      borderRadius: radii.keycap,
      paddingHorizontal: spacing.md,
      paddingVertical: 2,
      backgroundColor: theme.accent,
    },
    updateButtonText: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      fontWeight: '700',
      color: '#fff',
    },
    updateLater: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: palette.muted,
    },
  });
}
