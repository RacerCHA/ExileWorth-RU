import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { DEFAULT_SETTINGS, type Game } from '@vaaluation/shared-types';
import { SettingsProvider } from '../src/state/SettingsContext';
import { PriceCheckScreen } from '../src/screens/PriceCheckScreen';
import { CurrencyScreen } from '../src/screens/CurrencyScreen';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { TradeScreen } from '../src/screens/TradeScreen';
import { OverlayRoot } from '../src/overlay/OverlayRoot';
import { PriceCheckOverlay } from '../src/overlay/PriceCheckOverlay';
import { setOverlayContentHeight } from '../src/native/VLOverlay';
import { LeaguePicker } from '../src/components/LeaguePicker';

const mockLeague = 'Conquerors of Wraeclast';
const mockSettings = {
  ...DEFAULT_SETTINGS,
  game: 'poe2',
  leagueId: 'Covens',
  poe2LeagueId: mockLeague,
  tradeWhispersEnabled: true,
};
let mockBroadcast: (json: string) => void;
jest.mock('../src/native/VLSettings', () => ({
  loadSettings: async () => mockSettings,
  saveSettingsJSON: async (json: string) => mockBroadcast(json),
}));
jest.mock('../src/native/VLEvents', () => ({
  onShowTrades: () => () => {},
  onItemCopied: () => () => {},
  onSettingsChanged: (handler: typeof mockBroadcast) => {
    mockBroadcast = handler;
    return () => {};
  },
}));
jest.mock('../src/native/VLLog', () => ({ log: () => {} }));
jest.mock('../src/native/VLHotkeys', () => ({
  applyHotkeysFromSettings: async () => ({}),
  cancelCapture: () => {},
}));
jest.mock('../src/hooks/usePermissions', () => ({
  usePermissions: () => ({ status: null }),
}));
jest.mock('../src/hooks/useLoginItem', () => ({
  useLoginItem: () => ({ status: null, error: null }),
}));
jest.mock('../src/hooks/useUpdates', () => ({ useUpdates: () => ({ status: null }) }));
jest.mock('../src/native/VLTrade', () => ({
  consumePendingShowTrades: async () => false,
  onLogLines: () => () => {},
  drainPendingLogLines: async () =>
    [mockLeague, 'Standard', 'Covens'].map(
      (league, index) =>
        `2026/12/11 10:00:00 1 2 [INFO Client 3] @From Buyer${index}: Hi, I would like to buy your Orb listed for 2 exalted in ${league}`,
    ),
}));
jest.mock('../src/services/trade', () => ({
  getTradeClient: (game: Game) => ({
    getLeagues: async () =>
      ['Standard', game === 'poe2' ? mockLeague : 'Covens'].map((id) => ({
        id,
        text: id,
      })),
  }),
  getCurrencyHistoryClient: (game: Game) => ({
    game,
    latestHour: () => 1797123600000,
    markets: async () => [],
  }),
  getMarketCatalog: async () => ({ item: () => ({ icon: null }) }),
}));

it('keeps all four Mac pages on the selected league across local and overlay changes', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <SettingsProvider>
        <PriceCheckScreen />
        <TradeScreen onHistory={() => {}} />
        <CurrencyScreen />
        <SettingsScreen />
      </SettingsProvider>,
    );
  });
  const text = (screen: React.ElementType) =>
    tree.root
      .findByType(screen)
      .findAll((n) => (n.type as unknown) === 'Text')
      .map((n) => [n.props.children].flat().join(''))
      .join('\n');
  function verify(league: string, buyer: string) {
    expect(tree.root.findByType(LeaguePicker).props.selected).toBe(league);
    expect(text(CurrencyScreen)).toContain(league + ' · 0 items');
    expect(text(TradeScreen)).toContain(buyer);
    const selected = tree.root
      .findByType(SettingsScreen)
      .findAll(
        (n) =>
          n.props.accessibilityState?.selected === true &&
          n.props.accessibilityRole === 'radio',
        { deep: false },
      );
    expect(selected.map((n) => n.props.accessibilityLabel)).toEqual([league]);
    if (league !== 'Covens') expect(text(SettingsScreen)).not.toContain('Covens');
  }
  verify(mockLeague, 'Buyer0');
  await act(async () => tree.root.findByType(LeaguePicker).props.onChange('Standard'));
  verify('Standard', 'Buyer1');
  await act(async () => mockBroadcast(JSON.stringify({ ...mockSettings, game: 'poe1' })));
  verify('Covens', 'Buyer2');
  await act(async () => mockBroadcast(JSON.stringify(mockSettings)));
  verify(mockLeague, 'Buyer0');
  await act(async () =>
    mockBroadcast(JSON.stringify({ ...mockSettings, poe2LeagueId: 'Standard' })),
  );
  verify('Standard', 'Buyer1');
  act(() => tree.unmount());
});

jest.mock('../src/overlay/PriceCheckOverlay', () => ({ PriceCheckOverlay: () => null }));
jest.mock('../src/native/VLOverlay', () => ({ setOverlayContentHeight: jest.fn() }));

it('gives the full league its own row in the measured overlay header', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<OverlayRoot />);
  });
  const label = tree.root.findByProps({ testID: 'overlay-league' });
  expect(label.props.children).toBe(mockLeague);
  expect(label.props.numberOfLines).toBeUndefined();
  expect(label.props.style.maxWidth).toBeUndefined();
  expect(label.parent?.props.style.flexDirection).not.toBe('row');
  act(() => tree.root.findByType(PriceCheckOverlay).props.onContentHeight(260));
  act(() => label.parent?.props.onLayout({ nativeEvent: { layout: { height: 58 } } }));
  expect(setOverlayContentHeight).toHaveBeenLastCalledWith(318);
  await act(async () => mockBroadcast(JSON.stringify({ ...mockSettings, game: 'poe1' })));
  expect(tree.root.findByProps({ testID: 'overlay-league' }).props.children).toBe(
    'Covens',
  );
  act(() => tree.unmount());
});
