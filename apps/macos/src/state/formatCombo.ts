import type { KeyCombo } from '@vaaluation/shared-types';

export function formatCombo(combo: KeyCombo | null): string {
  if (combo === null) {
    return 'Отключено';
  }
  const parts: string[] = [];
  if (combo.control) parts.push('⌃');
  if (combo.option) parts.push('⌥');
  if (combo.shift) parts.push('⇧');
  if (combo.command) parts.push('⌘');
  parts.push(combo.characters);
  return parts.join('');
}
