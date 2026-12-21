import type { AppSettings } from '@vaaluation/shared-types';
import {
  DEFAULT_SETTINGS,
  isListingStatus,
  normalizeGame,
} from '@vaaluation/shared-types';

/**
 * Turns a persisted JSON payload back into AppSettings, merging over defaults
 * so fields added in newer versions pick up their default values. Any invalid
 * payload falls back to the defaults — settings are never a fatal error.
 */
export function settingsFromJSON(json: string | null): AppSettings {
  if (json == null) {
    return DEFAULT_SETTINGS;
  }
  try {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return DEFAULT_SETTINGS;
    }
    const merged = { ...DEFAULT_SETTINGS, ...(parsed as Partial<AppSettings>) };
    return {
      ...merged,
      // Older settings omit the game and belong to PoE 1. Only a fresh
      // installation should inherit the new PoE 2 default.
      game: normalizeGame((parsed as Partial<AppSettings>).game),
      listingStatus: isListingStatus(merged.listingStatus) ? merged.listingStatus : null,
      poe2ListingStatus: isListingStatus(merged.poe2ListingStatus)
        ? merged.poe2ListingStatus
        : null,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}
