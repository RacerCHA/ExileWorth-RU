import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { itemStateSuffix, resolveLeagueId } from '@vaaluation/shared-types';
import {
  BaseTypeIndex,
  StatIndex,
  TradeClient,
  buildFilters,
  buildPriceFilters,
  buildQuery,
  parseItemCatalog,
  relaxWeakest,
  tradeApiUrls,
  tradeExchangeUrl,
  tradeSearchUrl,
} from '../src';
import type { FetchLike, TradeStatGroup } from '../src';
import { parseStatGroups } from '../src/validate';

/** Fixtures trimmed from the live PoE 2 API (www.pathofexile.com/api/trade2), 2026-12-11. */
function poe2Fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', 'poe2', name), 'utf8'));
}
function item(name: string) {
  const result = parseItemText(
    readFileSync(join(__dirname, '../../item-parser/test/fixtures', name), 'utf8'),
  );
  if (!result.ok) throw new Error(result.message);
  return result.item;
}

const UA = 'ExileWorth/test (+https://github.com/wild-butterfly/ExileWorth)';
const stats = (): StatIndex =>
  new StatIndex(parseStatGroups(poe2Fixture('stats-response.json')) as TradeStatGroup[], {
    game: 'poe2',
  });

/** Routes every request by path to a recorded live response. */
function poe2Fetch(): { fetch: FetchLike; calls: { url: string; body?: string }[] } {
  const calls: { url: string; body?: string }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, ...(init?.body !== undefined ? { body: init.body } : {}) });
    const path = new URL(url).pathname;
    const body = path.endsWith('/data/leagues')
      ? poe2Fixture('leagues-response.json')
      : path.endsWith('/data/stats')
        ? poe2Fixture('stats-response.json')
        : path.endsWith('/data/items')
          ? poe2Fixture('items-response.json')
          : path.endsWith('/data/static')
            ? poe2Fixture('static-response.json')
            : path.includes('/exchange/')
              ? poe2Fixture('exchange-response.json')
              : path.includes('/fetch/')
                ? poe2Fixture('fetch-response.json')
                : { id: 'poe2-query', result: ['a', 'b'], total: 2, complexity: 3 };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(body),
    };
  };
  return { fetch, calls };
}

describe('PoE 2 trade URLs', () => {
  it('builds the trade2 site and API paths with the poe2 realm', () => {
    const urls = tradeApiUrls('poe2');
    expect(urls.leagues).toBe('https://www.pathofexile.com/api/trade2/data/leagues');
    expect(urls.stats).toBe('https://www.pathofexile.com/api/trade2/data/stats');
    expect(urls.items).toBe('https://www.pathofexile.com/api/trade2/data/items');
    expect(urls.static).toBe('https://www.pathofexile.com/api/trade2/data/static');
    expect(urls.search('Fate of the Vaal')).toBe(
      'https://www.pathofexile.com/api/trade2/search/poe2/Fate%20of%20the%20Vaal',
    );
    expect(urls.exchange('Standard')).toBe(
      'https://www.pathofexile.com/api/trade2/exchange/poe2/Standard',
    );
    expect(urls.fetch(['a', 'b'], 'q 1')).toBe(
      'https://www.pathofexile.com/api/trade2/fetch/a,b?query=q%201&realm=poe2',
    );
    expect(tradeSearchUrl('Hardcore', 'abc', 'poe2')).toBe(
      'https://www.pathofexile.com/trade2/search/poe2/Hardcore/abc',
    );
    expect(tradeExchangeUrl('Standard', 'xyz', 'poe2')).toBe(
      'https://www.pathofexile.com/trade2/exchange/poe2/Standard/xyz',
    );
  });

  it('leaves the PoE 1 paths unchanged', () => {
    const urls = tradeApiUrls('poe1');
    expect(urls.search('Covens')).toBe(
      'https://www.pathofexile.com/api/trade/search/Covens',
    );
    expect(urls.fetch(['a'], 'q')).toBe(
      'https://www.pathofexile.com/api/trade/fetch/a?query=q',
    );
    expect(tradeSearchUrl('Covens', 'abc')).toBe(
      'https://www.pathofexile.com/trade/search/Covens/abc',
    );
    expect(tradeExchangeUrl('Covens')).toBe(
      'https://www.pathofexile.com/trade/exchange/Covens',
    );
  });
});

