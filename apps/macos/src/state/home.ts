import { notifyWatch, watchNotifications } from '../native/VLTrade';
import { Settings } from 'react-native';
import { atTarget, itemIcon, tradeLink, type WatchItem } from '@vaaluation/trade-client';
export {
  atTarget,
  tradeLink,
  itemIcon,
  refreshable,
  type WatchItem,
} from '@vaaluation/trade-client';
import type { Game } from '@vaaluation/shared-types';

// Keep subsecond precision in storage. Allocate leftover display seconds to
// the largest fractions so the rows and both totals agree.
export function displayAreas(areas: Record<string, number>) {
  const rows = Object.entries(areas).filter(([, seconds]) => seconds > 0);
  const fraction = (seconds: number) => seconds - Math.floor(seconds);
  rows.sort((a, b) => fraction(b[1]) - fraction(a[1]));
  const extra = Math.floor(rows.reduce((sum, [, seconds]) => sum + fraction(seconds), 0));
  return Object.fromEntries(
    rows
      .map(([name, seconds], i) => [name, Math.floor(seconds) + Number(i < extra)])
      .filter(([, seconds]) => seconds !== 0),
  ) as Record<string, number>;
}

export { duration } from './duration';

export function watchSoundEnabled() {
  const saved = Settings.get('ew.watchSound');
  return saved === true || saved === 1;
}

export function fastWatchEnabled() {
  const saved = Settings.get('ew.watchFast');
  return saved === true || saved === 1;
}

export function setFastWatch(enabled: boolean) {
  Settings.set({ 'ew.watchFast': enabled });
}

export function liveWatchLink(item: WatchItem, game: Game, league: string) {
  const search =
    tradeLink(item.resultUrl ?? '', game, league) ?? tradeLink(item.url, game, league);
  return search ? search + '/live' : null;
}

export function readWatch(game: Game, league: string): WatchItem[] {
  try {
    const data = JSON.parse(Settings.get('ew.watch.' + game + '.' + league) ?? '[]');
    return Array.isArray(data)
      ? data.filter(
          (x) =>
            typeof x?.name === 'string' &&
            typeof x.url === 'string' &&
            tradeLink(x.url, game, league) === x.url,
        )
      : [];
  } catch {
    return [];
  }
}
const listeners = new Set<() => void>();
export function onWatchChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const pendingAlerts = new Set<string>();
export function saveWatch(
  game: Game,
  league: string,
  items: WatchItem[],
  permission?: Promise<boolean>,
) {
  const previous = readWatch(game, league);
  const alerts: WatchItem[] = [];
  const saved = items.map((item) => {
    if (!item.target) return { ...item, alerted: false };
    const old = previous.find((i) => i.url === item.url);
    const same =
      old?.target === item.target &&
      old.sellerStatus === item.sellerStatus &&
      (old.targetCurrency ?? old.currency) === (item.targetCurrency ?? item.currency);
    const hit = atTarget(item);
    const fresh = item.checked !== undefined && Date.now() - item.checked < 60000;
    const notified = same && old.alerted === true;
    if (hit && fresh && !notified) alerts.push(item);
    return { ...item, alerted: hit && notified };
  });
  Settings.set({ ['ew.watch.' + game + '.' + league]: JSON.stringify(saved) });
  listeners.forEach((fn) => fn());
  for (const item of alerts) {
    const id = JSON.stringify([
      game,
      league,
      item.url,
      item.target,
      item.targetCurrency ?? item.currency,
      item.sellerStatus,
    ]);
    if (pendingAlerts.has(id)) continue;
    pendingAlerts.add(id);
    const matches = (entry: WatchItem) =>
      entry.url === item.url &&
      entry.target === item.target &&
      entry.sellerStatus === item.sellerStatus &&
      entry.currency === item.currency &&
      atTarget(entry) &&
      !entry.alerted;
    void (permission ?? watchNotifications(false))
      .then(async (allowed) => {
        if (!allowed) return;
        const current = readWatch(game, league).find(matches);
        if (!current || !current.checked || Date.now() - current.checked >= 60000) return;
        const accepted = await notifyWatch({
          name: current.name,
          league,
          ask: current.price + ' ' + current.currency,
          target: current.target + ' ' + current.currency,
          seller: current.seller || '',
          icon: itemIcon(current.icon) ?? '',
          url: tradeLink(current.resultUrl ?? '', game, league) ?? current.url,
          sound: watchSoundEnabled(),
        });
        if (!accepted) return;
        const latest = readWatch(game, league);
        if (!latest.some(matches)) return;
        Settings.set({
          ['ew.watch.' + game + '.' + league]: JSON.stringify(
            latest.map((entry) => (matches(entry) ? { ...entry, alerted: true } : entry)),
          ),
        });
        listeners.forEach((fn) => fn());
      })
      .catch(() => {})
      .finally(() => pendingAlerts.delete(id));
  }
}

export function validAmount(value: string) {
  return (
    /^\d+(?:[.,]\d{1,4})?$/.test(value.trim()) &&
    Number.isFinite(Number(value.replace(',', '.')))
  );
}
export function amount(value: string) {
  return Number(value.replace(',', '.'));
}
