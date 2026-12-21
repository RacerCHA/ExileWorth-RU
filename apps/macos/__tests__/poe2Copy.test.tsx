import React from 'react';
import { NativeModules } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { TradeClient, StatIndex, BaseTypeIndex } from '@vaaluation/trade-client';
import type { Game, ListingStatus } from '@vaaluation/shared-types';
import type { ItemCopiedPayload } from '../src/native/VLEvents';
// jest.mock below is hoisted above these imports, so the overlay sees the mocks.
import { openSystemSettings } from '../src/native/VLPermissions';
jest.mock('../src/native/VLPermissions', () => ({ openSystemSettings: jest.fn() }));
import { PriceCheckOverlay } from '../src/overlay/PriceCheckOverlay';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// This app has no Node typings; the test itself runs in Node.
declare global {
  const __dirname: string;
}
interface NodeFs {
  readFileSync(path: string, encoding: 'utf8'): string;
}
interface NodePath {
  join(...parts: string[]): string;
}

/** Every trade-site call, with the game whose client made it. */
let mockTrade: TradeClient | undefined;
const mockCalls: { game: Game; method: string; query?: unknown }[] = [];
const mockCopy: { handler: ((payload: ItemCopiedPayload) => void) | null } = {
  handler: null,
};

jest.mock('../src/services/trade', () => {
  // Real PoE 2 catalogues, recorded from the live trade2 API.
  const fs = jest.requireActual<NodeFs>('fs');
  const path = jest.requireActual<NodePath>('path');
  const client = jest.requireActual('@vaaluation/trade-client');
  const validate = jest.requireActual('../../../packages/trade-client/src/validate');
  const fixture = (name: string) =>
    JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '../../../packages/trade-client/test/fixtures/poe2', name),
        'utf8',
      ),
    );
  const stats = new client.StatIndex(
    validate.parseStatGroups(fixture('stats-response.json')),
    {
      game: 'poe2',
    },
  );
  const baseTypes = new client.BaseTypeIndex([
    ...client.parseItemCatalog(fixture('items-response.json')),
    { entries: [{ type: 'Heavy Belt' }] },
  ]);
  return {
    getTradeClient: (game: Game) =>
      mockTrade ?? {
        quoteExchangeItem: () => {
          mockCalls.push({ game, method: 'quote' });
          return Promise.resolve(null);
        },
        getStatIndex: () => {
          mockCalls.push({ game, method: 'stats' });
          return Promise.resolve(stats);
        },
        getBaseTypeIndex: () => Promise.resolve(baseTypes),
        search: (_league: string, query: unknown) => {
          mockCalls.push({ game, method: 'search', query });
          if (
            ['Skyfall', 'Healing Runes'].includes(
              (query as { query: { type: string } }).query.type,
            )
          )
            return Promise.resolve({ id: 'runegem', result: ['match'], total: 1 });
          return Promise.resolve({ id: 'q', result: [], total: 0 });
        },
        fetchListings: (_ids: string[], id: string) =>
          Promise.resolve(
            id === 'runegem'
              ? [{ listing: { price: { amount: 1, currency: 'exalted' } } }]
              : [],
          ),
        currencyRates: () => Promise.resolve(new Map()),
      },
  };
});
jest.mock('../src/native/VLEvents', () => ({
  onHotkey: () => () => {},
  onItemCopied: (handler: (payload: ItemCopiedPayload) => void) => {
    mockCopy.handler = handler;
    return () => {
      if (mockCopy.handler === handler) mockCopy.handler = null;
    };
  },
}));
jest.mock('../src/native/VLLog', () => ({ log: () => {} }));

const ring = jest
  .requireActual<NodeFs>('fs')
  .readFileSync(
    jest
      .requireActual<NodePath>('path')
      .join(
        __dirname,
        '../../../packages/item-parser/test/fixtures/poe2-rare-ring-advanced.txt',
      ),
    'utf8',
  );
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
};
/** All text on screen, with split string children joined. */
function screenText(tree: ReactTestRenderer): string {
  return tree.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''))
    .join('\n');
}

