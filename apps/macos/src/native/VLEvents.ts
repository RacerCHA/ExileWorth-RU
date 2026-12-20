import { NativeEventEmitter, NativeModules } from 'react-native';
import { isGame } from '@vaaluation/shared-types';
import type { Game } from '@vaaluation/shared-types';

export type AppRoute =
  | 'news'
  | 'home'
  | 'onboarding'
  | 'price-check'
  | 'trade'
  | 'currency'
  | 'history'
  | 'settings'
  | 'logs'
  | 'about';

const VALID_ROUTES: readonly AppRoute[] = [
  'news',
  'home',
  'onboarding',
  'price-check',
  'trade',
  'currency',
  'history',
  'settings',
  'logs',
  'about',
];

export function isAppRoute(value: unknown): value is AppRoute {
  return typeof value === 'string' && (VALID_ROUTES as readonly string[]).includes(value);
}

const emitter = new NativeEventEmitter(NativeModules.VLEvents);

export function onNavigate(handler: (route: AppRoute) => void): () => void {
  const subscription = emitter.addListener('vl:navigate', (payload: unknown) => {
    const route = (payload as { route?: unknown } | null)?.route;
    if (isAppRoute(route)) {
      handler(route);
    }
  });
  return () => subscription.remove();
}

/** Fired when a registered global hotkey is pressed anywhere in macOS. */
export function onHotkey(handler: (action: string) => void): () => void {
  const subscription = emitter.addListener('vl:hotkey', (payload: unknown) => {
    const action = (payload as { action?: unknown } | null)?.action;
    if (typeof action === 'string') {
      handler(action);
    }
  });
  return () => subscription.remove();
}

/** Fired after a price-check hotkey successfully captured item text. */
export interface ItemCopiedPayload {
  text: string;
  persistent: boolean;
  /** The client the item was copied from; absent from older native builds. */
  game: Game | null;
  /** True when this copy moved price checks to `game`. */
  switched: boolean;
  rewards?: string[];
  scanIssue?: string;
  needsScreenAccess?: boolean;
}

export function onItemCopied(handler: (payload: ItemCopiedPayload) => void): () => void {
  const subscription = emitter.addListener('vl:item-copied', (payload: unknown) => {
    const data = payload as {
      text?: unknown;
      persistent?: unknown;
      game?: unknown;
      switched?: unknown;
      rewards?: unknown;
      scanIssue?: unknown;
      needsScreenAccess?: unknown;
    } | null;
    if (data !== null && typeof data?.text === 'string') {
      handler({
        text: data.text,
        persistent: data.persistent === true,
        game: isGame(data.game) ? data.game : null,
        switched: data.switched === true,
        rewards: Array.isArray(data.rewards)
          ? data.rewards.filter((x): x is string => typeof x === 'string')
          : [],
        scanIssue: typeof data.scanIssue === 'string' ? data.scanIssue : undefined,
        needsScreenAccess: data.needsScreenAccess === true,
      });
    }
  });
  return () => subscription.remove();
}

/** Fired when a buy request should bring the Trades view forward. */
export function onShowTrades(handler: () => void): () => void {
  const subscription = emitter.addListener('vl:show-trades', () => handler());
  return () => subscription.remove();
}

/** Fired when permission state may have changed (the app became active). */
export function onPermissionsChanged(
  handler: (status: {
    accessibility: string;
    inputMonitoring: string;
    screenRecording?: string;
  }) => void,
): () => void {
  const subscription = emitter.addListener('vl:permissions', (payload: unknown) => {
    const status = payload as {
      accessibility?: unknown;
      inputMonitoring?: unknown;
      screenRecording?: unknown;
    } | null;
    if (
      status !== null &&
      typeof status?.accessibility === 'string' &&
      typeof status.inputMonitoring === 'string'
    ) {
      handler({
        accessibility: status.accessibility,
        inputMonitoring: status.inputMonitoring,
        ...(typeof status.screenRecording === 'string'
          ? { screenRecording: status.screenRecording }
          : {}),
      });
    }
  });
  return () => subscription.remove();
}

/**
 * Fired with the saved settings JSON whenever any window saves settings, so
 * the desktop window and the overlay (separate React roots) stay in step: a
 * game switch in one refreshes every page of the other right away.
 */
export function onSettingsChanged(handler: (json: string) => void): () => void {
  const subscription = emitter.addListener('vl:settings', (payload: unknown) => {
    const json = (payload as { json?: unknown } | null)?.json;
    if (typeof json === 'string') handler(json);
  });
  return () => subscription.remove();
}

export function onOverlayPin(handler: (pinned: boolean) => void): () => void {
  const subscription = emitter.addListener(
    'vl:overlay',
    (state: { visible: boolean; pinned: boolean }) =>
      handler(state.visible && state.pinned),
  );
  return () => subscription.remove();
}