describe('PoE 2 leagues', () => {
  it('loads poe2-realm leagues from the trade2 endpoint', async () => {
    const { fetch, calls } = poe2Fetch();
    const client = new TradeClient({ fetch, userAgent: UA, game: 'poe2' });
    const leagues = await client.getLeagues();
    expect(calls[0]?.url).toBe('https://www.pathofexile.com/api/trade2/data/leagues');
    expect(leagues).toEqual([
      { id: 'Standard', text: 'Standard', realm: 'poe2' },
      { id: 'Hardcore', text: 'Hardcore', realm: 'poe2' },
    ]);
    // Before a challenge league opens, Standard is the default.
    expect(resolveLeagueId(leagues, null)).toBe('Standard');
  });

  it('defaults to a new league as soon as the endpoint lists it', () => {
    const leagues = ['Vaal Ascent', 'HC Vaal Ascent', 'Standard', 'Hardcore'].map(
      (id) => ({ id, text: id, realm: 'poe2' as const }),
    );
    expect(resolveLeagueId(leagues, null)).toBe('Vaal Ascent');
    // An explicit choice, including Standard, is honoured.
    expect(resolveLeagueId(leagues, 'Standard')).toBe('Standard');
    expect(resolveLeagueId(leagues, 'HC Vaal Ascent')).toBe('HC Vaal Ascent');
  });
});

describe('PoE 2 stat mapping', () => {
  it('matches signed item text to the unsigned PoE 2 catalogue', () => {
    const index = stats();
    expect(index.match({ text: '+34 to maximum Life', type: 'explicit' })).toMatchObject({
      id: 'explicit.stat_3299347043',
      values: [34],
    });
    expect(
      index.match({ text: '-5% to Lightning Resistance', type: 'explicit' }),
    ).toMatchObject({ id: 'explicit.stat_1671376347', values: [-5] });
    expect(
      index.match({ text: '+25% to Cold Resistance', type: 'implicit' })?.id,
    ).toMatch(/^implicit\./);
  });

  it('maps rune and desecrated modifiers to their own groups', () => {
    const index = stats();
    expect(index.match({ text: '+12% to Fire Resistance', type: 'rune' })?.id).toMatch(
      /^rune\./,
    );
    expect(
      index.match({ text: '+18% to Chaos Resistance', type: 'desecrated' })?.id,
    ).toMatch(/^desecrated\./);
  });

  it('prefers local forms on gear and global forms on jewellery', () => {
    const index = stats();
    expect(
      index.match(
        { text: '54% increased Evasion Rating', type: 'explicit' },
        { local: true },
      ),
    ).toMatchObject({ id: 'explicit.stat_124859000' });
    expect(
      index.match({ text: '+148 to Accuracy Rating', type: 'explicit' }, { local: false })
        ?.id,
    ).toBe('explicit.stat_803737631');
  });

  it('maps an advanced (Mac) copy to the same stats as the plain copy', () => {
    const index = stats();
    const ids = (name: string) =>
      buildFilters(item(name), index)
        .filter((filter) => filter.kind === 'stat')
        .map((filter) => filter.statId);
    // The plain ring also has a desecrated modifier the advanced one lacks.
    const plain = ids('poe2-rare-ring.txt').filter((id) => !id.startsWith('desecrated.'));
    expect(ids('poe2-rare-ring-advanced.txt')).toEqual(plain);
    expect(plain).toHaveLength(5);
  });

  it('does not apply PoE 2 unsigned matching to a PoE 1 catalogue', () => {
    const poe1 = new StatIndex([
      {
        label: 'Explicit',
        entries: [{ id: 'explicit.x', text: '# to maximum Life', type: 'explicit' }],
      },
    ]);
    expect(poe1.match({ text: '+34 to maximum Life', type: 'explicit' })).toBeNull();
  });
});

