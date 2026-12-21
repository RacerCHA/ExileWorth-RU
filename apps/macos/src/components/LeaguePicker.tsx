import React from 'react';
import type { League } from '@vaaluation/shared-types';
import { ChoiceMenu } from './ChoiceMenu';

/**
 * The league as a dropdown beside the PoE 1 / PoE 2 switch, so a league can
 * be changed where prices are checked instead of in Settings.
 */
export function LeaguePicker({
  leagues,
  selected,
  onChange,
}: {
  leagues: readonly League[];
  selected: string | null;
  onChange: (leagueId: string) => void;
}) {
  const current = leagues.find(({ id }) => id === selected);
  const fallback =
    leagues.length > 0 && leagues.every((league) => league.fallback === true);
  return (
    <ChoiceMenu
      name="Лига"
      alignRight
      label={current?.text ?? selected ?? 'Нет лиги'}
      choices={leagues.map(({ id, text }) => ({ id, label: text }))}
      selected={selected}
      onChange={onChange}
      note={
        fallback
          ? 'Список лиг недоступен. Пока показаны постоянные лиги. Новая лига появится, когда её добавят на сайт торговли.'
          : null
      }
    />
  );
}
