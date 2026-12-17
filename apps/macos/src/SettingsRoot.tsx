import { useWatchRefresh } from './hooks/useWatchRefresh';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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
import type { AppRoute } from './native/VLEvents';
import { isAppRoute, onItemCopied, onNavigate } from './native/VLEvents';
import { formatCombo } from './state/formatCombo';
import { SettingsProvider, useSettings } from './state/SettingsContext';
import { usePermissions } from './hooks/usePermissions';
import { useLoginItem } from './hooks/useLoginItem';
import { useUpdates } from './hooks/useUpdates';
import { UpdateBanner } from './components/UpdateBanner';
import { AccessibilityRestart } from './components/AccessibilityHelp';
import { Mark } from './components/Mark';
import { requestAccessibility } from './native/VLPermissions';
import { AboutScreen } from './screens/AboutScreen';
import { LogsScreen } from './screens/LogsScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { PriceCheckScreen } from './screens/PriceCheckScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { TradeScreen } from './screens/TradeScreen';
import { CurrencyScreen } from './screens/CurrencyScreen';
import { HistoryScreen } from './screens/HistoryScreen';
import { ReleaseCard, WhatsNew, useReleaseNews } from './screens/WhatsNew';
import { HomeScreen } from './screens/HomeScreen';
import type { WatchItem } from './state/home';

interface NavItem {
  readonly route: AppRoute;
  readonly label: string;
  readonly glyph: string;
  readonly key: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { route: 'home', label: 'Home', glyph: '⌂', key: '⌘0' },
  { route: 'price-check', label: 'Price Check', glyph: '◈', key: '⌘1' },
  { route: 'trade', label: 'Trades', glyph: '⇄', key: '⌘2' },
  { route: 'currency', label: 'Currency', glyph: '◆', key: '⌘3' },
  { route: 'news', label: 'What’s New', glyph: '✧', key: '' },
  { route: 'settings', label: 'Settings', glyph: '⚙', key: '⌘4' },
];

