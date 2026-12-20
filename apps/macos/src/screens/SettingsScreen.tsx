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
  listingStatusLabel,
  leagueChange,
  listingStatusChange,
  resolveLeagueId,
  selectedLeagueId,
} from '@vaaluation/shared-types';
import type { CopyModifiers, HotkeyAction } from '@vaaluation/shared-types';
import { colors, radii, spacing, typography } from '@vaaluation/ui';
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
    title: 'Price check',
    detail: 'Hover an item and press. The panel closes when you click elsewhere.',
  },
  priceCheckPersistent: {
    title: 'Price check, keep open',
    detail: 'The same, but the panel stays until you close it with Escape or ✕.',
  },
  toggleOverlay: {
    title: 'Show or hide the panel',
    detail: 'Brings the last result back while Path of Exile is in front.',
  },
};

const HOTKEY_ACTIONS = Object.keys(HOTKEY_LABELS) as HotkeyAction[];

const COPY_MODIFIER_OPTIONS: ReadonlyArray<{ value: CopyModifiers; label: string }> = [
  { value: 'control-option', label: '⌃⌥C (default)' },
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
      <Section title="Permissions">
        <Pressable
          style={styles.row}
          accessibilityRole="button"
          accessibilityLabel="Open Accessibility settings"
          onPress={() => openSystemSettings('accessibility')}
        >
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Accessibility ↗</Text>
            <Text style={styles.hint}>
              Opens Device Control and Data Access or Accessibility in Privacy &amp;
              Security. This lets ExileWorth copy the item under your cursor.
            </Text>
          </View>
          <Text
            style={status?.accessibility === 'granted' ? styles.granted : styles.label}
          >
            {status?.accessibility === 'granted' ? 'Granted' : 'Open settings ↗'}
          </Text>
        </Pressable>
        {status !== null && status.accessibility !== 'granted' ? (
          <AccessibilityHelp />
        ) : null}
        <Pressable
          style={styles.row}
          accessibilityRole="button"
          accessibilityLabel="Open Screen & System Audio Recording settings"
          onPress={() => openSystemSettings('screenRecording')}
        >
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Screen &amp; System Audio Recording ↗</Text>
            <Text style={styles.hint}>
              Only needed to read PoE 2 Runeshape rewards. A scan captures one image of
              the game window without audio. Regular price checks work without this
              permission.
            </Text>
          </View>
          <Text
            style={status?.screenRecording === 'granted' ? styles.granted : styles.label}
          >
            {status?.screenRecording === 'granted' ? 'Granted' : 'Open settings ↗'}
          </Text>
        </Pressable>
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Input Monitoring</Text>
            <Text style={styles.hint}>
              Not required — shortcuts use a public macOS API that needs no permission.
            </Text>
          </View>
          <Text style={styles.notRequired}>Not required</Text>
        </View>
      </Section>

      <Section title="Keyboard Shortcuts">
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
                      ? 'Press keys…'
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
                      {recording === action ? 'Listening…' : 'Change'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.smallButton}
                    onPress={() => disable(action)}
                    disabled={settings.hotkeys[action] === null}
                  >
                    <Text style={styles.smallButtonText}>Disable</Text>
                  </Pressable>
                </View>
              </View>
              {error ? <Text style={styles.error}>{error.message}</Text> : null}
            </View>
          );
        })}
        <Text style={styles.hint}>
          Press Change, then hold the keys you want. Every shortcut needs at least one
          modifier (⌃⌥⇧⌘), so a bare letter cannot swallow your typing. Escape leaves the
          shortcut as it was.
        </Text>
      </Section>

      <Section title="Trade Replies">
        <Text style={styles.hint}>
          Sent only when you press the matching button, one message per press.
        </Text>

        <Text style={styles.fieldLabel}>Thanks button</Text>
        <TextInput
          style={styles.textField}
          value={settings.thanksMessage}
          onChangeText={(value) => update({ thanksMessage: value })}
          placeholder="Thanks, have a nice day!"
          placeholderTextColor={colors.textDisabled}
        />

        <Text style={styles.fieldLabel}>Quick replies</Text>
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
              <Text style={styles.smallButtonText}>Remove</Text>
            </Pressable>
          </View>
        ))}
        <Pressable
          style={styles.smallButton}
          onPress={() =>
            update({ quickReplies: [...settings.quickReplies, 'New reply'] })
          }
        >
          <Text style={styles.smallButtonText}>Add reply</Text>
        </Pressable>
      </Section>

      <Section title="Item Copy">
        <Text style={styles.hint}>
          Path of Exile copies the advanced item description on Ctrl + Highlight + C.
          Highlight defaults to Alt (Option on macOS). Change this only if you rebound
          Highlight in the game's options.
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

      <Section title="Game">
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
          Every page follows this choice. Bringing a game to the front selects it
          automatically. Each game remembers its league, sellers and watchlist.
        </Text>
      </Section>

      <Section title={`Sellers · ${gameLabel(settings.game)}`}>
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
          Which listings price checks count. In Person prices can be bait from sellers who
          never answer; Instant Buyout listings can be bought at the price shown.
        </Text>
      </Section>

      <Section title={`League · ${gameLabel(settings.game)}`}>
        {leagues.loading && leagues.leagues.length === 0 ? (
          <Text style={styles.hint}>Loading leagues…</Text>
        ) : leagues.error !== null ? (
          <View>
            <Text style={styles.error}>{leagues.error}</Text>
            <Pressable style={styles.smallButton} onPress={leagues.reload}>
              <Text style={styles.smallButtonText}>Retry</Text>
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
            The trade site is not listing leagues right now, so only the permanent ones
            are shown. A new league appears here once it is listed.
          </Text>
        ) : null}
        <Text style={styles.hint}>
          Leagues load from the trade site, so a new league appears here as soon as GGG
          opens it, with no update needed. Until you pick one, the newest trade league is
          used.
        </Text>
        <Text style={styles.hint}>
          Private leagues are not listed: the trade search only exposes public leagues
          without an account sign-in, which ExileWorth deliberately does not require.
        </Text>
      </Section>

      <Section title="Startup">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Open at login</Text>
            <Text style={styles.hint}>
              Starts ExileWorth at login. Launching PoE 1 or PoE 2 reopens the main window
              if you closed or minimized it.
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
              macOS needs your approval in System Settings → General → Login Items.
            </Text>
            <Pressable style={styles.smallButton} onPress={loginItem.openSystemSettings}>
              <Text style={styles.smallButtonText}>Open System Settings</Text>
            </Pressable>
          </View>
        ) : null}
        {loginItem.error !== null ? (
          <Text style={styles.error}>{loginItem.error}</Text>
        ) : null}
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Start with the game (Steam)</Text>
            <Text style={styles.hint}>
              {steamFeedback ||
                'Copy this option for PoE 1 or PoE 2. Paste it into Steam → Properties → Launch Options for each game. Copy again if you move ExileWorth.'}
            </Text>
          </View>
          <Pressable
            style={styles.smallButton}
            accessibilityLabel="Copy Steam launch option"
            onPress={async () => {
              try {
                await copySteamLaunchOption();
                setSteamFeedback(
                  'Copied. Paste into Steam → Properties → Launch Options for each game. Replace the old ExileWorth command. Copy again if you move the app.',
                );
              } catch (error) {
                setSteamFeedback(
                  error instanceof Error
                    ? error.message
                    : 'Could not copy the Steam launch option.',
                );
              }
            }}
          >
            <Text style={styles.smallButtonText}>Copy launch option</Text>
          </Pressable>
        </View>
      </Section>

      <Section title="Updates">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>
              {updates.status?.updateAvailable
                ? `ExileWorth ${updates.status.latestVersion} is available`
                : `ExileWorth ${updates.status?.currentVersion ?? ''}`}
            </Text>
            <Text style={styles.hint}>
              {updates.status === null
                ? 'Loading…'
                : !updates.status.configured
                  ? 'This build was not made for distribution, so it does not update itself.'
                  : updates.status.checking
                    ? 'Checking for updates…'
                    : [
                        updates.status.updateAvailable
                          ? `You have ${updates.status.currentVersion}.`
                          : updates.status.problem
                            ? `${updates.status.problem} You may not have the latest version.`
                            : 'You have the latest version.',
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
                {updates.status.updateAvailable ? 'Update now' : 'Check now'}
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
            <Text style={styles.link}>
              Download the latest version from the website ↗
            </Text>
          </Pressable>
        ) : null}
        {/* Builds that cannot update (no signing key) show no controls that do nothing. */}
        {updates.status?.configured ? (
          <View style={styles.row}>
            <View style={styles.labelBlock}>
              <Text style={styles.label}>Check for updates automatically</Text>
              <Text style={styles.hint}>
                Looks for a new version when ExileWorth opens and every 15 minutes, and
                shows it here and in the menu bar without interrupting the game. Updates
                are signed and notarized, install in place, and keep your settings.
              </Text>
            </View>
            <Switch
              value={updates.status.automatic}
              onValueChange={updates.setAutomatic}
            />
          </View>
        ) : null}
      </Section>

      <Section title="Privacy">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Count me as an ExileWorth user</Text>
            <Text style={styles.hint}>
              While ExileWorth is open, it sends an anonymous count every ten minutes: a
              random id, Mac, which game and the app version. Nothing else, no IP address
              is kept, and it helps show how many people use the app.
            </Text>
          </View>
          <Switch
            value={settings.shareUsageCount}
            onValueChange={(value) => update({ shareUsageCount: value })}
          />
        </View>
      </Section>

      <Section title="Logging">
        <View style={styles.row}>
          <View style={styles.labelBlock}>
            <Text style={styles.label}>Debug logging</Text>
            <Text style={styles.hint}>
              Includes game items copied by the price-check shortcut in local logs.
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
