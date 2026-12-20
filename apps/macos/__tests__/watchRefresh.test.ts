import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { useWatchRefresh } from '../src/hooks/useWatchRefresh';
jest.mock('../src/state/SettingsContext', () => ({
  useSettings: () => ({
    loaded: true,
    settings: { game: 'poe2', poe2LeagueId: 'Standard', onboardingCompleted: true },
  }),
}));
import { Settings } from 'react-native';
import { WatchRefresh } from '../src/services/watchRefresh';
import {
  liveWatchLink,
  setFastWatch,
  readWatch,
  saveWatch,
  type WatchItem,
} from '../src/state/home';
import { RateLimitPolicy } from '@vaaluation/trade-client';
const mockSearch = jest.fn();
const mockDelay = jest.fn(() => 0);
const mockNotify = jest.fn();
jest.mock('react-native/Libraries/Settings/Settings', () => ({
  default: { get: jest.fn(), set: jest.fn() },
}));
jest.mock('../src/services/trade', () => ({
  getTradeClient: () => ({ backgroundDelayMs: mockDelay }),
}));
jest.mock('../src/services/watchSearch', () => ({
  watchSearch: (...args: unknown[]) => mockSearch(...args),
}));
jest.mock('../src/native/VLTrade', () => ({
  watchNotifications: async () => true,
  notifyWatch: (...args: unknown[]) => mockNotify(...args),
}));
const item: WatchItem = {
  url: 'https://pathofexile2.com/trade/search/poe2/Standard/H4sIabc',
  name: 'Belt',
  price: 151,
  currency: 'divine',
};
const save = (...items: WatchItem[]) => saveWatch('poe2', 'Standard', items);
const read = () => readWatch('poe2', 'Standard');
let now = 900000;
beforeEach(() => {
  const store: Record<string, unknown> = {};
  jest.spyOn(Settings, 'get').mockImplementation((k) => store[k]);
  jest.spyOn(Settings, 'set').mockImplementation((o) => {
    Object.assign(store, o);
  });
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});
it('updates without targets, waits for capacity, spaces searches and backs off on 429', async () => {
  const q = new WatchRefresh();
  const tick = () => q.tick('poe2', 'Standard', () => true);
  save({ ...item, checked: now }, { ...item, url: item.url + 'd', checked: now });
  await tick();
  now += 300000;
  mockDelay.mockReturnValueOnce(2000);
  await tick();
  expect(mockSearch).not.toHaveBeenCalled();
  mockSearch.mockResolvedValueOnce({ ...item, checked: now, price: 130 });
  await tick();
  expect(mockSearch).toHaveBeenCalledWith('poe2', 'Standard', expect.anything(), true);
  expect(read()[0].price).toBe(130);
  expect(mockNotify).not.toHaveBeenCalled();
  await tick();
  expect(mockSearch).toHaveBeenCalledTimes(1);
  now += 30000;
  mockSearch.mockRejectedValueOnce({ retryAfterMs: 400000 });
  await tick();
  now += 300000;
  await tick();
  expect(mockSearch).toHaveBeenCalledTimes(2);
  expect(read()[1].price).toBe(151);
});
it('alerts once per crossing and ignores unrelated currencies and removed targets', async () => {
  const update = async (
    price: number,
    currency = 'divine',
    target: number | undefined = 150,
  ) => {
    save({ ...item, target, targetCurrency: 'divine', price, currency, checked: now });
    await Promise.resolve();
  };
  await update(151);
  await update(1, 'chaos');
  expect(mockNotify).not.toHaveBeenCalled();
  await update(150);
  await update(140);
  expect(mockNotify).toHaveBeenCalledTimes(1);
  await update(160);
  await update(140);
  expect(mockNotify).toHaveBeenCalledTimes(2);
  save(item);
  await Promise.resolve();
  expect(mockNotify).toHaveBeenCalledTimes(2);
});
it('keeps edits and removals made during an in-flight refresh', async () => {
  const q = new WatchRefresh();
  save(item);
  mockSearch.mockImplementationOnce(async () => {
    save();
    return item;
  });
  await q.tick('poe2', 'Standard', () => true);
  expect(read()).toEqual([]);
});
it('reserves two requests for manual price checking', () => {
  const policy = new RateLimitPolicy(() => now);
  policy.update({ get: (key) => (key.endsWith('state') ? '3:10:0' : '5:10:60') });
  expect(policy.retryAfterMs()).toBe(0);
  expect(policy.retryAfterMs(2)).toBe(10000);
  now += 10000;
  expect(policy.retryAfterMs(2)).toBe(0);
});

