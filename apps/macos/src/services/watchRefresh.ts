import type { Game } from '@vaaluation/shared-types';
import {
  fastWatchEnabled,
  readWatch,
  refreshable,
  saveWatch,
  type WatchItem,
} from '../state/home';
import { watchSearch } from './watchSearch';
import { getTradeClient } from './trade';

const standardPeriod = 5 * 60_000;
// One queue for the desktop, including while its current page changes.
export class WatchRefresh {
  private busy = false;
  private next = 0;
  private attempted = new Map<string, number>();

  due(items: WatchItem[], now: number) {
    const period = fastWatchEnabled() ? 60_000 : standardPeriod;
    const last = (i: WatchItem) =>
      Math.max(i.checked ?? 0, this.attempted.get(i.url) ?? 0);
    return items
      .filter((i) => refreshable(i) && now - last(i) >= period)
      .sort((a, b) => last(a) - last(b))[0];
  }

  async tick(game: Game, league: string, active: () => boolean) {
    const now = Date.now();
    if (this.busy || now < this.next) return;
    for (const [key, time] of this.attempted)
      if (now - time >= standardPeriod) this.attempted.delete(key);
    const item = this.due(readWatch(game, league), now);
    if (!item || getTradeClient(game).backgroundDelayMs() > 0) return;
    this.busy = true;
    this.attempted.set(item.url, now);
    try {
      const result = await watchSearch(game, league, item, true);
      if (!active()) return;
      // A manual refresh, edit or removal during the request takes precedence.
      const current = readWatch(game, league);
      const prior = current.find((i) => i.url === item.url);
      if (prior && JSON.stringify(prior) === JSON.stringify(item)) {
        if (result.checked !== undefined) result.autoChecked = result.checked;
        saveWatch(
          game,
          league,
          current.map((i) => (i === prior ? result : i)),
        );
      }
    } catch (error) {
      // Keep the last successful price and timestamp. Never retry in a burst.
      const wait = (error as { retryAfterMs?: number })?.retryAfterMs;
      this.next = Date.now() + Math.max(60000, wait ?? 0);
    } finally {
      this.next = Math.max(this.next, Date.now() + 30000);
      this.busy = false;
    }
  }
}
export const watchRefresh = new WatchRefresh();