function Overlay({ game, status }: { game: Game; status: ListingStatus }) {
  return (
    <PriceCheckOverlay
      league="Standard"
      leagueError={null}
      game={game}
      listingStatus={status}
      onListingStatusChange={() => {}}
      onContentHeight={() => {}}
    />
  );
}

describe('a PoE 2 item copied while PoE 1 is chosen', () => {
  let tree: ReactTestRenderer;
  beforeEach(() => {
    mockCalls.length = 0;
  });
  afterEach(() => act(() => tree.unmount()));

  it('prices a copy delivered before the price panel mounted', async () => {
    const previous = NativeModules.VLOverlay;
    const takeScan = jest.fn().mockResolvedValueOnce({
      text: 'Item Class: Belts\nRarity: Normal\nHeavy Belt\n--------\nItem Level: 82',
      game: 'poe2',
      persistent: false,
      switched: false,
    });
    NativeModules.VLOverlay = { takeScan };
    try {
      act(() => {
        tree = renderer.create(<Overlay game="poe2" status="securable" />);
      });
      await flush();
      expect(mockCalls.filter((c) => c.method === 'search')).toHaveLength(1);
      expect(screenText(tree)).toContain('Heavy Belt');
      act(() =>
        mockCopy.handler!({
          text: ring,
          persistent: false,
          game: 'poe2',
          switched: false,
        }),
      );
      await flush();
      expect(takeScan).toHaveBeenCalledTimes(2);
    } finally {
      NativeModules.VLOverlay = previous;
    }
  });

  it('displays the Russian copy while searching for the canonical base', async () => {
    act(() => {
      tree = renderer.create(<Overlay game="poe2" status="securable" />);
    });
    await flush();
    const text =
      'Класс предмета: Ремни\r\nРедкость: Обычный\r\nТяжёлый ремень\r\n--------\r\nУровень предмета: 82';
    act(() =>
      mockCopy.handler!({ text, persistent: false, game: 'poe2', switched: false }),
    );
    await flush();
    expect(screenText(tree)).toContain('Тяжёлый ремень');
    expect(screenText(tree)).toContain('Ур. предм. 82');
    expect(mockCalls.find((c) => c.method === 'search')?.query).toMatchObject({
      query: {
        type: 'Heavy Belt',
        filters: { type_filters: { filters: { rarity: { option: 'normal' } } } },
      },
    });
  });

  it.each([
    ['Normal', 'Heavy Belt'],
    ['Magic', 'Heavy Belt of the Titan'],
  ])('prices a %s Heavy Belt by exact base and rarity', async (rarity, name) => {
    act(() => {
      tree = renderer.create(<Overlay game="poe2" status="securable" />);
    });
    await flush();
    const text = `Item Class: Belts\nRarity: ${rarity}\n${name}\n--------\nItem Level: 82`;
    act(() =>
      mockCopy.handler!({ text, persistent: false, game: 'poe2', switched: false }),
    );
    await flush();
    expect(mockCalls.find((c) => c.method === 'search')?.query).toMatchObject({
      query: {
        type: 'Heavy Belt',
        filters: {
          type_filters: { filters: { rarity: { option: rarity.toLowerCase() } } },
        },
      },
    });
  });

  it('keeps the overlay height while item filters scroll and resizes again after closing', async () => {
    const report = jest.fn();
    act(() => {
      tree = renderer.create(
        <PriceCheckOverlay
          league="Standard"
          leagueError={null}
          game="poe2"
          listingStatus="securable"
          onListingStatusChange={() => {}}
          onContentHeight={report}
        />,
      );
    });
    await flush();
    act(() =>
      mockCopy.handler!({
        text: 'Item Class: Belts\nRarity: Normal\nHeavy Belt\n--------\nItem Level: 82',
        persistent: false,
        game: 'poe2',
        switched: false,
      }),
    );
    await flush();
    const measure = (height: number) =>
      act(() => {
        tree.root
          .findAll((node) => !!node.props.onContentSizeChange)[0]!
          .props.onContentSizeChange(380, height);
      });
    const toggle = () =>
      act(() => {
        tree.root
          .findByProps({ accessibilityLabel: 'Настроить фильтры предмета' })
          .props.onPress();
      });
    act(() => {
      tree.root
        .findAll((node) => !!node.props.onLayout)[0]!
        .props.onLayout({ nativeEvent: { layout: { height: 46 } } });
    });
    measure(260);
    expect(report).toHaveBeenLastCalledWith(306);
    toggle();
    measure(840);
    expect(report).toHaveBeenLastCalledWith(306);
    toggle();
    measure(280);
    expect(report).toHaveBeenLastCalledWith(326);
  });

  it('waits for the switch, then prices it on PoE 2 only', async () => {
    act(() => {
      tree = renderer.create(<Overlay game="poe1" status="available" />);
    });
    await flush();
    act(() =>
      mockCopy.handler!({ text: ring, persistent: false, game: 'poe2', switched: true }),
    );
    await flush();
    // Still PoE 1 here: nothing may reach the PoE 1 trade site.
    expect(mockCalls).toEqual([]);
    expect(screenText(tree)).toContain('Предмет из Path of Exile 2');

    act(() => tree.update(<Overlay game="poe2" status="securable" />));
    await flush();
    expect(mockCalls.length).toBeGreaterThan(0);
    expect(mockCalls.every((call) => call.game === 'poe2')).toBe(true);
    const search = mockCalls.find((call) => call.method === 'search');
    expect(search?.query).toMatchObject({ query: { status: { option: 'securable' } } });
  });

  it('prices a copy from the chosen game straight away', async () => {
    act(() => {
      tree = renderer.create(<Overlay game="poe2" status="securable" />);
    });
    await flush();
    act(() =>
      mockCopy.handler!({ text: ring, persistent: false, game: 'poe2', switched: false }),
    );
    await flush();
    expect(
      mockCalls.some((call) => call.method === 'search' && call.game === 'poe2'),
    ).toBe(true);
    expect(screenText(tree)).not.toContain('Предмет из');
    expect(screenText(tree)).toContain('Vortex Loop');
    act(() =>
      mockCopy.handler!({
        text: '',
        persistent: false,
        game: 'poe2',
        switched: false,
        rewards: ['6x Arcanist’s Etcher', '1x Greater Resolve Rune'],
      }),
    );
    await flush();
    expect(screenText(tree)).not.toContain('Vortex Loop');
    expect(screenText(tree)).toContain('Комбинации рун');
    act(() =>
      mockCopy.handler!({
        text: '',
        persistent: false,
        game: 'poe2',
        switched: false,
        rewards: [
          'Support: Healing Runes',
          'Skill Level 17: SKYFALL',
          'Skill: truncated',
        ],
      }),
    );
    await flush();
    expect(screenText(tree)).toContain('L17 · Skyfall');
    expect(screenText(tree)).toContain('Healing Runes');
    expect(screenText(tree).match(/★ ЛУЧШЕЕ/g)).toHaveLength(2);
    expect(
      mockCalls.filter((c) => c.method === 'search').map((c) => c.query),
    ).toContainEqual(
      expect.objectContaining({
        query: expect.objectContaining({
          type: 'Skyfall',
          filters: { misc_filters: { filters: { gem_level: { min: 17, max: 17 } } } },
        }),
      }),
    );
    act(() =>
      mockCopy.handler!({
        text: '',
        persistent: false,
        game: 'poe2',
        switched: false,
        rewards: [],
      }),
    );
    await flush();
    expect(screenText(tree)).not.toContain('Комбинации рун');
    expect(screenText(tree)).toContain('Предмет не скопирован');
    expect(screenText(tree)).toContain('Копирование предметов');
    expect(screenText(tree)).not.toContain('комбинации рун');
    act(() =>
      mockCopy.handler!({
        text: '',
        persistent: false,
        game: 'poe2',
        switched: false,
        needsScreenAccess: true,
      }),
    );
    await flush();
    expect(screenText(tree)).toContain('всплывающей подсказки');
    expect(screenText(tree)).toContain('Запись экрана нужна только для распознавания');
    act(() =>
      tree.root
        .findByProps({
          accessibilityLabel: 'Открыть настройки записи экрана и системного звука',
        })
        .props.onPress(),
    );
    expect(openSystemSettings).toHaveBeenCalledWith('screenRecording');
    act(() =>
      mockCopy.handler!({ text: ring, persistent: false, game: 'poe2', switched: false }),
    );
    await flush();
    expect(screenText(tree)).not.toContain('Настройки записи экрана');
    expect(screenText(tree)).not.toContain('Предмет не скопирован');
    expect(screenText(tree)).toContain('Vortex Loop');
  });
});