it('uses the most recent matching league result for Live Search', () => {
  const resultUrl = 'https://www.pathofexile.com/trade2/search/poe2/Standard/abc';
  expect(liveWatchLink({ ...item, resultUrl }, 'poe2', 'Standard')).toBe(
    resultUrl + '/live',
  );
  expect(
    liveWatchLink({ ...item, resultUrl: 'https://example.com' }, 'poe2', 'Standard'),
  ).toBe(item.url + '/live');
  expect(liveWatchLink(item, 'poe2', 'Hardcore')).toBeNull();
  expect(liveWatchLink(item, 'poe1', 'Standard')).toBeNull();
  const url = 'https://www.pathofexile.com/trade/search/Standard/abc/live';
  expect(liveWatchLink({ ...item, url }, 'poe1', 'Standard')).toBe(url);
});

it('switches to Fast without bypassing spacing, capacity or server backoff', async () => {
  const q = new WatchRefresh();
  const tick = () => q.tick('poe2', 'Standard', () => true);
  save({ ...item, checked: now }, { ...item, url: item.url + '2', checked: now });
  now += 59999;
  setFastWatch(true);
  await tick();
  expect(mockSearch).not.toHaveBeenCalled();
  now++;
  mockDelay.mockReturnValueOnce(1000);
  await tick();
  expect(mockSearch).not.toHaveBeenCalled();
  now += 1000;
  mockSearch.mockResolvedValueOnce({ ...item, checked: now });
  await tick();
  now += 29999;
  await tick();
  expect(mockSearch).toHaveBeenCalledTimes(1);
  now++;
  mockSearch.mockRejectedValueOnce({ retryAfterMs: 140000 });
  await tick();
  setFastWatch(false);
  setFastWatch(true);
  now += 139999;
  await tick();
  expect(mockSearch).toHaveBeenCalledTimes(2);
  now++;
  mockSearch.mockResolvedValueOnce({ ...item, checked: now });
  await tick();
  expect(mockSearch).toHaveBeenCalledTimes(3);
});

it('automatically checks a saved Fast target and alerts without Home or a manual refresh', async () => {
  function Desktop() {
    useWatchRefresh();
    return null;
  }
  jest.useFakeTimers({ doNotFake: ['Date'] });
  let root: ReactTestRenderer | undefined;
  try {
    Settings.set({ 'ew.watchFast': 1 });
    save({ ...item, name: 'Mageblood', price: 349, target: 348, checked: now });
    mockSearch.mockImplementationOnce(async (_game, _league, saved) => ({
      ...saved,
      checked: now,
      price: 347,
    }));
    await act(async () => {
      root = renderer.create(React.createElement(Desktop));
    });
    now += 55000;
    jest.advanceTimersByTime(55000);
    expect(mockSearch).not.toHaveBeenCalled();
    now += 5000;
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(mockSearch).toHaveBeenCalledTimes(1);
    expect(read()[0]).toMatchObject({ price: 347, autoChecked: now });
    expect(mockNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Mageblood',
        league: 'Standard',
        ask: '347 divine',
        target: '348 divine',
      }),
    );
  } finally {
    act(() => root?.unmount());
    jest.useRealTimers();
  }
});
