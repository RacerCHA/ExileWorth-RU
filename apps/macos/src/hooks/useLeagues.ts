import { russianTradeMessage } from '@vaaluation/trade-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Game, League } from '@vaaluation/shared-types';
import { getTradeClient } from '../services/trade';

export interface LeaguesState {
  leagues: League[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Loads the current trade leagues for one game. Results are cached by the
 * client for fifteen minutes, so remounting a screen does not re-request
 * them, while a league GGG starts mid-session still shows up without a
 * restart or an app update.
 */
const NO_LEAGUES: League[] = [];

export function useLeagues(game: Game): LeaguesState {
  // Leagues are stored with the game they belong to, so the render right
  // after a switch never offers the other game's leagues.
  const [loaded, setLoaded] = useState<{ game: Game; leagues: League[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A slow answer for the game the user just switched away from is dropped.
  const latest = useRef(0);

  const reload = useCallback(() => {
    const request = ++latest.current;
    setLoaded(null);
    setLoading(true);
    setError(null);
    getTradeClient(game)
      .getLeagues()
      .then((result) => {
        if (request !== latest.current) return;
        setLoaded({ game, leagues: result });
        void getTradeClient(game).preparePriceCheck();
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (request !== latest.current) return;
        setError(
          cause instanceof Error
            ? russianTradeMessage(cause.message)
            : 'Не удалось загрузить список лиг.',
        );
        setLoading(false);
      });
  }, [game]);

  useEffect(reload, [reload]);

  const leagues = loaded?.game === game ? loaded.leagues : NO_LEAGUES;

  // While only the built-in permanent leagues are known (the trade site's
  // list was empty), ask again every minute so a new league shows up.
  const fallback =
    leagues.length > 0 && leagues.every((league) => league.fallback === true);
  useEffect(() => {
    if (!fallback) return;
    const timer = setInterval(() => {
      const request = ++latest.current;
      getTradeClient(game)
        .getLeagues()
        .then((result) => {
          if (request === latest.current) setLoaded({ game, leagues: result });
        })
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [fallback, game]);

  return { leagues, loading, error, reload };
}