describe('PoE 2 queries', () => {
  const heart =
    'Item Class: Jewels\nRarity: Unique\nHeart of the Well\nDiamond\n--------\n';
  const clean = {
    identified: { option: 'true' },
    corrupted: { option: 'false' },
    mirrored: { option: 'false' },
    sanctified: { option: 'false' },
  };
  const unidentifiedFilters = {
    misc_filters: { filters: { ...clean, identified: { option: 'false' } } },
    type_filters: { filters: { rarity: { option: 'unique' } } },
  };

  it.each([
    'Unidentified',
    'Place into an allocated Jewel Socket on the Passive Skill Tree.\nTake this item to the Well of Souls to reveal its modifiers.',
  ])('prices a named, unrevealed Heart of the Well with %s', (hint) => {
    const parsed = parseItemText(heart + hint);
    if (!parsed.ok) throw new Error(parsed.message);
    const baseTypes = new BaseTypeIndex([
      { entries: [{ name: 'Heart of the Well', type: 'Diamond' }] },
    ]);
    const filters = buildPriceFilters(parsed.item, stats());
    expect(
      buildQuery(parsed.item, filters, { game: 'poe2', baseTypes }).query,
    ).toMatchObject({
      name: 'Heart of the Well',
      type: 'Diamond',
      status: { option: 'securable' },
      filters: unidentifiedFilters,
    });
  });

  it('keeps revealed jewels out of the unidentified search path', () => {
    const parsed = parseItemText(heart + '+10 to Strength (desecrated)');
    if (!parsed.ok) throw new Error(parsed.message);
    expect(buildQuery(parsed.item, [], { game: 'poe2' }).query.filters).toEqual({
      misc_filters: { filters: { ...clean, desecrated: { option: 'true' } } },
      type_filters: unidentifiedFilters.type_filters,
    });
  });

  it.each(['Corrupted', 'Mirrored', 'Sanctified'])(
    'matches %s alongside unidentified',
    (flag) => {
      const parsed = parseItemText(heart + 'Unidentified\n--------\n' + flag);
      if (!parsed.ok) throw new Error(parsed.message);
      expect(itemStateSuffix(parsed.item)).toBe(` (Unidentified, ${flag})`);
      expect(buildQuery(parsed.item, [], { game: 'poe2' }).query.filters).toEqual({
        ...unidentifiedFilters,
        misc_filters: {
          filters: {
            ...unidentifiedFilters.misc_filters.filters,
            [flag.toLowerCase()]: { option: 'true' },
          },
        },
      });
    },
  );

  it('keeps combined flags when relaxing rare item modifiers', () => {
    const parsed = parseItemText(
      item('poe2-rare-spear.txt').rawText + '\n--------\nCorrupted\nMirrored',
    );
    if (!parsed.ok) throw new Error(parsed.message);
    const relaxed = relaxWeakest(buildPriceFilters(parsed.item, stats()));
    if (!relaxed) throw new Error('Expected relaxable modifiers');
    const flags = { corrupted: { option: 'true' }, mirrored: { option: 'true' } };
    expect(
      buildQuery(parsed.item, relaxed, { game: 'poe2' }).query.filters?.misc_filters,
    ).toEqual({
      filters: { ...clean, ...flags },
    });
    expect(
      buildQuery({ ...parsed.item, itemClass: 'Wands' }, relaxed, { game: 'poe1' }).query
        .filters?.misc_filters,
    ).toEqual({
      filters: { ...flags, identified: clean.identified, quality: { min: 20 } },
    });
  });

  it('searches corrupted gems without equipment filters', () => {
    expect(buildQuery(item('gem-vaal-grace.txt'), []).query.filters).toEqual({
      misc_filters: { filters: { corrupted: { option: 'true' } } },
    });
  });

  it('restricts unnamed uniques by base, rarity and identification', () => {
    const parsed = parseItemText(
      heart.replace('Heart of the Well\n', '') + 'Unidentified',
    );
    if (!parsed.ok) throw new Error(parsed.message);
    const { query } = buildQuery(parsed.item, [], { game: 'poe2' });
    expect(query.name).toBeUndefined();
    expect(query).toMatchObject({ type: 'Diamond', filters: unidentifiedFilters });
  });

  it('retains unidentified rarity alongside selected weapon totals', () => {
    const staff = item('poe2-unidentified-quarterstaff.txt');
    const filters = buildPriceFilters(staff, stats()).map((row) => ({
      ...row,
      selected: row.choices ? row.selected : row.property === 'crit',
    }));
    expect(buildQuery(staff, filters, { game: 'poe2' }).query.filters).toEqual({
      misc_filters: unidentifiedFilters.misc_filters,
      type_filters: {
        filters: { category: { option: 'weapon.warstaff' }, rarity: { option: 'rare' } },
      },
      equipment_filters: { filters: { crit: { min: 10 } } },
    });
  });

  it('preselects the strongest PoE 2 modifiers and keeps every row searchable', () => {
    const filters = buildFilters(item('poe2-rare-spear.txt'), stats());
    const selected = filters
      .filter((filter) => filter.selected && !filter.choices)
      .map((f) => f.label);
    expect(selected).toEqual([
      'Total Augment Sockets',
      'Physical DPS',
      'Elemental DPS',
      'Total DPS',
      '+3 to Level of all Melee Skills',
      '120% increased Physical Damage',
      '+25% to Critical Damage Bonus',
      'Quality (%)',
    ]);
    const crit = filters.find((filter) => filter.property === 'crit');
    expect(crit?.label).toBe('Critical Hit Chance');
  });

  it('puts item totals under equipment_filters', () => {
    const spear = item('poe2-rare-spear.txt');
    const filters = buildPriceFilters(spear, stats()).map((filter) =>
      filter.property === 'pdps' || filter.property === 'crit'
        ? { ...filter, selected: true }
        : filter,
    );
    const baseTypes = new BaseTypeIndex(
      parseItemCatalog(poe2Fixture('items-response.json')),
    );
    const query = buildQuery(spear, filters, { baseTypes, game: 'poe2' });
    expect(query.query.type).toBeUndefined();
    expect(query.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: 'weapon.spear' } } },
    });
    expect(query.query.filters).toMatchObject({
      equipment_filters: { filters: { pdps: { min: 103.2 }, crit: { min: 6.5 } } },
    });
    // PoE 1 keeps its separate groups.
    if (spear.kind !== 'equipment') throw new Error('Expected weapon');
    expect(
      buildQuery({ ...spear, itemClass: 'Wands', baseType: 'Driftwood Wand' }, filters)
        .query.filters,
    ).toMatchObject({
      weapon_filters: { filters: { pdps: { min: 103.2 }, crit: { min: 6.5 } } },
    });
  });

  it('counts Instant Buyout sellers by default on PoE 2, both kinds on PoE 1', () => {
    const ring = item('poe2-rare-ring.txt');
    const baseTypes = new BaseTypeIndex(
      parseItemCatalog(poe2Fixture('items-response.json')),
    );
    const status = (options: Parameters<typeof buildQuery>[2]) =>
      buildQuery(ring, [], { baseTypes, ...options }).query.status.option;
    expect(status({ game: 'poe2' })).toBe('securable');
    expect(status({})).toBe('available');
    expect(status({ game: 'poe2', status: 'online' })).toBe('online');
    expect(status({ game: 'poe1', status: 'securable' })).toBe('securable');
    expect(status({ game: 'poe2', status: 'available' })).toBe('available');
    // Searches that ask for every seller still ignore the setting.
    expect(status({ game: 'poe2', status: 'online', onlineOnly: false })).toBe('any');
  });

  it('searches rare waystones by category and tier', () => {
    const baseTypes = new BaseTypeIndex(
      parseItemCatalog(poe2Fixture('items-response.json')),
    );
    const query = buildQuery(item('poe2-waystone-rare.txt'), [], {
      baseTypes,
      game: 'poe2',
    });
    expect(query.query.type).toBeUndefined();
    expect(query.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: 'map.waystone' } } },
      map_filters: { filters: { map_tier: { min: 15, max: 15 } } },
    });
  });
});

