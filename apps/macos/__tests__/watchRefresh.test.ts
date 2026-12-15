import { Settings } from 'react-native';
import { WatchRefresh } from '../src/services/watchRefresh';
import { readWatch, saveWatch, type WatchItem } from '../src/state/home';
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
