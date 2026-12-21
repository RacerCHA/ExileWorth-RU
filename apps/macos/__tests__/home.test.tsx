jest.mock('react-native/Libraries/Settings/Settings', () => ({
  default: { get: jest.fn(), set: jest.fn() },
}));
jest.mock('../src/services/watchSearch', () => ({
  watchSearch: async (_game: string, _league: string, item: object) => ({
    ...item,
    price: 15,
    checked: Date.now(),
    firstAsk: true,
  }),
}));
import React from 'react';
import { Linking, Settings, Text, TextInput, Image } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
jest.mock('../src/native/VLPermissions', () => ({ openSystemSettings: jest.fn() }));
import { openSystemSettings } from '../src/native/VLPermissions';
import { homeActivity, notifyWatch, watchNotifications } from '../src/native/VLTrade';
import { HomeScreen } from '../src/screens/HomeScreen';
import {
  displayAreas,
  duration,
  itemIcon,
  tradeLink,
  readWatch,
  saveWatch,
  validAmount,
} from '../src/state/home';

const league = 'Conquerors of Wraeclast';
const url =
  'https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast/abc';
let mockSelectedGame = 'poe2';
jest.mock('../src/state/SettingsContext', () => ({
  useSettings: () => ({
    settings: {
      game: mockSelectedGame,
      poe2LeagueId: 'Conquerors of Wraeclast',
      tradeWhispersEnabled: true,
    },
  }),
}));
jest.mock('../src/hooks/useLeagues', () => ({ useLeagues: () => ({ leagues: [] }) }));
jest.mock('../src/native/VLTrade', () => ({
  watchNotifications: jest.fn(async () => true),
  notifyWatch: jest.fn(async () => true),
  homeActivity: jest.fn(async () => ({
    day: 123,
    checks: 47,
    areas: { Steppe: 2280, 'My Hideout': 60, Loading: 12 },
  })),
}));

