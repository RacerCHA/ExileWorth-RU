import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AppSettings } from '@vaaluation/shared-types';
import { DEFAULT_SETTINGS } from '@vaaluation/shared-types';
import { loadSettings, saveSettingsJSON } from '../native/VLSettings';
import { onSettingsChanged } from '../native/VLEvents';
import { settingsFromJSON } from './mergeSettings';
import { log } from '../native/VLLog';

interface SettingsContextValue {
  settings: AppSettings;
  loaded: boolean;
  update(partial: Partial<AppSettings>): void;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  /** What this window saved recently, so its own echo is not applied again. */
  const sent = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    loadSettings()
      .then((value) => {
        if (!cancelled) {
          setSettings(value);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          log('error', 'settings', 'Failed to load settings; using defaults');
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Another window (the overlay or the desktop window) saved settings: take
  // them, so the game, league and every other choice match everywhere.
  useEffect(
    () =>
      onSettingsChanged((json) => {
        // Consume each save echo once. Another window can later select the same league again.
        const index = sent.current.indexOf(json);
        if (index !== -1) {
          sent.current.splice(index, 1);
          return;
        }
        setSettings(settingsFromJSON(json));
        setLoaded(true);
      }),
    [],
  );

  const update = useCallback((partial: Partial<AppSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...partial };
      const json = JSON.stringify(next);
      sent.current = [...sent.current.slice(-9), json];
      saveSettingsJSON(json).catch(() => {
        log('error', 'settings', 'Failed to persist settings');
      });
      return next;
    });
  }, []);

  const value = useMemo(() => ({ settings, loaded, update }), [settings, loaded, update]);

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (value === null) {
    throw new Error('useSettings must be used inside SettingsProvider');
  }
  return value;
}
