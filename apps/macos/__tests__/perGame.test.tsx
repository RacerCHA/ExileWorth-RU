import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import type { Game } from '@vaaluation/shared-types';
import { settingsFromJSON } from '../src/state/mergeSettings';
// jest.mock below is hoisted above these imports, so the hooks see the mocks.
import { useTradeRequests } from '../src/hooks/useTradeRequests';
import { historyFromJSON, useTradeHistory } from '../src/hooks/useTradeHistory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The native trade module, mocked: one mockPending buffer and one history file per game.
const mockPending: Record<Game, string[]> = { poe1: [], poe2: [] };
const mockFiles: Record<Game, string | null> = { poe1: null, poe2: null };
const mockAppended: { game: Game; entry: { game?: Game } }[] = [];
const mockLive: { listener: ((lines: string[], game: Game) => void) | null } = {
  listener: null,
};

jest.mock('../src/native/VLTrade', () => ({
  drainPendingLogLines: (game: Game) => Promise.resolve(mockPending[game]),
  onLogLines: (handler: (lines: string[], game: Game) => void) => {
    mockLive.listener = handler;
    return () => {
      if (mockLive.listener === handler) mockLive.listener = null;
    };
  },
  appendTradeHistory: (game: Game, entry: { game?: Game }) => {
    mockAppended.push({ game, entry });
    return Promise.resolve();
  },
  loadTradeHistory: (game: Game) => Promise.resolve(mockFiles[game]),
  saveTradeHistory: (game: Game, json: string) => {
    mockFiles[game] = json;
    return Promise.resolve();
  },
  clearTradeHistory: (game: Game) => {
    mockFiles[game] = null;
    return Promise.resolve();
  },
}));
jest.mock('../src/native/VLLog', () => ({ log: () => {} }));

const whisper = (name: string, item: string, price: string) =>
  `2026/12/11 10:00:00 1 2 [INFO Client 3] @From ${name}: Hi, I would like to buy your ${item} listed for ${price} in Standard (stash tab "Shop"; position: left 1, top 1)`;

const flush = () => act(async () => Promise.resolve());

describe('trade requests per game', () => {
  let requests: ReturnType<typeof useTradeRequests>;
  let tree: ReactTestRenderer;
  function Probe({ game, league }: { game: Game; league?: string }) {
    requests = useTradeRequests(true, game, league);
    return null;
  }

  beforeEach(() => {
    mockPending.poe1 = [whisper('Exile1', 'Tabula Rasa', '5 chaos')];
    mockPending.poe2 = [whisper('Exile2', 'Ingenuity', '3 exalted')];
    mockAppended.length = 0;
  });
  afterEach(() => act(() => tree.unmount()));

  it('shows only the chosen game and starts over on a switch', async () => {
    act(() => {
      tree = renderer.create(<Probe game="poe1" />);
    });
    await flush();
    expect(requests.requests.map((entry) => entry.request.character)).toEqual(['Exile1']);

    // A live whisper from the PoE 2 log never reaches the PoE 1 list.
    act(() => mockLive.listener!([whisper('Other', 'Mirror', '1 divine')], 'poe2'));
    expect(requests.requests.map((entry) => entry.request.character)).toEqual(['Exile1']);

    act(() => tree.update(<Probe game="poe2" />));
    await flush();
    expect(requests.requests.map((entry) => entry.request.character)).toEqual(['Exile2']);

    act(() => mockLive.listener!([whisper('Late', 'Tabula Rasa', '1 chaos')], 'poe1'));
    expect(requests.requests).toHaveLength(1);
  });

  it('keeps sent and received requests distinct for the same player', async () => {
    const league = 'Conquerors of Wraeclast';
    const received = whisper('Player', 'Orb', '2 exalted').replace('Standard', league);
    const sent = received.replace('@From', '@To');
    act(() => {
      tree = renderer.create(<Probe game="poe2" league={league} />);
    });
    await flush();
    act(() => mockLive.listener!([received], 'poe2'));
    act(() =>
      mockLive.listener!(
        [sent, sent.replace(league, 'Standard'), sent.replace(/Hi,.*/, 'Thanks!')],
        'poe2',
      ),
    );
    expect(requests.requests.map((e) => e.request.direction)).toEqual([
      'outgoing',
      'incoming',
    ]);
    act(() => requests.markDone(requests.requests[0]!.id));
    expect(requests.requests.map((e) => e.request.direction)).toEqual(['incoming']);
  });

  it('switches between Conquerors and Standard without losing pending requests', async () => {
    const league = 'Conquerors of Wraeclast';
    mockPending.poe2.push(
      whisper('Buyer', 'Orb', '2 exalted').replace('Standard', league),
    );
    act(() => {
      tree = renderer.create(<Probe game="poe2" league={league} />);
    });
    await flush();
    expect(requests.requests.map((e) => e.request.character)).toEqual(['Buyer']);
    act(() => tree.update(<Probe game="poe2" league="Standard" />));
    expect(requests.requests.map((e) => e.request.character)).toEqual(['Exile2']);
  });

  it('shows and clears Russian requests under the matching trade league only', async () => {
    mockPending.poe2.push(
      '2026/12/11 10:00:00 1 2 [INFO Client 3] @От кого Игрок: Здравствуйте, хочу купить у вас Тяжёлый ремень за 1 chaos в лиге Завоеватели Рэкласта (секция "ТЦ"; позиция: 11 столбец, 5 ряд).',
    );
    act(() => {
      tree = renderer.create(<Probe game="poe2" league="Conquerors of Wraeclast" />);
    });
    await flush();
    expect(requests.requests.map((e) => e.request.character)).toEqual(['Игрок']);
    act(() => requests.clear());
    expect(requests.requests).toHaveLength(0);
    act(() => tree.update(<Probe game="poe2" league="Standard" />));
    expect(requests.requests.map((e) => e.request.character)).toEqual(['Exile2']);
  });

  it('records a handled request in its own game history', async () => {
    act(() => {
      tree = renderer.create(<Probe game="poe2" />);
    });
    await flush();
    act(() => requests.markDone(requests.requests[0]!.id));
    expect(mockAppended).toHaveLength(1);
    expect(mockAppended[0]!.game).toBe('poe2');
    expect(mockAppended[0]!.entry.game).toBe('poe2');
  });
});

