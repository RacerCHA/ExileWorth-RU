import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatOffers,
  type Panel,
  type CraftPlan,
  type Prices,
  fromSteam,
  panel,
  settings,
  Trigger,
  type Pad,
  type Result,
} from '../src/panel';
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
      {
        item,
        trade: {
          price: { amount: '12', currency: 'exalted' },
          total: 7,
          offers: formatOffers(
            [{ currency: 'divine', accountName: 'Test', amount: 3 }],
            false,
          ),
          unitPrice: false,
        },
        status: '',
        warning: false,
      },
      config,
      true,
    );
    expect(card).toMatchObject({
      score: 72,
      price: '12 сфер возвышения',
      priceIcon: 'exalted',
      badge: 'ТОРГОВЛЯ GGG',
    });
    expect(card.rows.map((r) => r.value)).toEqual([
      '3–30 сфер возвышения',
      'Ледяной выстрел',
      '4,64%',
      '+12% к цене',
      '+12 п.',
    ]);
    expect(card.rows[1]?.label).toContain('82%');
    expect(card.rows[0]?.icon).toBe('exalted');
    expect(card.rows.at(-1)?.factor).toBe(true);
    expect(card.offers).toEqual([
      { label: 'Test', value: '3 божественные сферы', icon: 'divine' },
    ]);
    expect(card.offerLabel).toBe('Объявления GGG · 7');
  });
  it.each([
    [21, 'сфера'],
    [23, 'сферы'],
    [111, 'сфер'],
  ])('declines by the last displayed number in a range ending at %i', (high, word) => {
    const card = panel(
      {
        item: { ...item, estimate: { ...item.estimate, high } },
        status: '',
        warning: false,
      },
      config,
      true,
    );
    expect(card.price).toBe('3–' + high + ' ' + word + ' возвышения');
    expect(card.unit).toBe(word + ' возвышения');
  });
  it('displays prices per unit, preserving minimum lots', () => {
    const offers = formatOffers(
      Array(15).fill({ amount: 1.75, currency: 'chaos', minimum: 12 }),
      true,
    );
    expect(offers).toHaveLength(10);
    expect(offers[0]).toEqual({
      label: 'От 12 шт.',
      value: '1,75 сферы хаоса',
      icon: 'chaos',
    });
  });
  it('can dismiss the HUD from a menu without reopening it there', () => {
    const trigger = new Trigger();
    expect(trigger.press(down, config, true, false)).toBe('hide');
    trigger.press(up, config, false, false);
    expect(trigger.press(down, config, false, false)).toBeUndefined();
  });
});

