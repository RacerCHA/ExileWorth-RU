import { describe, expect, it } from 'vitest';
import { fromSteam, settings, tabBindings, Trigger } from '../src/panel';

const config = (prefs: object = {}) => settings(JSON.stringify(prefs), ['Test'], 'Test');
const up = fromSteam(0, 0);
const l4 = fromSteam(0, 512);
const r4 = fromSteam(0, 1024);
const both = fromSteam(0, 1536);

describe('Deck tab bindings', () => {
  it('migrates existing settings and excludes each key of the capture chord', () => {
    expect(config()).toMatchObject({ bind: 'R4', tabBind: 'L4' });
    expect(config({ bind: 'L4', seconds: 0 })).toMatchObject({
      bind: 'L4',
      tabBind: 'R4',
      seconds: 0,
    });
    expect(tabBindings('L4 + R4')).toEqual(['L5', 'R5', 'Выкл.']);
    expect(config({ bind: 'L4 + R4', tabBind: 'L4' }).tabBind).toBe('L5');
    expect(config({ bind: 'R5', tabBind: 'R5' }).tabBind).toBe('L4');
    expect(config({ tabBind: 'L4 + R4' }).tabBind).toBe('L4');
    expect(config({ tabBind: 'R5' }).tabBind).toBe('R5');
  });

  it('honours disabled shortcuts and an explicit opt-out', () => {
    expect(tabBindings('Выкл.')).toEqual(['Выкл.']);
    for (const prefs of [{ bind: 'Выкл.', tabBind: 'L4' }, { tabBind: 'Выкл.' }]) {
      const saved = config(prefs);
      expect(saved.tabBind).toBe('Выкл.');
      expect(new Trigger().press(l4, saved, true, true)).toBeUndefined();
    }
  });

  it('requires a new press while visible in game, including after closing a menu', () => {
    const trigger = new Trigger();
    const saved = config();
    expect(trigger.press(l4, saved, false, true)).toBeUndefined();
    expect(trigger.press(l4, saved, true, true)).toBeUndefined();
    trigger.press(up, saved, true, false);
    expect(trigger.press(l4, saved, true, false)).toBeUndefined();
    expect(trigger.press(l4, saved, true, true)).toBeUndefined();
    for (let i = 0; i < 2; i++) {
      expect(trigger.press(up, saved, true, true)).toBeUndefined();
      expect(trigger.press(l4, saved, true, true)).toBe('tab');
      expect(trigger.press(l4, saved, true, true)).toBeUndefined();
    }
  });

  it('switches with a held capture chord and hides on release', () => {
    const trigger = new Trigger();
    const saved = config({ bind: 'L4 + R4', hold: true });
    expect(trigger.press(r4, saved, false, true)).toBeUndefined();
    expect(trigger.press(both, saved, false, true)).toBe('capture');
    expect(trigger.press(fromSteam(32768, 1536), saved, true, true)).toBe('tab');
    expect(trigger.press(both, saved, true, true)).toBeUndefined();
    expect(trigger.press(fromSteam(32768, 512), saved, true, true)).toBe('hide');
  });

  it('prioritises opening, closing and optional B over simultaneous switches', () => {
    const trigger = new Trigger();
    const saved = config({ closeB: true });
    expect(trigger.press(both, saved, false, true)).toBe('capture');
    trigger.press(up, saved, true, true);
    expect(trigger.press(both, saved, true, true)).toBe('hide');
    trigger.press(up, saved, true, true);
    expect(trigger.press(fromSteam(32, 512), saved, true, true)).toBe('hide');
  });

  it('uses the saved alternative button', () => {
    const trigger = new Trigger();
    const saved = config({ tabBind: 'R5' });
    expect(trigger.press(l4, saved, true, true)).toBeUndefined();
    expect(trigger.press(fromSteam(65536, 0), saved, true, true)).toBe('tab');
  });
});
