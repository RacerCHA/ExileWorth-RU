import { DEFAULT_SETTINGS } from '@vaaluation/shared-types';
import { settingsFromJSON } from '../src/state/mergeSettings';

describe('settingsFromJSON', () => {
  it('starts fresh installations in PoE 2', () => {
    expect(settingsFromJSON(null)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFromJSON(null).game).toBe('poe2');
  });

  it('returns defaults for invalid JSON', () => {
    expect(settingsFromJSON('{not json')).toEqual(DEFAULT_SETTINGS);
  });

  it('returns defaults for non-object payloads', () => {
    expect(settingsFromJSON('42')).toEqual(DEFAULT_SETTINGS);
    expect(settingsFromJSON('[1,2]')).toEqual(DEFAULT_SETTINGS);
  });

  it('merges persisted fields over defaults', () => {
    const persisted = JSON.stringify({ leagueId: 'Standard', debugLogging: true });
    const result = settingsFromJSON(persisted);
    expect(result.leagueId).toBe('Standard');
    expect(result.debugLogging).toBe(true);
    expect(result.hotkeys).toEqual(DEFAULT_SETTINGS.hotkeys);
    expect(result.onboardingCompleted).toBe(false);
  });

  it('asks about opening at login once, including for settings saved before the question existed', () => {
    const older = JSON.stringify({ onboardingCompleted: true, leagueId: 'Standard' });
    expect(settingsFromJSON(older).startupPromptAnswered).toBe(false);
    const answered = JSON.stringify({
      onboardingCompleted: true,
      startupPromptAnswered: true,
    });
    expect(settingsFromJSON(answered).startupPromptAnswered).toBe(true);
  });

  it('round-trips through JSON', () => {
    const settings = { ...DEFAULT_SETTINGS, onboardingCompleted: true };
    expect(settingsFromJSON(JSON.stringify(settings))).toEqual(settings);
  });

  it('reads settings saved before PoE 2 support as Path of Exile 1', () => {
    const older = settingsFromJSON(JSON.stringify({ leagueId: 'Covens' }));
    expect(older.game).toBe('poe1');
    expect(older.leagueId).toBe('Covens');
    expect(older.poe2LeagueId).toBeNull();
  });

  it('persists the PoE 2 choice and its own league, rejecting unknown games', () => {
    const saved = settingsFromJSON(
      JSON.stringify({ game: 'poe2', leagueId: 'Covens', poe2LeagueId: 'Standard' }),
    );
    expect(saved).toMatchObject({
      game: 'poe2',
      leagueId: 'Covens',
      poe2LeagueId: 'Standard',
    });
    expect(settingsFromJSON(JSON.stringify({ game: 'poe3' })).game).toBe('poe1');
  });
});