const mock = vi.hoisted(() => ({
  start_pad: vi.fn(async () => true),
  stop_pad: vi.fn(async () => {}),
  capture_item: vi.fn(async () => ({ ok: true, text: 'item' })),
  show_hud: vi.fn<(model: Panel) => Promise<boolean>>(async () => true),
  craftItem: vi.fn(async (): Promise<CraftPlan> => ({
    verdict: 'risk',
    reason: 'Проверьте вещь после первого шага.',
    next: 'Сфера возвышения',
    nextId: 'exalted',
    target: 'Максимум маны',
    stepCount: 3,
    firstChance: 0.02,
    chance: 0.07,
    firstCost: 1,
    cost: 3,
  })),
  hide_hud: vi.fn(async () => {}),
  refreshMarket: vi.fn(async () => {}),
  checkTrade: vi.fn(async (): Promise<Prices> => {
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
  refreshMarket: mock.refreshMarket,
  checkTrade: mock.checkTrade,
  cancelTrade: vi.fn(),
  craftItem: mock.craftItem,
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
  it('updates the exchange cache on mount and hourly without a capture', async () => {
    app.mount();
    expect(mock.refreshMarket).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3600000);
    expect(mock.refreshMarket).toHaveBeenCalledTimes(2);
    expect(mock.capture_item).not.toHaveBeenCalled();
    expect(mock.checkTrade).not.toHaveBeenCalled();
    app.dispose();
    await vi.advanceTimersByTimeAsync(3600000);
    expect(mock.refreshMarket).toHaveBeenCalledTimes(2);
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
      expect.objectContaining({ message: 'Лимит GGG', price: '3–30 сфер возвышения' }),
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
  it('hides during GGG lookup and ignores the late reply', async () => {
    let done!: (prices: Prices) => void;
    mock.checkTrade.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    );
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    pad(down);
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.show_hud).toHaveBeenCalledTimes(1);
    pad(up);
    pad(down);
    expect(app.visible).toBe(false);
    expect(mock.hide_hud).toHaveBeenCalled();
    done({
      price: { amount: '1', currency: 'chaos' },
      total: 1,
      offers: [],
      unitPrice: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(app.visible).toBe(false);
    expect(mock.capture_item).toHaveBeenCalledTimes(1);
    expect(mock.show_hud).toHaveBeenCalledTimes(1);
  });
  const tap = async (buttons = 512) => {
    pad(fromSteam(0, buttons));
    pad(up);
    await vi.advanceTimersByTimeAsync(0);
  };
  const last = () => mock.show_hud.mock.calls.at(-1)?.[0];

  it('keeps the craft tab on a late trade response, then restores price without recapture', async () => {
    let finish!: (result: Prices) => void;
    mock.checkTrade.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    await tap(1024);
    expect(last()).toMatchObject({ tab: 'price', tabBind: 'L4' });
    await tap();
    expect(last()).toMatchObject({
      tab: 'craft',
      verdict: 'risk',
      unit: 'Сфера возвышения',
      priceIcon: 'exalted',
      offers: [],
    });
    expect(last()?.rows.map((r) => r.value)).toEqual([
      '1 сфера возвышения',
      '2%',
      '7%',
      '3 сферы возвышения',
    ]);
    const frames = mock.show_hud.mock.calls.length;
    finish({
      price: { amount: '20', currency: 'exalted' },
      total: 1,
      offers: [{ label: 'Торговец', value: '20' }],
      unitPrice: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.show_hud).toHaveBeenCalledTimes(frames);
    await tap();
    expect(last()).toMatchObject({
      tab: 'price',
      amount: '20',
      offers: [{ label: 'Торговец' }],
    });
    await tap();
    expect(last()?.tab).toBe('craft');
    await tap(1024);
    expect(app.visible).toBe(false);
    expect(mock.craftItem).toHaveBeenCalledTimes(1);
    expect(mock.capture_item).toHaveBeenCalledTimes(1);
    expect(mock.checkTrade).toHaveBeenCalledTimes(1);
  });

  it('does not reopen a dismissed tab or reuse an earlier item’s unfinished plan', async () => {
    let finish!: (result: CraftPlan) => void;
    mock.craftItem.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    app.update({ auto: false });
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    await tap(1024);
    await tap();
    expect(last()?.price).toBe('Считаю…');
    await tap(1024);
    expect(app.visible).toBe(false);
    mock.capture_item.mockResolvedValueOnce({ ok: true, text: 'new item' });
    await tap(1024);
    expect(last()?.tab).toBe('price');
    await tap();
    const before = last();
    finish({ verdict: 'stop', reason: 'Старая вещь' });
    await vi.advanceTimersByTimeAsync(0);
    expect(mock.craftItem).toHaveBeenLastCalledWith('new item', 'Test');
    expect(last()).toBe(before);
    expect(app.craft?.verdict).toBe('risk');
    expect(mock.checkTrade).not.toHaveBeenCalled();
  });

  it('resets the timeout at tab switch and still hides on release in hold mode', async () => {
    app.update({ auto: false, seconds: 5 });
    app.mount();
    await vi.advanceTimersByTimeAsync(0);
    await tap(1024);
    await vi.advanceTimersByTimeAsync(4500);
    await tap();
    await vi.advanceTimersByTimeAsync(600);
    expect(app.visible).toBe(true);
    await vi.advanceTimersByTimeAsync(4400);
    expect(app.visible).toBe(false);
    app.update({ hold: true, bind: 'L4' });
    expect(app.config.tabBind).toBe('R4');
    await vi.advanceTimersByTimeAsync(0);
    pad(fromSteam(0, 512));
    await vi.advanceTimersByTimeAsync(0);
    pad(fromSteam(0, 1536));
    pad(fromSteam(0, 512));
    await vi.advanceTimersByTimeAsync(6500);
    expect(last()).toMatchObject({ tab: 'craft', tabBind: 'R4', footer: 'Отпустите L4' });
    expect(app.visible).toBe(true);
    pad(up);
    expect(app.visible).toBe(false);
  });

  it('allows both tabs from Decky with buttons disabled and explains unsupported currency', async () => {
    app.update({ bind: 'Выкл.', auto: false });
    app.mount();
    await app.capture('manual', 'item');
    app.showFromMenu('craft');
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject({ tab: 'craft', tabBind: '' });
    app.showFromMenu('price');
    expect(last()?.tab).toBe('price');
    await app.capture('manual', 'currency');
    app.view.item = {
      ...item,
      estimate: { ...item.estimate, basis: 'exchange', exchangeOnly: true },
    };
    app.showFromMenu('craft');
    expect(last()).toMatchObject({
      tab: 'craft',
      price: 'Крафт недоступен',
      rows: [],
      unit: '',
    });
    expect(mock.craftItem).toHaveBeenCalledTimes(1);
    expect(mock.capture_item).not.toHaveBeenCalled();
    expect(mock.checkTrade).not.toHaveBeenCalled();
    app.update({ bind: 'R4' });
    expect(app.config.tabBind).toBe('L4');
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