describe('PoE 2 trade client', () => {
  it('searches and fetches on trade2 with the poe2 realm', async () => {
    const { fetch, calls } = poe2Fetch();
    const client = new TradeClient({ fetch, userAgent: UA, game: 'poe2' });
    const ring = item('poe2-rare-ring.txt');
    const filters = buildPriceFilters(ring, await client.getStatIndex());
    const baseTypes = await client.getBaseTypeIndex();
    const search = await client.search(
      'Standard',
      buildQuery(ring, filters, { baseTypes, game: 'poe2' }),
    );
    const listings = await client.fetchListings(search.result, search.id);
    const urls = calls.map((call) => call.url);
    expect(urls).toContain('https://www.pathofexile.com/api/trade2/search/poe2/Standard');
    expect(urls).toContain(
      'https://www.pathofexile.com/api/trade2/fetch/a,b?query=poe2-query&realm=poe2',
    );
    const sent = JSON.parse(
      calls.find((call) => call.url.includes('/search/'))?.body ?? '{}',
    );
    expect(sent.query.type).toBeUndefined();
    expect(sent.query.filters).toMatchObject({
      type_filters: { filters: { category: { option: 'accessory.ring' } } },
    });
    expect(sent.query.stats[0].filters.map((f: { id: string }) => f.id)).toContain(
      'explicit.stat_3299347043',
    );
    expect(listings[0]?.listing.price).toEqual({
      type: '~price',
      amount: 1,
      currency: 'exalted',
    });
  });

  it('quotes exchange items in exalted orbs on the PoE 2 exchange', async () => {
    const { fetch, calls } = poe2Fetch();
    const client = new TradeClient({ fetch, userAgent: UA, game: 'poe2' });
    const quote = await client.quoteExchangeItem(
      item('poe2-currency-divine.txt'),
      'Standard',
    );
    expect(quote?.item).toEqual({ id: 'divine', name: 'Divine Orb' });
    expect(quote?.unit).toBe('exalted');
    expect(quote?.url).toMatch(
      /^https:\/\/www\.pathofexile\.com\/trade2\/exchange\/poe2\/Standard/,
    );
    const exchange = calls.find((call) => call.url.includes('/exchange/'));
    expect(exchange?.url).toBe(
      'https://www.pathofexile.com/api/trade2/exchange/poe2/Standard',
    );
    expect(JSON.parse(exchange?.body ?? '{}').query).toMatchObject({
      have: ['exalted'],
      want: ['divine'],
    });
  });

  it('treats the exalted orb as the PoE 2 reference currency', async () => {
    const { fetch, calls } = poe2Fetch();
    const client = new TradeClient({ fetch, userAgent: UA, game: 'poe2' });
    const exalted = parseItemText(
      'Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 5/20',
    );
    if (!exalted.ok) throw new Error(exalted.message);
    const quote = await client.quoteExchangeItem(exalted.item, 'Standard');
    expect(quote).toMatchObject({ unit: 'exalted', perItemChaos: 1, stackChaos: 5 });
    expect(calls.some((call) => call.url.includes('/exchange/'))).toBe(false);
  });
});

