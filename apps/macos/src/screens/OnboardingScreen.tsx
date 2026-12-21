import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@vaaluation/ui';
import { useSettings } from '../state/SettingsContext';
import { usePermissions } from '../hooks/usePermissions';
import { AccessibilityHelp } from '../components/AccessibilityHelp';

export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const { update } = useSettings();
  const { status, refresh } = usePermissions();

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Добро пожаловать в ExileWorth RU</Text>
      <View style={styles.step}>
        <Text style={styles.stepTitle}>Универсальный доступ</Text>
        {status === null ? (
          <Text style={styles.stepBody}>Проверка доступа…</Text>
        ) : status.accessibility === 'granted' ? (
          <Text style={styles.grantedText}>
            Доступ разрешён. ExileWorth может копировать описание предмета из игры.
          </Text>
        ) : (
          <View>
            <Text style={styles.stepBody}>
              Разрешите ExileWorth копировать описание предмета при нажатии сочетания для
              проверки цены.
            </Text>
            <AccessibilityHelp />
            <Pressable style={styles.secondaryButton} onPress={refresh}>
              <Text style={styles.secondaryButtonText}>Проверить доступ ещё раз</Text>
            </Pressable>
          </View>
        )}
      </View>

      <Text style={styles.stepBody}>
        Наведите курсор на предмет в Path of Exile 2 и нажмите Control + E. Для ручной
        проверки вставьте русское или английское описание предмета в разделе «Оценка».
      </Text>

      <Pressable
        style={styles.button}
        onPress={() => {
          update({ onboardingCompleted: true });
          onDone();
        }}
      >
        <Text style={styles.buttonText}>
          {status?.accessibility === 'granted'
            ? 'Начать'
            : 'Продолжить без горячих клавиш'}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.xl,
    maxWidth: 560,
    alignSelf: 'center',
  },
  heading: {
    color: colors.textPrimary,
    fontSize: typography.sizeHeading,
    fontWeight: '700',
    marginBottom: spacing.xl,
  },
  step: {
    marginBottom: spacing.lg,
    backgroundColor: colors.charcoal,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    padding: spacing.lg,
  },
  stepTitle: {
    color: colors.textSecondary,
    fontSize: typography.sizeTitle,
    fontWeight: '600',
    marginBottom: spacing.xs,
  },
  stepBody: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    lineHeight: 19,
  },
  grantedText: {
    color: colors.success,
    fontSize: typography.sizeBody,
  },
  secondaryButton: {
    marginTop: spacing.md,
    alignSelf: 'flex-start',
    backgroundColor: colors.obsidian,
    borderColor: colors.gold,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  secondaryButtonText: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
  },
  button: {
    marginTop: spacing.md,
    backgroundColor: colors.vaalRed,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  buttonText: {
    color: colors.textPrimary,
    fontSize: typography.sizeTitle,
    fontWeight: '600',
  },
});
