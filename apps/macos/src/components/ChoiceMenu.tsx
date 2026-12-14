import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, typography } from '@vaaluation/ui';

export interface Choice {
  readonly id: string;
  readonly label: string;
}

/**
 * A small dropdown: a button showing the current choice that opens a list.
 * Used for which sellers a price check counts and which league it uses, on
 * the Price Check page and in the in-game overlay.
 */
export function ChoiceMenu({
  name,
  label,
  choices,
  selected,
  onChange,
  note,
  opensUp = false,
  disabled = false,
  size = 'chip',
  alignRight = false,
  menuMinWidth = 220,
}: {
  /** What is being chosen, for VoiceOver ("Sellers", "Trade league"). */
  name: string;
  /** The button text: the current choice, short. */
  label: string;
  choices: readonly Choice[];
  selected: string | null;
  onChange: (id: string) => void;
  /** Shown under the list, e.g. why only some choices exist. */
  note?: string | null;
  /** Open above the button, for a control at the bottom of a panel. */
  opensUp?: boolean;
  disabled?: boolean;
  /** "page" matches the Price Check page's buttons; "chip" is the compact overlay size. */
  size?: 'chip' | 'page';
  /** Line the list up with the button's right edge, for a control near the window's edge. */
  alignRight?: boolean;
  menuMinWidth?: number;
}) {
  const [open, setOpen] = useState(false);
  const off = disabled || choices.length === 0;

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}: ${label}. Change`}
        accessibilityState={{ expanded: open, disabled: off }}
        disabled={off}
        style={[styles.button, size === 'page' && styles.pageButton, off && styles.off]}
        onPress={() => setOpen((value) => !value)}
      >
        <Text style={[styles.text, size === 'page' && styles.pageText]} numberOfLines={1}>
          {label} ▾
        </Text>
      </Pressable>
      {open && !off ? (
        <View
          style={[
            styles.menu,
            { minWidth: menuMinWidth },
            opensUp ? styles.up : size === 'page' ? styles.pageDown : styles.down,
            alignRight && styles.alignRight,
          ]}
          accessibilityRole="menu"
        >
          {choices.map((choice) => {
            const active = choice.id === selected;
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="menuitem"
                accessibilityLabel={choice.label}
                accessibilityState={{ selected: active }}
                style={[styles.option, active && styles.optionActive]}
                onPress={() => {
                  setOpen(false);
                  if (!active) onChange(choice.id);
                }}
              >
                <Text style={styles.text}>
                  {active ? '✓  ' : '    '}
                  {choice.label}
                </Text>
              </Pressable>
            );
          })}
          {note ? <Text style={styles.note}>{note}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'relative', zIndex: 20 },
  button: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  pageButton: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  pageText: { fontSize: typography.sizeBody },
  off: { opacity: 0.45 },
  text: { color: colors.textPrimary, fontSize: typography.sizeCaption },
  menu: {
    position: 'absolute',
    left: 0,

    maxWidth: 300,
    padding: spacing.xs,
    backgroundColor: '#1b1416',
    borderColor: 'rgba(255,255,255,0.18)',
    borderWidth: 1,
    borderRadius: radii.sm,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  down: { top: 28 },
  alignRight: { left: undefined, right: 0 },
  pageDown: { top: 36 },
  up: { bottom: 28 },
  option: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radii.sm },
  optionActive: { backgroundColor: colors.vaalRed },
  note: {
    color: colors.textSecondary,
    fontSize: typography.sizeCaption,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
});