it('compares Agony Cry across staff bases with all four selected rolls', () => {
  const parsed = parseItemText(
    [
      'Item Class: Staves',
      'Rarity: Rare',
      'Agony Cry',
      'Pyrophyte Staff',
      '--------',
      'Item Level: 80',
      '--------',
      '100% increased Spell Damage (rune)',
      '--------',
      '+4 to Level of all Fire Spells',
      '25% more Spell Damage',
      '+65 to maximum Mana',
    ].join('\n'),
  );
  if (!parsed.ok) throw new Error(parsed.message);
  const index = new StatIndex(
    [
      {
        label: 'Augment',
        entries: [
          { type: 'rune', text: '#% increased Spell Damage', id: 'rune.stat_2974417149' },
        ],
      },
      {
        label: 'Explicit',
        entries: [
          {
            type: 'explicit',
            text: '#% increased Spell Damage',
            id: 'explicit.stat_2974417149',
          },
          {
            type: 'explicit',
            text: '# to Level of all Fire Spell Skills',
            id: 'explicit.stat_591105508',
          },
          ...['586295982', '2886964002', '3217704906'].map((id) => ({
            type: 'explicit',
            text: '#% more Spell Damage',
            id: 'explicit.stat_' + id,
          })),
          { type: 'explicit', text: '# to maximum Mana', id: 'explicit.stat_1050105434' },
        ],
      },
    ],
    { game: 'poe2' },
  );
  const filters = buildPriceFilters(parsed.item, index).map((f) => ({
    ...f,
    selected: f.kind === 'stat' || f.selected,
    min: f.value,
  }));
  const { query } = buildQuery(parsed.item, filters, {
    game: 'poe2',
    status: 'available',
  });
  expect(query).toEqual({
    status: { option: 'available' },
    filters: {
      misc_filters: {
        filters: {
          identified: { option: 'true' },
          corrupted: { option: 'false' },
          sanctified: { option: 'false' },
          mirrored: { option: 'false' },
        },
      },
      type_filters: {
        filters: {
          category: { option: 'weapon.staff' },
          rarity: { option: 'rare' },
        },
      },
    },
    stats: [
      {
        type: 'and',
        filters: [
          { id: 'rune.stat_2974417149', value: { min: 100 } },
          { id: 'explicit.stat_591105508', value: { min: 4 } },
          { id: 'explicit.stat_2886964002', value: { min: 25 } },
          { id: 'explicit.stat_1050105434', value: { min: 65 } },
        ],
      },
    ],
  });
});