describe('Mac overlay trade cooldowns', () => {
  let tree: ReactTestRenderer;
  afterEach(() => {
    act(() => tree.unmount());
    mockTrade = undefined;
    jest.useRealTimers();
  });
  it('keeps the first offers visible while the optional second page stalls and fails', async () => {
    let finish!: () => void;
    const stalled = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const ids = Array.from({ length: 11 }, (_, i) => String(i));
    const client = new TradeClient({
      game: 'poe2',
      userAgent: 'test',
      fetch: async (url) => {
        if (url.endsWith('/data/stats'))
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            text: async () =>
              JSON.stringify({ result: [{ label: 'Explicit', entries: [] }] }),
          };
        const path = url.split('?')[0]!;
        let body: unknown = { result: [] };
        if (path.endsWith('/data/items'))
          body = { result: [{ entries: [{ type: 'Heavy Belt' }] }] };
        if (path.includes('/search/')) body = { id: 'belt', result: ids, total: 11 };
        if (path.includes('/fetch/'))
          body = {
            result: [
              {
                id: '0',
                item: {},
                listing: {
                  account: { name: 'SellerNow' },
                  price: { amount: 42, currency: 'chaos' },
                },
              },
            ],
          };
        if (path.endsWith('/fetch/10')) {
          await stalled;
          throw new Error('offline');
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          text: async () => JSON.stringify(body),
        };
      },
    });
    mockTrade = client;
    const pages = jest.spyOn(client, 'fetchListings');
    await act(async () => {
      tree = renderer.create(<Overlay game="poe2" status="securable" />);
    });
    await act(async () => {
      mockCopy.handler!({
        text: 'Item Class: Belts\nRarity: Normal\nHeavy Belt\n--------\nItem Level: 82',
        persistent: false,
        game: 'poe2',
        switched: false,
      });
    });
    expect(pages).toHaveBeenCalledTimes(2);
    expect(screenText(tree)).toContain('SellerNow');
    await act(async () => {
      finish();
    });
    expect(screenText(tree)).toContain('SellerNow');
  });
  it.each(['poe1', 'poe2'] as const)(
    'waits and retries the same category search once in %s',
    async (game) => {
      jest.useFakeTimers();
      const type = game === 'poe2' ? 'Pyrophyte Staff' : 'Gnarled Branch';
      const path =
        game === 'poe2'
          ? '/api/trade2/search/poe2/Standard'
          : '/api/trade/search/Standard';
      const requests: string[] = [];
      const bodies: string[] = [];
      const client = new TradeClient({
        game,
        userAgent: 'test',
        fetch: async (url, init) => {
          requests.push(url);
          bodies.push(init?.body ?? '');
          const limited = requests.length === 1;
          return {
            ok: !limited,
            status: limited ? 429 : 200,
            headers: {
              get: (name: string) => (limited && name === 'retry-after' ? '3' : null),
            },
            text: async () => (limited ? '{}' : '{"id":"staff","result":[],"total":1}'),
          };
        },
      });
      mockTrade = client;
      jest.spyOn(client, 'quoteExchangeItem').mockResolvedValue(null);
      jest.spyOn(client, 'currencyRates').mockResolvedValue(new Map());
      jest
        .spyOn(client, 'getBaseTypeIndex')
        .mockResolvedValue(new BaseTypeIndex([{ entries: [{ type }] }]));
      jest.spyOn(client, 'getStatIndex').mockResolvedValue(
        new StatIndex(
          [
            {
              label: 'Explicit',
              entries: [
                {
                  type: 'explicit',
                  text: '#% increased Spell Damage',
                  id: 'explicit.stat_2974417149',
                },
              ],
            },
          ],
          { game },
        ),
      );
      await act(async () => {
        tree = renderer.create(<Overlay game={game} status="available" />);
      });
      const text = [
        'Item Class: Staves',
        'Rarity: Rare',
        'Agony Cry',
        type,
        '--------',
        'Item Level: 80',
        '--------',
        '100% increased Spell Damage',
      ].join('\n');
      await act(async () => {
        mockCopy.handler!({ text, persistent: false, game, switched: false });
      });
      expect(screenText(tree)).toContain('Повтор через 3 с');
      expect(client.backgroundDelayMs()).toBeGreaterThanOrEqual(3000);
      await act(async () => {
        jest.advanceTimersByTime(2999);
      });
      expect(requests).toEqual(['https://www.pathofexile.com' + path]);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });
      expect(requests).toEqual(Array(2).fill('https://www.pathofexile.com' + path));
      expect(bodies[1]).toEqual(bodies[0]);
      const query = JSON.parse(bodies[0]!).query;
      expect(query.filters.type_filters.filters.category.option).toBe('weapon.staff');
      expect(query.stats[0].filters[0].id).toBe('explicit.stat_2974417149');
      for (const field of ['type', 'term', 'name'])
        expect(query).not.toHaveProperty(field);
      expect(screenText(tree)).not.toContain('Повтор через');
    },
  );

  it.each(['poe1', 'poe2'] as const)(
    'recovers a %s fragment exchange after a five-minute cooldown',
    async (game) => {
      jest.useFakeTimers();
      const two = game === 'poe2';
      const name = two ? 'Ancient Crisis Fragment' : 'Fragment of the Hydra';
      const id = two ? 'ancient-crisis-fragment' : 'fragment-of-the-hydra';
      const unit = two ? 'exalted' : 'chaos';
      const route = two
        ? '/api/trade2/exchange/poe2/Standard'
        : '/api/trade/exchange/Standard';
      const calls: string[] = [];
      const headers: Record<string, string> = {
        'retry-after': '300',
        'x-rate-limit-policy': 'trade-exchange-request-limit',
        'x-rate-limit-ip': '5:15:60,10:90:300,30:300:1800',
        'x-rate-limit-ip-state': '6:15:60,11:90:300,11:300:0',
      };
      const client = new TradeClient({
        game,
        userAgent: 'test',
        fetch: async (url, init) => {
          calls.push(url);
          expect(JSON.parse(init!.body!).query).toMatchObject({
            want: [id],
            have: [unit],
          });
          const limited = calls.length === 1;
          const seller = {
            listing: {
              account: { name: 'Seller', online: { league: 'Standard' } },
              offers: [
                {
                  exchange: { currency: unit, amount: 5 },
                  item: { currency: id, amount: 1, stock: 3 },
                },
              ],
            },
          };
          return {
            ok: !limited,
            status: limited ? 429 : 200,
            headers: { get: (k) => (limited ? (headers[k] ?? null) : null) },
            text: async () =>
              limited
                ? '{}'
                : JSON.stringify({ id: 'bulk', result: two ? {} : { seller } }),
          };
        },
      });
      mockTrade = client;
      jest
        .spyOn(client, 'getStaticData')
        .mockResolvedValue({ result: [{ entries: [{ id, text: name }] }] });
      jest.spyOn(client, 'currencyRates').mockResolvedValue(new Map());
      await act(async () => {
        tree = renderer.create(<Overlay game={game} status="available" />);
      });
      const text = [
        'Item Class: Map Fragments',
        'Rarity: Currency',
        name,
        '--------',
        'Stack Size: 3/10',
      ].join('\n');
      await act(async () => {
        mockCopy.handler!({ text, persistent: false, game, switched: false });
      });
      expect(screenText(tree)).toContain('Повтор через 300 с');
      await act(async () => {
        jest.advanceTimersByTime(299999);
      });
      expect(calls).toHaveLength(1);
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(screenText(tree)).toContain('Обмен ↗');
      if (two) {
        expect(screenText(tree)).toContain('Нет предложений за сферы возвышения');
        expect(screenText(tree)).not.toContain('0 ex за шт.');
      } else expect(screenText(tree)).toContain('3 шт. ≈ 15 c');
      await act(async () => {
        mockCopy.handler!({ text, persistent: false, game, switched: false });
      });
      expect(calls).toEqual(Array(2).fill('https://www.pathofexile.com' + route));
    },
  );
});
