import { watchSearch } from '../src/services/watchSearch';
import { tradeLink } from '../src/state/home';

const league = 'Conquerors of Wraeclast';
const url =
  'https://pathofexile2.com/trade/search/poe2/Conquerors%20of%20Wraeclast/H4sIAAAAAAAAEzWMsQqAMAwFf0Xe3C_o6O7oJB0iRgnURmwcSum_SwXXu-MqspE9Gb5CLxNN8KBU0BwSnQyPiQ5eo-oGBytXR7NJFCvDyNHgvkWGX-rvKfV4l2h8dxFaaC-dNLvPagAAAA';
const mockSearch = jest.fn();
const mockFetch = jest.fn();
jest.mock('../src/services/trade', () => ({
  getTradeClient: () => ({ search: mockSearch, fetchListings: mockFetch }),
}));
jest.mock('../src/native/VLTrade', () => ({
  decodeSearch: async (token: string) => {
    const zlib = jest.requireActual('zlib');
    return zlib
      .gunzipSync(jest.requireActual('buffer').Buffer.from(token, 'base64'))
      .toString();
  },
}));
const item = { name: '', url, currency: 'divine' };
it('imports the full PoE 2 Mageblood search without a name or target', async () => {
  expect(tradeLink(url, 'poe2', league)).toBe(url);
  expect(tradeLink(url, 'poe1', league)).toBeNull();
  expect(tradeLink(url, 'poe2', 'Standard')).toBeNull();
  mockSearch.mockResolvedValue({ id: 'abc', result: ['a', 'b'] });
  mockFetch.mockResolvedValueOnce([
    { listing: {}, item: {} },
    {
      listing: {
        account: { name: 'BeltSeller#1234' },
        price: { amount: 150, currency: 'divine' },
      },
      item: { icon: '/gen/image/belt' },
    },
  ]);
  const result = await watchSearch('poe2', league, item);
  expect(mockSearch).toHaveBeenCalledWith(
    league,
    {
      query: {
        name: 'Mageblood',
        type: 'Utility Belt',
        status: { option: 'available' },
        stats: [{ type: 'and', filters: [] }],
      },
      sort: { price: 'asc' },
    },
    false,
  );
  expect(result).toMatchObject({
    name: 'Mageblood',
    seller: 'BeltSeller#1234',
    price: 150,
    currency: 'divine',
    icon: 'https://web.poecdn.com/gen/image/belt',
  });
  expect(result.target).toBeUndefined();
  mockFetch.mockResolvedValueOnce([]);
  await expect(watchSearch('poe2', league, result)).rejects.toThrow('No priced listings');
});

it.each(['online', 'securable', 'available'] as const)(
  'applies %s to a saved query and clears empty prices',
  async (sellerStatus) => {
    const query = {
      query: { status: { option: 'any' as const }, type: 'Belt', stats: [] },
      sort: { price: 'asc' as const },
    };
    mockSearch.mockResolvedValueOnce({ id: 'filtered', result: [] });
    const result = await watchSearch('poe1', 'Standard', {
      ...item,
      url: 'https://www.pathofexile.com/trade/search/Standard/original',
      price: 100,
      seller: 'OldSeller#1234',
      target: 90,
      query,
      sellerStatus,
    });
    expect(mockSearch).toHaveBeenLastCalledWith(
      'Standard',
      {
        query: { ...query.query, status: { option: sellerStatus } },
        sort: { price: 'asc' },
      },
      false,
    );
    expect(result.price).toBeUndefined();
    expect(result.seller).toBeUndefined();
    expect(result).toMatchObject({
      sellerStatus,
      query,
      target: 90,
      resultUrl: 'https://www.pathofexile.com/trade/search/Standard/filtered',
    });
    expect(query.query.status.option).toBe('any');
  },
);