describe('trade history per game', () => {
  let history: ReturnType<typeof useTradeHistory>;
  let tree: ReactTestRenderer;
  function Probe({ game }: { game: Game }) {
    history = useTradeHistory(game);
    return null;
  }
  const entry = (id: string, game?: Game) => ({
    id,
    completedAt: '2026-12-11T10:00:00.000Z',
    request: { character: id },
    ...(game ? { game } : {}),
  });

  afterEach(() => act(() => tree.unmount()));

  it('loads each game from its own file and keeps older entries as PoE 1', async () => {
    mockFiles.poe1 = JSON.stringify([entry('old'), entry('new1', 'poe1')]);
    mockFiles.poe2 = JSON.stringify([entry('new2', 'poe2')]);
    act(() => {
      tree = renderer.create(<Probe game="poe1" />);
    });
    await flush();
    expect(history.entries.map((item) => item.id)).toEqual(['old', 'new1']);

    act(() => tree.update(<Probe game="poe2" />));
    // The other game's entries are never shown, not even before loading.
    expect(history.entries).toEqual([]);
    await flush();
    expect(history.entries.map((item) => item.id)).toEqual(['new2']);

    act(() => history.clear());
    expect(mockFiles.poe2).toBeNull();
    expect(mockFiles.poe1).not.toBeNull();
  });

  it('drops entries that name the other game', () => {
    const json = JSON.stringify([entry('a', 'poe2'), entry('b'), entry('c', 'poe1')]);
    expect(historyFromJSON(json, 'poe1').map((item) => item.id)).toEqual(['b', 'c']);
    expect(historyFromJSON(json, 'poe2').map((item) => item.id)).toEqual(['a']);
    expect(historyFromJSON('{oops', 'poe1')).toEqual([]);
  });
});

describe('per-game settings', () => {
  it('keeps the PoE 2 seller filter apart and drops invalid values', () => {
    const settings = settingsFromJSON(
      JSON.stringify({ listingStatus: 'online', poe2ListingStatus: 'available' }),
    );
    expect(settings.listingStatus).toBe('online');
    expect(settings.poe2ListingStatus).toBe('available');
    expect(
      settingsFromJSON(JSON.stringify({ poe2ListingStatus: 'everything' }))
        .poe2ListingStatus,
    ).toBeNull();
  });

  it('reads settings saved before PoE 2 support as PoE 1 with no PoE 2 choices', () => {
    const settings = settingsFromJSON(JSON.stringify({ leagueId: 'Covens' }));
    expect(settings.game).toBe('poe1');
    expect(settings.leagueId).toBe('Covens');
    expect(settings.poe2LeagueId).toBeNull();
    expect(settings.poe2ListingStatus).toBeNull();
  });
});
