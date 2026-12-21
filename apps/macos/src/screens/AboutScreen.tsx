import React from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { colors, spacing, typography } from '@vaaluation/ui';
import { Section } from '../components/Section';

const REPO_URL = 'https://github.com/wild-butterfly/ExileWorth';

export function AboutScreen() {
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.appName}>ExileWorth RU</Text>
      <Text style={styles.tagline}>
        Русская версия для проверки цен в Path of Exile 2 на macOS.
      </Text>

      <Section title="Проект">
        <Text style={styles.body}>
          ExileWorth — бесплатное приложение с открытым кодом под лицензией MIT. Это
          независимая русская сборка без автоматического обновления из исходного проекта.
        </Text>
        <Pressable onPress={() => Linking.openURL(REPO_URL)}>
          <Text style={styles.link}>{REPO_URL}</Text>
        </Pressable>
      </Section>

      <Section title="Об авторах">
        <Text style={styles.body}>Исходный проект создан сообществом Path of Exile.</Text>
        <Text style={[styles.body, styles.spacer]}>
          Приложение не связано с Grinding Gear Games и не имеет официальной поддержки
          компании.
        </Text>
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
  appName: {
    color: colors.textPrimary,
    fontSize: typography.sizeHeading,
    fontWeight: '700',
  },
  tagline: {
    color: colors.textSecondary,
    fontSize: typography.sizeBody,
    marginTop: spacing.xs,
    marginBottom: spacing.xl,
  },
  body: {
    color: colors.textPrimary,
    fontSize: typography.sizeBody,
    lineHeight: 19,
  },
  spacer: {
    marginTop: spacing.md,
  },
  link: {
    color: colors.goldBright,
    fontSize: typography.sizeBody,
    marginTop: spacing.md,
  },
});
