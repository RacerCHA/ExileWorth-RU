import { useEffect, useState } from 'react';
import { selectedLeagueId, type Game } from '@vaaluation/shared-types';
import { useSettings } from '../state/SettingsContext';
import { watchRefresh } from '../services/watchRefresh';

// Follow the league resolved by Home without issuing another leagues request.
export function useWatchRefresh() {
  const { settings, loaded } = useSettings();
  const game = settings.game;
  const preferred = selectedLeagueId(settings);
  const [resolved, setResolved] = useState<{
    game: Game;
    league: string | null;
    preferred: string | null;
  }>();
  const league =
    resolved?.game === game && resolved.preferred === preferred
      ? resolved.league
      : preferred;
  const enabled = loaded && settings.onboardingCompleted;
  useEffect(() => {
    if (!enabled || !league) return;
    let active = true;
    const check = () => void watchRefresh.tick(game, league, () => active);
    check();
    const timer = setInterval(check, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [enabled, game, league]);
  return setResolved;
}