it('keeps both Tier 1 waystone modifiers with only Monster Life bounded', () => {
  const parsed = parseItemText(
    'Item Class: Waystones\nRarity: Rare\nDread Path\nWaystone (Tier 1)\n--------\nWaystone Tier: 1\n--------\n10% more Monster Life\nArea has patches of Shocked Ground',
  );
  if (!parsed.ok) throw new Error(parsed.message);
  const index = new StatIndex(
    [
      {
        label: 'Explicit',
        entries: [
          {
            id: 'explicit.stat_95249895',
            text: '#% more Monster Life',
            type: 'explicit',
          },
          {
            id: 'explicit.stat_3477720557',
            text: 'Area has patches of Shocked Ground',
            type: 'explicit',
          },
        ],
      },
    ],
    { game: 'poe2' },
  );
  const filters = buildPriceFilters(parsed.item, index);
  expect(relaxWeakest(filters)).toBeNull();
  const { query } = buildQuery(parsed.item, filters, { game: 'poe2' });
  expect(query.filters).toMatchObject({
    type_filters: {
      filters: { category: { option: 'map.waystone' }, rarity: { option: 'rare' } },
    },
    misc_filters: { filters: { corrupted: { option: 'false' } } },
    map_filters: { filters: { map_tier: { min: 1, max: 1 } } },
  });
  expect(query.stats).toEqual([
    {
      type: 'and',
      filters: [
        { id: 'explicit.stat_95249895', value: { min: 10 } },
        { id: 'explicit.stat_3477720557' },
      ],
    },
  ]);
});

it('routes a plain waystone to listed items and recovers the tier from its base', async () => {
  const parsed = parseItemText(
    'Item Class: Waystones\nRarity: Normal\nWaystone (Tier 1)\n--------\nItem Level: 65',
  );
  if (!parsed.ok) throw new Error(parsed.message);
  const client = new TradeClient({
    game: 'poe2',
    userAgent: UA,
    fetch: async () => {
      throw new Error('Unexpected exchange request');
    },
  });
  expect(await client.quoteExchangeItem(parsed.item, 'Standard')).toBeNull();
  expect(buildQuery(parsed.item, [], { game: 'poe2' }).query.filters).toMatchObject({
    map_filters: { filters: { map_tier: { min: 1, max: 1 } } },
  });
});

it('preserves corruption, exact rarity and tier when editing waystone totals', () => {
  const waystone = item('poe2-waystone-rare.txt');
  const filters = buildPriceFilters(waystone, stats());
  expect(relaxWeakest(filters)).toBeNull();
  const query = (rows: typeof filters) =>
    buildQuery(waystone, rows, { game: 'poe2' }).query;
  expect(query(filters).filters).toMatchObject({
    type_filters: { filters: { rarity: { option: 'rare' } } },
    misc_filters: { filters: { corrupted: { option: 'true' } } },
    map_filters: {
      filters: {
        map_tier: { min: 15, max: 15 },
        map_packsize: { min: 22 },
        map_iir: { min: 40 },
      },
    },
  });
  const changed = filters.map((f) =>
    f.property === 'map_iir'
      ? { ...f, selected: false }
      : f.property === 'map_packsize'
        ? { ...f, min: 18 }
        : f,
  );
  expect(query(changed).filters?.map_filters).toEqual({
    filters: { map_tier: { min: 15, max: 15 }, map_packsize: { min: 18 } },
  });
});

