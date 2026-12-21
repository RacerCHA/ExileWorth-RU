import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  alpha,
  borders,
  fonts,
  radii,
  spacing,
  text as palette,
  type as scale,
  useTheme,
} from '@vaaluation/ui';
import type { Theme } from '@vaaluation/ui';
import type { UpdateStatus } from '../native/VLUpdates';

/**
 * Shown above every page while a newer version is available. "Update now"
 * opens Sparkle's window with what is new and an Install button; Sparkle then
 * downloads, verifies, replaces the app and relaunches it.
 */
export function UpdateBanner({
  status,
  onUpdate,
}: {
  status: UpdateStatus | null;
  onUpdate: () => void;
}) {
  const theme = useTheme();
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!status?.updateAvailable || status.latestVersion === dismissed) return null;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <View style={styles.text}>
        <Text
          style={styles.title}
        >{`Доступна версия ExileWorth ${status.latestVersion}`}</Text>
        <Text style={styles.hint}>
          {`У вас версия ${status.currentVersion}. Обновите приложение, чтобы получить последние исправления. ` +
            'После установки приложение откроется снова. Настройки сохранятся.'}
        </Text>
      </View>
      <Pressable
        style={styles.primary}
        onPress={onUpdate}
        accessibilityRole="button"
        testID="update-now"
      >
        <Text style={styles.primaryText}>Обновить</Text>
      </Pressable>
      <Pressable
        style={styles.secondary}
        onPress={() => setDismissed(status.latestVersion)}
        accessibilityRole="button"
        testID="update-later"
      >
        <Text style={styles.secondaryText}>Позже</Text>
      </Pressable>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    banner: {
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
    text: { flex: 1 },
    title: {
      fontFamily: fonts.sans,
      fontSize: scale.ui,
      fontWeight: '600',
      color: palette.primary,
    },
    hint: {
      fontFamily: fonts.sans,
      fontSize: scale.caption,
      color: palette.secondary,
      marginTop: 2,
    },
    primary: {
      backgroundColor: theme.action,
      borderRadius: radii.field,
      paddingHorizontal: spacing.xl,
      paddingVertical: 5,
    },
    primaryText: {
      fontFamily: fonts.sans,
      fontSize: scale.small,
      fontWeight: '600',
      color: theme.actionText,
    },
    secondary: {
      borderRadius: radii.field,
      borderWidth: 1,
      borderColor: borders.strong,
      paddingHorizontal: spacing.xl,
      paddingVertical: 5,
    },
    secondaryText: {
      fontFamily: fonts.sans,
      fontSize: scale.small,
      color: palette.body,
    },
  });
}