it('validates official searches, games, leagues and icon hosts', () => {
  expect(tradeLink(url + '/live', 'poe2', league)).toBe(url);
  expect(tradeLink(url, 'poe1', league)).toBeNull();
  expect(tradeLink(url, 'poe2', 'Standard')).toBeNull();
  expect(tradeLink(url.replace('www.', 'evil.'), 'poe2', league)).toBeNull();
  expect(
    tradeLink(
      'https://www.pathofexile.com/trade/search/Standard/abc',
      'poe1',
      'Standard',
    ),
  ).toBeTruthy();
  expect(itemIcon('/gen/image/test')).toBe('https://web.poecdn.com/gen/image/test');
  expect(itemIcon('https://evil.example/image/test')).toBeUndefined();
  expect(duration(5040)).toBe('1 ч 24 мин');
  expect(duration(237)).toBe('3 мин 57 с');
  expect(duration(142)).toBe('2 мин 22 с');
  expect(duration(42)).toBe('42 с');
  expect(duration(279)).toBe('4 мин 39 с');
  expect(validAmount('-3')).toBe(false);
});
it('renders empty activity, saves a checked item and restores the thumbnail by league', async () => {
  const store: Record<string, unknown> = {};
  jest.spyOn(Settings, 'get').mockImplementation((key) => store[key]);
  jest.spyOn(Settings, 'set').mockImplementation((obj) => {
    Object.assign(store, obj);
  });
  let tree!: ReactTestRenderer;
  const page = <HomeScreen onDismiss={() => {}} onPrice={() => {}} />;
  await act(async () => {
    tree = renderer.create(page);
  });
  const text = () =>
    tree.root
      .findAllByType(Text)
      .map((t) => [t.props.children].flat().join(''))
      .join('|');
  expect(text()).toContain('Добавьте первый предмет');
  expect(text()).toContain('38 мин');
  expect(text()).toContain('39 мин 12 с');
  expect(text()).toContain('Загрузка|12 с');
  expect(text()).toContain('Посещено областей|1');
  expect(text()).toContain('Проверок цены|47');
  expect(text()).not.toMatch(/profit|breakdown|Trades handled/i);
  await act(async () => {
    tree.unmount();
  });
  await act(async () => {
    tree = renderer.create(
      <HomeScreen
        draft={{
          url,
          query: {
            query: { status: { option: 'any' }, type: 'Emerald', stats: [] },
            sort: { price: 'asc' },
          },
          checked: 1234,
          price: 10,
          currency: 'divine',
          name: 'Emerald',
          icon: 'https://web.poecdn.com/image/a',
        }}
        onDismiss={() => {}}
        onPrice={() => {}}
      />,
    );
  });
  await act(async () => {
    tree.root
      .findAllByType(TextInput)
      .find((n) => n.props.placeholder === 'Целевая цена')!
      .props.onChangeText('8');
  });
  let finish!: (allowed: boolean) => void;
  jest.mocked(watchNotifications).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => {
    tree.root.findByProps({ label: 'Добавить в список' }).props.press();
  });
  expect(readWatch('poe2', league)[0].target).toBe(8);
  expect(text()).toContain('✓ Сохранено Emerald');
  await act(async () => finish(true));
  await act(async () => {
    tree.root
      .findByProps({ accessibilityLabel: 'Фильтр продавцов: Продавцы. Изменить' })
      .props.onPress();
  });
  await act(async () => {
    tree.root.findByProps({ accessibilityLabel: 'Выкуп' }).props.onPress();
  });
  expect(readWatch('poe2', league)[0]).toMatchObject({
    sellerStatus: 'securable',
    price: 15,
    target: 8,
  });
  expect(text()).toContain('Минимум');
  act(() => tree.root.findByProps({ label: 'Выкл.' }).props.press());
  expect(store['ew.watchSound']).toBe(true);
  expect(text()).toContain('♪ Вкл.');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  act(() => tree.root.findByProps({ label: '⌂ К торговле ↗' }).props.press());
  expect(open).toHaveBeenCalledWith(url);
  act(() => tree.root.findByProps({ label: 'Раз в минуту' }).props.press());
  expect(store['ew.watchFast']).toBe(true);
  act(() => tree.root.findByProps({ label: 'Живой поиск ↗' }).props.press());
  expect(open).toHaveBeenCalledWith(url + '/live');
  open.mockRestore();
  act(() => tree.root.findByProps({ label: 'Раз в 5 мин' }).props.press());
  expect(store['ew.watchFast']).toBe(false);
  expect(text()).toContain('Выкуп ▾');
  expect(readWatch('poe1', league)).toEqual([]);
  await act(async () => {
    tree.unmount();
    tree = renderer.create(page);
  });
  expect(tree.root.findByType(Image).props.source.uri).toContain('/image/a');
  await act(async () => {
    tree.unmount();
  });
  const permission = jest.mocked(watchNotifications);
  permission.mockResolvedValue(false);
  await act(async () => {
    tree = renderer.create(page);
  });
  expect(text()).toContain('Настроить уведомления о цене');
  act(() =>
    tree.root
      .findByProps({ accessibilityLabel: 'Открыть настройки уведомлений' })
      .props.onPress(),
  );
  expect(openSystemSettings).toHaveBeenCalledWith('notifications');
  await act(async () => {
    tree.root.findByProps({ label: 'Уже разрешено · Скрыть' }).props.press();
  });
  expect(permission).toHaveBeenLastCalledWith(false);
  expect(text()).not.toContain('Настроить уведомления о цене');
  expect(store['ew.hideWatchReminder']).toBe(true);
  await act(async () => {
    tree.unmount();
  });
  permission.mockResolvedValue(true);
  await act(async () => {
    tree = renderer.create(page);
  });
  expect(store['ew.hideWatchReminder']).toBe(false);
  await act(async () => {
    tree.unmount();
  });
  jest.restoreAllMocks();
});

it('welcomes a new session without empty counters or forms', async () => {
  jest.mocked(homeActivity).mockResolvedValueOnce({ day: 123, checks: 0, areas: {} });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<HomeScreen onDismiss={() => {}} onPrice={() => {}} />);
  });
  const copy = tree.root
    .findAllByType(Text)
    .map((t) => t.props.children)
    .join('|');
  expect(copy).toContain('Начните игру');
  expect(copy).not.toMatch(/0 мин|Daily profit|Save totals/);
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  await act(async () => tree.unmount());
});

it.each([
  [
    'poe1',
    'Bone Crypt',
    237,
    '3 мин 57 с',
    'Alpine Plateau Hideout',
    42,
    '42 с',
    0,
    '4 мин 39 с',
  ],
  [
    'poe2',
    'The Bone Pits',
    142,
    '2 мин 22 с',
    'Bloodreaver Manor Hideout',
    131,
    '2 мин 11 с',
    5,
    '4 мин 38 с',
  ],
] as const)(
  'shows %s area time separately from total foreground time',
  async (game, area, seconds, expected, hideout, homeSeconds, homeTime, other, total) => {
    mockSelectedGame = game;
    jest.mocked(homeActivity).mockResolvedValueOnce({
      day: 123,
      checks: 0,
      areas: {
        [area]: seconds,
        [hideout]: homeSeconds,
        ...(other ? { 'Other areas': other } : {}),
      },
    });
    let tree!: ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(<HomeScreen onDismiss={() => {}} onPrice={() => {}} />);
      });
      expect(homeActivity).toHaveBeenLastCalledWith(game);
      const copy = tree.root
        .findAllByType(Text)
        .map((t) => t.props.children)
        .join('|');
      expect(copy).toContain('В игре|' + total);
      expect(copy).toContain('Посещено областей|1');
      expect(copy).toContain('Время на картах|' + total + '|' + area + '|' + expected);
      expect(copy).toContain('В областях ' + expected);
      expect(copy).toContain(hideout + '|' + homeTime);
      if (other) expect(copy).toContain('Другие области|5 с');
    } finally {
      mockSelectedGame = 'poe2';
      await act(async () => tree?.unmount());
    }
  },
);