function Shell({ initialRoute }: { initialRoute: AppRoute }) {
  const theme = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const news = useReleaseNews();
  const [route, setRoute] = useState<AppRoute>(initialRoute);
  const { settings, loaded, update } = useSettings();
  const loginItem = useLoginItem();
  const setWatchLeague = useWatchRefresh();
  const updates = useUpdates();
  const { status } = usePermissions();

  const [draft, setDraft] = useState<WatchItem>();
  const [copy, setCopy] = useState<{ text: string; game: typeof settings.game | null }>();
  useEffect(() => onNavigate(setRoute), []);
  useEffect(() => {
    if (route === 'news') news.read();
    if (route !== 'home') setDraft(undefined);
  }, [route]);
  useEffect(
    () =>
      onItemCopied(({ text, game }) => {
        setCopy({ text, game });
        setRoute('price-check');
      }),
    [],
  );

  if (!loaded) {
    return <View style={styles.root} />;
  }

  if (route === 'onboarding' || !settings.onboardingCompleted) {
    return (
      <View style={styles.root}>
        <OnboardingScreen onDone={() => setRoute('home')} />
      </View>
    );
  }

  const armed = status?.accessibility === 'granted';

  return (
    <View style={styles.root}>
      <View style={styles.rail}>
        <View style={styles.brandRow}>
          <Mark size={28} on={surfaces.rail} />
          <View>
            <Text style={styles.brand}>ExileWorth</Text>
            <Text style={styles.brandSub}>
              {updates.status?.updateAvailable ? 'UPDATE READY' : 'PRICE CHECK'}
            </Text>
          </View>
        </View>

        <ScrollView style={styles.nav}>
          {NAV_ITEMS.map((item) => {
            const active = item.route === route;
            return (
              <Pressable
                key={item.route}
                style={[styles.navItem, active && styles.navItemActive]}
                onPress={() => setRoute(item.route)}
              >
                <Text style={[styles.glyph, active && styles.glyphActive]}>
                  {item.glyph}
                </Text>
                <Text style={[styles.navLabel, active && styles.navLabelActive]}>
                  {item.label}
                </Text>
                {item.route === 'news' && news.unread ? (
                  <Text style={styles.newBadge}>NEW</Text>
                ) : null}
                {item.key !== '' ? (
                  <Text style={[styles.navKey, active && styles.navKeyActive]}>
                    {item.key}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* The sidebar is always in view, so an update is visible from every page. */}
        {updates.status?.updateAvailable ? (
          <Pressable
            style={styles.updateCard}
            onPress={updates.install}
            accessibilityRole="button"
            accessibilityLabel={`Update to ExileWorth ${updates.status.latestVersion}`}
            testID="sidebar-update"
          >
            <Text style={styles.updateTitle}>↓ Update available</Text>
            <Text style={styles.updateMeta}>
              {`${updates.status.currentVersion} → ${updates.status.latestVersion} · click to install`}
            </Text>
          </Pressable>
        ) : null}

        <View style={[styles.statusCard, !armed && styles.statusCardOff]}>
          <Pressable
            disabled={status?.accessibility !== 'denied'}
            accessibilityRole={armed ? undefined : 'button'}
            onPress={() => {
              if (armed) return;
              requestAccessibility().catch(() => {});
            }}
          >
            <View style={styles.statusHead}>
              <View style={[styles.dot, !armed && styles.dotOff]} />
              <Text style={[styles.statusTitle, !armed && styles.statusTitleOff]}>
                {!status
                  ? 'Checking access…'
                  : armed
                    ? 'Overlay armed'
                    : 'Permission needed'}
              </Text>
            </View>
            {status && (
              <Text style={styles.statusMeta}>
                {armed
                  ? settings.hotkeys.priceCheck
                    ? `${formatCombo(settings.hotkeys.priceCheck)} on hover · chat log watched`
                    : 'Price shortcut disabled'
                  : 'Allow Accessibility…'}
              </Text>
            )}
          </Pressable>
          {status?.accessibility === 'denied' && <AccessibilityRestart />}
        </View>
      </View>

      <View style={styles.main}>
        <UpdateBanner status={updates.status} onUpdate={updates.install} />
        {/* Asked once: ExileWorth cannot start itself when the game opens, so
            starting at login is how the shortcut is always ready. */}
        {!settings.startupPromptAnswered &&
        loginItem.status !== null &&
        loginItem.status !== 'enabled' ? (
          <View style={styles.startupBanner}>
            <View style={styles.startupText}>
              <Text style={styles.startupTitle}>Open ExileWorth when you log in?</Text>
              <Text style={styles.startupHint}>
                It waits in the menu bar, so the price-check shortcut is ready whenever
                Path of Exile is in front. Change this any time in Settings.
              </Text>
            </View>
            <Pressable
              style={styles.startupPrimary}
              onPress={() => {
                void loginItem.set(true);
                update({ startupPromptAnswered: true });
              }}
            >
              <Text style={styles.startupPrimaryText}>Turn on</Text>
            </Pressable>
            <Pressable
              style={styles.startupSecondary}
              onPress={() => update({ startupPromptAnswered: true })}
            >
              <Text style={styles.startupSecondaryText}>Not now</Text>
            </Pressable>
          </View>
        ) : null}
        {route === 'home' ? (
          <HomeScreen
            announcement={
              news.preview ? (
                <ReleaseCard open={() => setRoute('news')} dismiss={news.dismiss} />
              ) : null
            }
            onLeague={setWatchLeague}
            draft={draft}
            onDismiss={() => setDraft(undefined)}
            onPrice={() => setRoute('price-check')}
          />
        ) : null}
        {route === 'price-check' ? (
          <PriceCheckScreen
            initialCopy={copy}
            onWatch={(item) => {
              setDraft(item);
              setRoute('home');
            }}
          />
        ) : null}
        {route === 'trade' ? <TradeScreen onHistory={() => setRoute('history')} /> : null}
        {route === 'currency' ? <CurrencyScreen /> : null}
        {route === 'news' ? <WhatsNew hotkeys={settings.hotkeys} /> : null}
        {route === 'history' ? <HistoryScreen /> : null}
        {route === 'settings' ? <SettingsScreen /> : null}
        {route === 'logs' ? <LogsScreen /> : null}
        {route === 'about' ? <AboutScreen /> : null}
      </View>
    </View>
  );
}

function ThemedShell({ initialRoute }: { initialRoute: AppRoute }) {
  const { settings } = useSettings();
  return (
    <ThemeProvider name={settings.theme}>
      <Shell initialRoute={initialRoute} />
    </ThemeProvider>
  );
}

export function SettingsRoot(props: { initialRoute?: string }) {
  const initialRoute: AppRoute = isAppRoute(props.initialRoute)
    ? props.initialRoute
    : 'home';
  return (
    <SettingsProvider>
      <ThemedShell initialRoute={initialRoute} />
    </SettingsProvider>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // Tint over the window's vibrancy rather than a solid fill.
    root: { flex: 1, flexDirection: 'row', backgroundColor: surfaces.glassWindow },
    rail: {
      width: 214,
      backgroundColor: surfaces.rail,
      borderRightWidth: 1,
      borderRightColor: borders.subtle,
      paddingTop: spacing.h5,
    },
    brandRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      paddingHorizontal: spacing.h1,
      paddingBottom: spacing.h2,
    },
    mark: {
      width: 26,
      height: 26,
      borderRadius: radii.button,
      backgroundColor: theme.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    markText: {
      fontFamily: fonts.mono,
      fontSize: scale.ui,
      fontWeight: '700',
      color: theme.window,
    },
    brand: {
      fontFamily: fonts.sans,
      fontSize: 14.5,
      fontWeight: '600',
      color: palette.primary,
      letterSpacing: -0.2,
    },
    brandSub: {
      fontFamily: fonts.mono,
      fontSize: 9,
      letterSpacing: 1.4,
      color: palette.dim,
      marginTop: 1,
    },
    nav: { flexGrow: 1, paddingHorizontal: spacing.md },
    navItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.lg,
      paddingHorizontal: spacing.xl,
      paddingVertical: 9,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: 'transparent',
      marginBottom: 3,
    },
    navItemActive: {
      backgroundColor: alpha(theme.accent, 0.28),
      borderLeftColor: 'transparent',
      borderWidth: 1,
      borderColor: 'rgba(207,31,45,0.4)',
      shadowColor: theme.accent,
      shadowOpacity: 0.3,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 3 },
    },
    glyph: {
      fontFamily: fonts.mono,
      fontSize: scale.caption,
      color: palette.faint,
      width: 14,
    },
    glyphActive: { color: '#ffc2c8' },
    navLabel: {
      flex: 1,
      fontFamily: fonts.sans,
      fontSize: scale.ui,
      color: '#a4a6ad',
    },
    navLabelActive: { color: '#ffffff', fontWeight: '600' },
    newBadge: {
      fontSize: 9,
      fontWeight: '700',
      color: '#ffbdc3',
      backgroundColor: '#601828',
      borderRadius: 4,
      padding: 3,
    },
    navKey: { fontFamily: fonts.mono, fontSize: scale.label, color: palette.faint },
    navKeyActive: { color: '#ffc2c8' },
    statusCard: {
      margin: spacing.xl,
      padding: spacing.xl,
      borderRadius: radii.card,
      backgroundColor: alpha(theme.accent, 0.16),
      borderWidth: 1,
      borderColor: alpha(theme.accent, 0.32),
    },
    updateCard: {
      marginHorizontal: spacing.xl,
      marginBottom: -spacing.md,
      padding: spacing.xl,
      borderRadius: radii.card,
      backgroundColor: theme.action,
    },
    updateTitle: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      fontWeight: '700',
      color: theme.actionText,
    },
    updateMeta: {
      fontFamily: fonts.mono,
      fontSize: scale.label,
      color: theme.actionText,
      opacity: 0.85,
      marginTop: 3,
    },
    statusCardOff: {
      backgroundColor: alpha(theme.accent, 0.07),
      borderColor: alpha(theme.accent, 0.18),
    },
    statusHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    dot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: '#cf1f2d',
      shadowColor: '#cf1f2d',
      shadowOpacity: 0.8,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 0 },
    },
    dotOff: { backgroundColor: theme.accent },
    statusTitle: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      fontWeight: '600',
      color: palette.primary,
    },
    statusTitleOff: { color: palette.primary },
    statusMeta: {
      fontFamily: fonts.mono,
      fontSize: scale.label,
      color: palette.muted,
      marginTop: 3,
    },
    main: { flex: 1, backgroundColor: 'rgba(14,11,13,0.94)' },
    startupBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      margin: spacing.xl,
      marginBottom: 0,
      padding: spacing.xl,
      borderRadius: radii.card,
      backgroundColor: alpha(theme.accent, 0.14),
      borderWidth: 1,
      borderColor: alpha(theme.accent, 0.32),
    },
    startupText: { flex: 1 },
    startupTitle: {
      fontFamily: fonts.sans,
      fontSize: scale.ui,
      fontWeight: '600',
      color: palette.primary,
    },
    startupHint: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: palette.secondary,
      marginTop: 2,
    },
    startupPrimary: {
      backgroundColor: theme.action,
      borderRadius: radii.field,
      paddingHorizontal: spacing.xl,
      paddingVertical: 5,
    },
    startupPrimaryText: {
      fontFamily: fonts.sans,
      fontSize: scale.small,
      fontWeight: '600',
      color: theme.actionText,
    },
    startupSecondary: {
      borderRadius: radii.field,
      borderWidth: 1,
      borderColor: borders.strong,
      paddingHorizontal: spacing.xl,
      paddingVertical: 5,
    },
    startupSecondaryText: {
      fontFamily: fonts.sans,
      fontSize: scale.small,
      color: palette.body,
    },
  });
}
