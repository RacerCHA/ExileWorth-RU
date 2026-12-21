import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromSteam, panel, settings, Trigger, type Pad, type Result } from '../src/panel';
import { Runtime } from '../src/runtime';

const config = settings(null, ['Test'], 'Test');
const up = fromSteam(0, 0);
const down = fromSteam(0, 1024);
const item: Result = {
  name: 'Кольцо',
  estimate: {
    basis: 'model',
    low: 3,
    high: 30,
    score: 72,
    source: 'Модель',
    reason: 'Мало сделок',
    confidence: 'low',
    build: 'Ледяной выстрел',
    buildFit: 82,
    share: 4.64,
    buildBonusPct: 12,
    factors: [{ label: 'Здоровье', points: 12, kind: 'roll' }],
  },
};

describe('Deck controls', () => {
  it('uses a fresh press to toggle, ignores repeats and menu presses', () => {
    const trigger = new Trigger();
    expect(trigger.press(down, config, false, false)).toBeUndefined();
    expect(trigger.press(down, config, false, true)).toBeUndefined();
    trigger.press(up, config, false, true);
    expect(trigger.press(down, config, false, true)).toBe('capture');
    expect(trigger.press(down, config, true, true)).toBeUndefined();
    expect(trigger.press(up, config, true, true)).toBeUndefined();
    expect(trigger.press(down, config, true, true)).toBe('hide');
  });
  it('closes on release of a chord in hold mode, B only if opted in', () => {
    const trigger = new Trigger();
    const both = { ...config, bind: 'L4 + R4' as const, hold: true };
    expect(trigger.press(down, both, false, true)).toBeUndefined();
    expect(trigger.press(fromSteam(0, 1536), both, false, true)).toBe('capture');
    expect(trigger.press(down, both, true, false)).toBe('hide');
    expect(trigger.press(fromSteam(32, 0), config, true, true)).toBeUndefined();
    trigger.press(up, config, true, true);
    expect(trigger.press(fromSteam(32, 0), { ...config, closeB: true }, true, true)).toBe(
      'hide',
    );
  });
  it('validates persisted preferences and keeps an explicit pin', () => {
    expect(settings('broken', ['Test'], 'Test')).toEqual(config);
    expect(
      settings('{"seconds":0,"hold":1,"bind":"A","league":"removed"}', ['Test'], 'Test'),
    ).toEqual({ ...config, seconds: 0 });
  });
  it('separates build fit, popularity, price premium and score from actual listings', () => {
    const card = panel(
      { item, trade: { price: '12 ex', total: 7 }, status: '', warning: false },
      config,
      true,
    );
    expect(card).toMatchObject({ score: 72, price: '12 ex', badge: 'ТОРГОВЛЯ GGG' });
    expect(card.rows.map((r) => r.value)).toEqual([
      '3–30 ex',
      'Ледяной выстрел',
      '4,64%',
      '+12% к цене',
      '+12 п.',
    ]);
    expect(card.rows[1]?.label).toContain('82%');
  });
});

const mock = vi.hoisted(() => ({
  start_pad: vi.fn(async () => true),
  stop_pad: vi.fn(async () => {}),
  capture_item: vi.fn(async () => ({ ok: true, text: 'item' })),
  show_hud: vi.fn(async () => true),
  hide_hud: vi.fn(async () => {}),
  checkTrade: vi.fn(async () => {
    throw Error('Лимит GGG');
  }),
  add: vi.fn((_name: string, cb: (p: Pad) => void) => cb),
  remove: vi.fn(),
}));
vi.mock('@decky/api', () => ({
  callable: (key: keyof typeof mock) => mock[key],
  addEventListener: mock.add,
  removeEventListener: mock.remove,
  toaster: { toast: vi.fn() },
}));
vi.mock('@decky/ui', () => ({ Router: {}, Navigation: { CloseSideMenus: vi.fn() } }));
vi.mock('../src/pricing', () => ({
  estimateItem: async () => item,
  checkTrade: mock.checkTrade,
  cancelTrade: vi.fn(),
  craftItem: vi.fn(),
  defaultLeague: 'Test',
  leagues: ['Test'],
}));

describe('Deck runtime', () => {
  let app: Runtime;
  const store = { MainRunningAppID: 2694490 };
  const pad = (state: Pad) => mock.add.mock.calls[0]![1](state);
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    store.MainRunningAppID = 2694490;
    vi.stubGlobal('window', { SteamUIStore: store });
    app = new Runtime();
  });
  afterEach(() => {
    app.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it('recovers the reader after startup failure, renews watchdog and stops on game exit', async () => {
    mock.start_pad.mockResolvedValueOnce(false);
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    pad(down);
    expect(mock.capture_item).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5500);
    expect(mock.start_pad).toHaveBeenCalledTimes(2);
    app.update({ seconds: 0, auto: false });
    pad(down);
    await vi.advanceTimersByTimeAsync(22000);
    expect(mock.start_pad).toHaveBeenCalledTimes(3);
    expect(app.visible).toBe(true);
    expect(mock.checkTrade).not.toHaveBeenCalled();
    store.MainRunningAppID = 1234;
    await vi.advanceTimersByTimeAsync(1800);
    expect(app.visible).toBe(false);
    expect(mock.stop_pad).toHaveBeenCalled();
  });
  it('keeps the local estimate on a trade limit, then hides on timeout', async () => {
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    pad(down);
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.show_hud).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'Лимит GGG', price: '3–30 ex' }),
    );
    await vi.advanceTimersByTimeAsync(10000);
    expect(app.visible).toBe(false);
    expect(mock.hide_hud).toHaveBeenCalled();
  });
  it('cannot reopen after a second press during capture', async () => {
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    pad(down);
    pad(up);
    pad(down);
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.capture_item).toHaveBeenCalledTimes(1);
    expect(app.visible).toBe(false);
    expect(mock.show_hud).not.toHaveBeenCalled();
    expect(mock.checkTrade).not.toHaveBeenCalled();
  });
  it('never sends a copy shortcut in another game', async () => {
    store.MainRunningAppID = 1;
    app.mount();
    await app.capture('menu');
    pad(down);
    expect(mock.start_pad).not.toHaveBeenCalled();
    expect(mock.capture_item).not.toHaveBeenCalled();
  });
});