it('retains the twice corrupted flag on magic waystones', () => {
  const p = parseItemText(
    'Item Class: Waystones\nRarity: Magic\nWaystone (Tier 10) of Danger\n--------\nWaystone Tier: 10\nRevives Available: 2\n--------\nTwice Corrupted',
  );
  if (!p.ok) throw new Error(p.message);
  const q = buildQuery(p.item, buildPriceFilters(p.item, stats()), {
    game: 'poe2',
  }).query;
  expect(q.filters).toMatchObject({
    type_filters: { filters: { rarity: { option: 'magic' } } },
    misc_filters: {
      filters: { corrupted: { option: 'true' }, twice_corrupted: { option: 'true' } },
    },
    map_filters: { filters: { map_revives: { min: 2 }, map_tier: { min: 10, max: 10 } } },
  });
});

describe('unique modifier rolls', () => {
  it('preserves the Igniferis picker identity and all five rolled minimums', () => {
    const parsed = parseItemText(`Item Class: Amulets
Rarity: Unique
Igniferis
Crimson Amulet
--------
Item Level: 80
--------
3.2 Life Regeneration per second (implicit)
--------
+14% to Fire Resistance
28% increased Mana Regeneration Rate
25% increased Light Radius
Life Recovery from Regeneration is not applied
Every 4 seconds, Recover 4 Life for every 0.2 Life Recovery per second from Regeneration
--------
A hearth unyielding, ever warm.`);
    if (!parsed.ok) throw new Error(parsed.message);
    const index = new StatIndex(
      [
        {
          label: 'Implicit',
          entries: [
            {
              type: 'implicit',
              id: 'implicit.regen',
              text: '# Life Regeneration per second',
            },
          ],
        },
        {
          label: 'Explicit',
          entries: [
            '#% to Fire Resistance',
            '#% increased Mana Regeneration Rate',
            '#% increased Light Radius',
            'Every 4 seconds, Recover 4 Life for every # Life Recovery per second from Regeneration',
          ].map((text, i) => ({ type: 'explicit', text, id: 'explicit.' + i })),
        },
      ],
      { game: 'poe2' },
    );
    const baseTypes = new BaseTypeIndex([
      { entries: [{ name: 'Igniferis', type: 'Crimson Amulet' }] },
    ]);
    const filters = buildPriceFilters(parsed.item, index);
    const { query } = buildQuery(parsed.item, filters, { game: 'poe2', baseTypes });
    expect(query).toMatchObject({ name: 'Igniferis', type: 'Crimson Amulet' });
    expect(query.stats[0]?.filters.map((f) => f.value?.min)).toEqual([
      3.2, 14, 28, 25, 0.2,
    ]);
    expect(filters.find((f) => f.statId === 'explicit.3')).toMatchObject({
      selected: true,
      value: 0.2,
      min: 0.2,
    });
  });
  it.each(['poe1', 'poe2'] as const)(
    'uses fixed numbers to distinguish %s modifiers without including them in rolls',
    (game) => {
      const index = new StatIndex(
        [
          {
            label: 'Explicit',
            entries: [3, 4].map((n) => ({
              type: 'explicit',
              id: 'explicit.' + n,
              text: 'Every ' + n + ' seconds recover # Life per 10 Mana',
            })),
          },
        ],
        { game },
      );
      const roll = (seconds: number) =>
        index.match({
          type: 'explicit',
          text: 'Every ' + seconds + ' seconds recover 2.5 Life per 10 Mana',
        });
      expect(roll(4)).toMatchObject({ id: 'explicit.4', values: [2.5] });
      expect(roll(5)).toBeNull();
    },
  );
});
