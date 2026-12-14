import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, glass, radii, spacing, typography } from '@vaaluation/ui';
import {
  openSystemSettings,
  requestAccessibility,
  resetAccessibility,
  restartApp,
} from '../native/VLPermissions';

export function AccessibilityRestart() {
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  return (
    <View style={styles.box}>
      <Text style={styles.body}>
        {failed
          ? 'Couldn’t restart. Quit ExileWorth with ⌘Q and reopen it.'
          : 'Already enabled Accessibility? Restart ExileWorth if this warning stays.'}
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
        <Text style={styles.buttonText}>
          {pending ? 'Restarting…' : 'Restart ExileWorth'}
        </Text>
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
        Click Allow Access, then switch on ExileWorth in System Settings → Privacy &amp;
        Security → Accessibility.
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
          <Text style={[styles.buttonText, styles.primaryText]}>Allow Access…</Text>
        </Pressable>
        <Pressable
          style={styles.button}
          onPress={() => {
            resetAccessibility().catch(() => {});
          }}
          accessibilityRole="button"
          testID="accessibility-reset"
        >
          <Text style={styles.buttonText}>Reset Permission</Text>
        </Pressable>
        <Pressable
          style={styles.button}
          onPress={() => openSystemSettings('accessibility')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Open System Settings</Text>
        </Pressable>
      </View>
      <AccessibilityRestart />
      <Text style={styles.body}>
        Still blocked after restarting? macOS may have saved access for an older copy.
        Choose Reset Permission and allow ExileWorth again.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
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
