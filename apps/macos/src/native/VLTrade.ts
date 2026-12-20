import { NativeEventEmitter, NativeModules } from 'react-native';
import { isGame } from '@vaaluation/shared-types';
import type { Game } from '@vaaluation/shared-types';

interface VLTradeNative {
  startWatching(): Promise<string | null>;
  stopWatching(): void;
  isWatching(): Promise<boolean>;
  sendChatCommand(command: string): Promise<void>;
  drainPendingLines(game: Game): Promise<string[]>;
  consumePendingShowTrades(): Promise<boolean>;
  loadHistory(game: Game): Promise<string | null>;
  saveHistory(game: Game, json: string): Promise<void>;
  appendHistory(game: Game, json: string): Promise<void>;
  clearHistory(game: Game): Promise<void>;
}

const native = NativeModules.VLTrade as VLTradeNative;
const emitter = new NativeEventEmitter(NativeModules.VLEvents);

/** Begins tailing the client log. Resolves with the log path in use. */
export function startWatchingLog(): Promise<string | null> {
  return native.startWatching();
}

export function stopWatchingLog(): void {
  native.stopWatching();
}

export function isWatchingLog(): Promise<boolean> {
  return native.isWatching();
}

/**
 * Sends exactly one chat command. Call this only from a direct user action —
 * one button press, one command.
 */
export function sendChatCommand(command: string): Promise<void> {
  return native.sendChatCommand(command);
}

/**
 * One game's log lines that arrived before this React root was listening.
 * Draining is explicit so delivery does not depend on subscription timing.
 */
export function drainPendingLogLines(game: Game): Promise<string[]> {
  return native.drainPendingLines(game);
}

/** Whether a buy request asked for the Trades view while it was not mounted. */
export function consumePendingShowTrades(): Promise<boolean> {
  return native.consumePendingShowTrades();
}

/**
 * Trade history, persisted locally and never uploaded. Each game keeps its
 * own; history recorded before PoE 2 support is PoE 1 history.
 */
export function loadTradeHistory(game: Game): Promise<string | null> {
  return native.loadHistory(game);
}

export function saveTradeHistory(game: Game, json: string): Promise<void> {
  return native.saveHistory(game, json);
}

/** Records one completed request in its game's history. Ignored if already recorded. */
export function appendTradeHistory(game: Game, entry: unknown): Promise<void> {
  return native.appendHistory(game, JSON.stringify(entry));
}

export function clearTradeHistory(game: Game): Promise<void> {
  return native.clearHistory(game);
}

/**
 * Raw appended log lines with the game whose log they came from. Callers
 * must discard anything not a trade whisper, and lines of the other game.
 */
export function onLogLines(handler: (lines: string[], game: Game) => void): () => void {
  const subscription = emitter.addListener('vl:log-lines', (payload: unknown) => {
    const data = payload as { lines?: unknown; game?: unknown } | null;
    const lines = data?.lines;
    if (Array.isArray(lines)) {
      handler(
        lines.filter((line): line is string => typeof line === 'string'),
        // Older native builds sent no game: they only watched PoE 1 logs.
        isGame(data?.game) ? data.game : 'poe1',
      );
    }
  });
  return () => subscription.remove();
}

export interface Activity {
  character?: { name: string; role: string; level: number };
  area?: string;
  areaLevel?: number;
  visitSeconds?: number;
  day: number;
  checks: number;
  areas: Record<string, number>;
}

export function homeActivity(game: Game): Promise<Activity> {
  return NativeModules.VLTrade.homeActivity(game);
}

export function recordDesktopCheck(game: Game) {
  NativeModules.VLTrade.recordDesktopCheck(game);
}

export function decodeSearch(token: string): Promise<string> {
  return NativeModules.VLTrade.decodeSearch(token);
}

export function watchNotifications(request: boolean): Promise<boolean> {
  return NativeModules.VLTrade.watchNotifications(request);
}
export function notifyWatch(alert: {
  name: string;
  league: string;
  ask: string;
  target: string;
  seller: string;
  icon: string;
  url: string;
  sound: boolean;
}): Promise<boolean> {
  return NativeModules.VLTrade.notifyWatch(alert);
}
