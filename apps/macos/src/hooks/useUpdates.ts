import { useCallback, useEffect, useState } from 'react';
import type { UpdateStatus } from '../native/VLUpdates';
import {
  checkForUpdates,
  getUpdateStatus,
  installUpdate,
  onUpdateStatus,
  setAutomaticUpdateChecks,
} from '../native/VLUpdates';

/** The updater's state, kept current by native events. */
export function useUpdates() {
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    let live = true;
    getUpdateStatus()
      .then((next) => {
        if (live) setStatus(next);
      })
      .catch(() => {});
    const unsubscribe = onUpdateStatus(setStatus);
    return () => {
      live = false;
      unsubscribe();
    };
  }, []);

  const setAutomatic = useCallback((enabled: boolean) => {
    setAutomaticUpdateChecks(enabled)
      .then(setStatus)
      .catch(() => {});
  }, []);

  return { status, check: checkForUpdates, install: installUpdate, setAutomatic };
}

/** "Last checked 11 Dec, 14:05", or null when never checked. */
export function describeLastCheck(
  lastChecked: number | null,
  now = Date.now(),
): string | null {
  if (lastChecked === null) return null;
  const minutes = Math.round((now - lastChecked) / 60_000);
  if (minutes < 1) return 'Только что проверено';
  if (minutes < 60) return `Проверено ${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Проверено ${hours} ч назад`;
  return `Проверено ${new Date(lastChecked).toLocaleDateString()}`;
}