it('keeps fractional foreground seconds in the daily total and map rows consistent', () => {
  expect(displayAreas({ 'Other areas': 20.3332, 'Chimeral Wetlands': 22.9547 })).toEqual({
    'Other areas': 20,
    'Chimeral Wetlands': 23,
  });
  expect(displayAreas({ A: 0.1 })).toEqual({});
});

it('rounds a single live visit consistently in the banner and daily row', async () => {
  jest.mocked(homeActivity).mockResolvedValueOnce({
    day: 123,
    checks: 0,
    area: 'The Sarn Encampment',
    areaLevel: 33,
    visitSeconds: 17.73,
    areas: { 'The Sarn Encampment': 17.73, 'Other areas': 9.4 },
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<HomeScreen onDismiss={() => {}} onPrice={() => {}} />);
  });
  const copy = tree.root
    .findAllByType(Text)
    .map((t) => t.props.children)
    .join('|');
  expect(copy).toContain('18 с за посещение');
  expect(copy).toContain('The Sarn Encampment|18 с');
  expect(copy).toContain('В игре|27 с');
  await act(async () => tree.unmount());
});

it('bounds the scrolling map history and ranks all entries by time', async () => {
  jest.mocked(homeActivity).mockResolvedValueOnce({
    day: 123,
    checks: 0,
    areas: {
      'Manor Hideout': 2700,
      Steppe: 360,
      Woodland: 300,
      Atlas: 240,
      Backwash: 180,
      Reservoir: 120,
      Mire: 60,
      Loading: 12,
    },
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<HomeScreen onDismiss={() => {}} onPrice={() => {}} />);
  });
  const text = () =>
    tree.root
      .findAllByType(Text)
      .map((t) => t.props.children)
      .join('|');
  try {
    const list = tree.root.findByProps({ testID: 'map-times' });
    expect(list.props.style.height).toBe(210);
    expect(list.props.showsVerticalScrollIndicator).toBe(true);
    expect(text()).toContain(
      'Время на картах|1 ч 6 мин 12 с|Manor Hideout|45 мин|Steppe|6 мин|Woodland|5 мин|Atlas|4 мин|Backwash|3 мин|Reservoir|2 мин|Mire|1 мин|Загрузка|12 с',
    );
    expect(text()).toContain('В областях 21 мин|Другое время 45 мин 12 с');
  } finally {
    await act(async () => tree.unmount());
  }
});

it('alerts once when an Instant Mageblood listing reaches 348 divine', async () => {
  const store: Record<string, unknown> = {};
  jest.spyOn(Settings, 'get').mockImplementation((key) => store[key]);
  jest.spyOn(Settings, 'set').mockImplementation((obj) => {
    Object.assign(store, obj);
  });
  jest.mocked(notifyWatch).mockClear();
  const check = async (price: number) => {
    saveWatch('poe2', league, [
      {
        url,
        name: 'Mageblood',
        seller: 'Example#1234',
        icon: '/gen/image/test.png',
        resultUrl: url + 'new',
        price,
        currency: 'divine',
        checked: Date.now(),
        sellerStatus: 'securable',
        target: 348,
        targetCurrency: 'divine',
      },
    ]);
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };
  await check(349);
  expect(notifyWatch).not.toHaveBeenCalled();
  jest.mocked(watchNotifications).mockResolvedValueOnce(false);
  await check(348);
  expect(notifyWatch).not.toHaveBeenCalled();
  jest.mocked(notifyWatch).mockResolvedValueOnce(false);
  await check(348);
  expect(notifyWatch).toHaveBeenCalledTimes(1);
  jest.mocked(notifyWatch).mockClear();
  await check(348);
  expect(notifyWatch).toHaveBeenCalledWith({
    name: 'Mageblood',
    seller: 'Example#1234',
    ask: '348 divine',
    target: '348 divine',
    league,
    icon: 'https://web.poecdn.com/gen/image/test.png',
    url: url + 'new',
    sound: false,
  });
  await check(347);
  expect(notifyWatch).toHaveBeenCalledTimes(1);
  store['ew.watchSound'] = true;
  await check(349);
  await check(347);
  expect(notifyWatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ sound: true, ask: '347 divine' }),
  );
  expect(notifyWatch).toHaveBeenCalledTimes(2);
  jest.restoreAllMocks();
});
