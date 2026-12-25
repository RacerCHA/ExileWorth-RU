import { gzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import data from '../src/quick-data.json';

const EXALTED = 'Metadata/Items/Currency/CurrencyAddModToRare';
const DIVINE = 'Metadata/Items/Currency/CurrencyModValues';
const CHAOS = 'Metadata/Items/Currency/CurrencyRerollRare';

/**
 * Runs the real worker with fetch stubbed: every URL is recorded and answered
 * with fixture data for the game it belongs to, so a request for one game
 * that reaches the other game's sources fails the test.
 */
const STUB = `
const seen = [];
process.on('exit', () => process.stderr.write('URLS ' + JSON.stringify(seen) + '\\n'));
const json = (body) => ({ ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(body), json: async () => body });
globalThis.fetch = async (url, options) => {
  url = String(url);
  seen.push(url);
  const poe2 = url.includes('/trade2/') || url.includes('/poe2/');
  if (url.includes('/search/')) return json({id:JSON.parse(options.body).query.status.option, result:['first','second'], total:2});
  if (url.includes('/fetch/')) return json({result:['second','first'].map((id,index) => ({
    id, listing:{price:{amount:index?10:20,currency:poe2?'exalted':'chaos'},account:{name:id+' seller'}},
    item:{icon:'/gen/image/'+id+'.png'}
  }))});
  if (url.endsWith('/data/items') && poe2)
    return json({ result: [
      { label: 'Traps', entries: [{ type: 'Urn Trap' }] },
      { label: 'Accessories', entries: [{ type: 'Sapphire Ring' }] },
    ] });
  if (url.endsWith('/data/stats') && poe2)
    return json({ result: [{ label: 'Explicit', entries: [
      { id: 'explicit.stat_3299347043', text: '# to maximum Life', type: 'explicit' },
    ] }] });
  if (url.endsWith('/data/leagues'))
    return json({ result: [{ id: poe2 ? 'Conquerors of Wraeclast' : 'Covens', realm: poe2 ? 'poe2' : 'pc', text: poe2 ? 'Conquerors of Wraeclast' : 'Covens' }] });
  if (url.endsWith('/data/static')) return json({ result: [{ id: 'Currency', entries: [
    {id:'divine',text:'Divine Orb',image:poe2?'/gen/image/poe2.png':'/gen/image/poe1.png'},
    {id:'exalted',text:'Exalted Orb'},
  ] }] });
  if (url.includes('base_items'))
    return json({ '${DIVINE}': { name: 'Divine Orb' }, '${CHAOS}': { name: 'Chaos Orb' }, '${EXALTED}': { name: 'Exalted Orb' } });
  const hour = Number(url.split('/').at(-1));
  if (url.includes('currency-exchange'))
    return json({
      next_change_id: hour + 3600,
      markets: poe2
        ? [{ league: 'Conquerors of Wraeclast', market_pair: ['${EXALTED}', '${DIVINE}'], volume_traded: { '${EXALTED}': 300, '${DIVINE}': 1 } }]
        : [{ league: 'Covens', market_pair: ['${CHAOS}', '${DIVINE}'], volume_traded: { '${CHAOS}': 200, '${DIVINE}': 1 } }],
    });
  return { ok: false, status: 404, headers: new Headers(), text: async () => '{}' };
};
`;

let folder: string;
let worker: string;
let stub: string;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'exileworth-worker-'));
  worker = join(folder, 'worker.cjs');
  stub = join(folder, 'stub.mjs');
  writeFileSync(stub, STUB);
  await build({
    entryPoints: [join(__dirname, '../src/worker.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    outfile: worker,
    logLevel: 'silent',
  });
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

async function ask(
  request: object,
  fixture = stub,
): Promise<{ result: unknown; urls: string[] }> {
  const child = spawn(process.execPath, ['--import', fixture, worker], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (err += chunk));
  child.stdin.end(JSON.stringify(request) + '\n');
  await new Promise((resolve) => child.on('close', resolve));
  const urls = JSON.parse(/URLS (.*)/.exec(err)?.[1] ?? '[]') as string[];
  const answer = JSON.parse(out.trim().split('\n')[0]!) as {
    result: unknown;
    error?: string;
  };
  if (answer.error) throw new Error(answer.error);
  return { result: answer.result, urls };
}

describe('Windows worker keeps each game apart', () => {
  it('never starts a network operation for PoE 2 exchange copies, even with refresh enabled', async () => {
    const fixture = join(folder, 'offline-exchange.mjs');
    writeFileSync(
      fixture,
      STUB + '\nDate.now = () => ' + (data.exchange.at + 48 * 3600000) + ';',
    );
    for (const [head, basis] of [
      ['Валюта\nРедкость: Валюта\nБожественная сфера', 'exchange'],
      ['Руны\nРедкость: Обычный\nРуна пустыни', 'exchange'],
      ['Фрагменты карт\nРедкость: Обычный\nДревний переломный фрагмент', 'exchange'],
      ['Камни поддержки\nРедкость: Камень\nМесть Текрода', 'exchange'],
      ['Валюта\nРедкость: Валюта\nНеизвестный материал', 'unknown'],
    ]) {
      const { result, urls } = await ask(
        {
          action: 'preview',
          game: 'poe2',
          preferred: data.league,
          refreshMarket: true,
          text: 'Класс предмета: ' + head + '\n--------\nРазмер стопки: 2/10',
        },
        fixture,
      );
      expect(urls, head).toEqual([]);
      expect(result, head).toMatchObject({
        exchangeOnly: true,
        equipment: false,
        filters: [],
        estimate: { basis, quantity: 2, exchangeOnly: true },
      });
    }
  });

  it('previews Russian equipment and applies changed presets without external requests', async () => {
    const request = {
      action: 'preview',
      game: 'poe2',
      text: [
        'Класс предмета: Кольца',
        'Редкость: Редкий',
        'Гнев ветра',
        'Кольцо с аметистом',
        '--------',
        'Уровень предмета: 82',
        '--------',
        '+82 к максимуму здоровья',
        '+31% к сопротивлению огню',
        '+23% к сопротивлению молнии',
      ].join('\n'),
    };
    for (const rare of ['all', 'atMost', 'atLeast']) {
      const { result, urls } = await ask({ ...request, options: { rare, tier: 4 } });
      expect(urls).toEqual([]);
      expect(result).toMatchObject({
        itemName: 'Гнев ветра',
        tierFallback: false,
        tierInferred: true,
        tierEmpty: false,
        filters: expect.arrayContaining([
          expect.objectContaining({
            key: '0:explicit.stat_3299347043',
            label: expect.stringMatching(/^≈T3 · /),
            enabled: rare !== 'atLeast',
            min: 82,
          }),
          expect.objectContaining({
            key: '1:explicit.stat_3372524247',
            label: expect.stringMatching(/^≈T3 · /),
            enabled: rare !== 'atLeast',
            min: 31,
          }),
          expect.objectContaining({
            key: '2:explicit.stat_1671376347',
            label: expect.stringMatching(/^≈T5 · /),
            enabled: rare !== 'atMost',
            min: 23,
          }),
        ]),
      });
    }
    const local = await ask({ ...request, action: 'craft', offline: true });
    expect(local.urls).toEqual([]);
    expect(local.result).toMatchObject({ verdict: 'unknown', maximum: 3, market: [] });
  });

  it('shows Russian rolls and sends the same PoE 2 filters as the English copy', async () => {
    const check = (text: string) =>
      ask({ action: 'check', game: 'poe2', preferred: 'Conquerors of Wraeclast', text });
    const russian = await check(
      [
        'Класс предмета: Кольца',
        'Редкость: Редкий',
        'Кольцо вихря',
        'Кольцо с сапфиром',
        '--------',
        'Уровень предмета: 79',
        '--------',
        '+70 к максимуму здоровья',
      ].join('\r\n'),
    );
    const english = await check(
      [
        'Item Class: Rings',
        'Rarity: Rare',
        'Vortex Loop',
        'Sapphire Ring',
        '--------',
        'Item Level: 79',
        '--------',
        '+70 to maximum Life',
      ].join('\r\n'),
    );
    const query = (response: unknown) =>
      (response as { watch: { query: unknown } }).watch.query;
    expect(query(russian.result)).toEqual(query(english.result));
    expect(russian.result).toMatchObject({
      itemName: 'Кольцо вихря',
      filters: expect.arrayContaining([
        expect.objectContaining({
          label: '≈T4 · +70 к максимуму здоровья',
          enabled: true,
          min: 70,
        }),
      ]),
      watch: {
        name: 'Кольцо вихря',
        query: {
          query: {
            filters: {
              type_filters: { filters: { category: { option: 'accessory.ring' } } },
            },
            stats: [
              { filters: [{ id: 'explicit.stat_3299347043', value: { min: 70 } }] },
            ],
          },
        },
      },
    });
  });

  it('uses the exchange ID for a Russian stack and keeps its original name', async () => {
    const { result } = await ask({
      action: 'check',
      game: 'poe2',
      preferred: 'Conquerors of Wraeclast',
      text: 'Класс предмета: Валюта\r\nРедкость: Валюта\r\nСфера возвышения\r\n--------\r\nРазмер стопки: 8/20',
    });
    expect(result).toMatchObject({
      itemName: 'Сфера возвышения',
      exchange: {
        item: { id: 'exalted', name: 'Exalted Orb' },
        stackChaos: 8,
        quantity: 8,
      },
    });
  });

  it('prices Runeshapes without calling trade endpoints during a trade cooldown', async () => {
    const { result, urls } = await ask({
      action: 'rewardMarket',
      game: 'poe2',
      preferred: 'Conquerors of Wraeclast',
    });
    expect(result).toMatchObject({
      league: 'Conquerors of Wraeclast',
      game: 'poe2',
      rows: [{ name: 'Divine Orb', chaos: 300 }],
    });
    expect(
      urls.every(
        (url) =>
          url.includes('/poe2/base_items') || url.includes('/currency-exchange/poe2/'),
      ),
    ).toBe(true);
  });

  it('uses league trades for currency stacks when the name service is down', async () => {
    const fallback = join(folder, 'no-names.mjs');
    writeFileSync(
      fallback,
      STUB.replace(
        'seen.push(url);',
        "seen.push(url); if (url.includes('base_items')) throw new Error('offline');",
      ).replaceAll(DIVINE, 'Metadata/Items/Currency/CurrencyWeaponQuality'),
    );
    const { result } = await ask(
      {
        action: 'rewardMarket',
        game: 'poe2',
        preferred: 'Conquerors of Wraeclast',
      },
      fallback,
    );
    expect(result).toMatchObject({
      rows: [{ name: "Blacksmith's Whetstone", chaos: 300 }],
    });
  });

  it('prices the Urn Trap even if the character cannot equip it', async () => {
    const text = [
      'Item Class: Traps',
      'Rarity: Rare',
      'Hypnotic Implement',
      'You cannot use this item. Its stats will be ignored',
      'Urn Trap',
      '--------',
      'Trap',
      'Physical Damage: 23-35',
      'Critical Hit Chance: 10.00%',
      'Attacks per Second: 1.75',
      '--------',
      'Requires: Level 17, 19 Dex, 19 Int',
      '--------',
      'Item Level: 20',
      '--------',
      '+15 to Accuracy Rating',
    ].join('\r\n');
    const { result } = await ask({
      action: 'check',
      game: 'poe2',
      preferred: 'Conquerors of Wraeclast',
      text,
    });
    expect(result).toMatchObject({
      itemName: 'Hypnotic Implement',
      total: 2,
      watch: {
        query: {
          query: {
            filters: {
              type_filters: { filters: { category: { option: 'weapon.trap' } } },
            },
          },
        },
        seller: 'first seller',
        price: 10,
        currency: 'exalted',
      },
    });
  });

  it.each(['poe1', 'poe2'])(
    'refreshes %s by listing order and checks the target currency',
    async (game) => {
      const preferred = game === 'poe1' ? 'Covens' : 'Conquerors of Wraeclast';
      const currency = game === 'poe1' ? 'chaos' : 'exalted';
      const token = gzipSync(
        JSON.stringify({ name: 'Belt', status: { option: 'any' } }),
      ).toString('base64url');
      const url =
        (game === 'poe1'
          ? 'https://www.pathofexile.com/trade/search/'
          : 'https://pathofexile2.com/trade/search/poe2/') +
        encodeURIComponent(preferred) +
        '/' +
        token;
      const watch = {
        url,
        name: '',
        currency,
        query: null,
        target: 10,
        targetCurrency: currency,
      };
      const request = { action: 'watch', game, preferred, watch };
      const automatic = await ask({ ...request, background: true });
      expect(automatic.result).toMatchObject({
        hit: true,
        item: { price: 10, checked: expect.any(Number), currency },
      });
      const { result, urls } = await ask(request);
      expect(result).toMatchObject({
        hit: true,
        item: {
          name: 'Belt',
          seller: 'first seller',
          price: 10,
          currency,
          icon: 'https://web.poecdn.com/gen/image/first.png',
        },
      });
      for (const sellerStatus of ['securable', 'online', 'available']) {
        const response = await ask({ ...request, watch: { ...watch, sellerStatus } });
        expect(response.result).toMatchObject({
          item: {
            url,
            sellerStatus,
            resultUrl: expect.stringMatching('/' + sellerStatus + '$'),
            price: 10,
          },
        });
      }
      expect(urls).toHaveLength(2);
      expect(
        urls.every((u) => u.includes(game === 'poe1' ? '/api/trade/' : '/api/trade2/')),
      ).toBe(true);
      expect(
        (await ask({ ...request, watch: { ...watch, targetCurrency: 'divine' } })).result,
      ).toMatchObject({ hit: false });
      await expect(ask({ ...request, preferred: 'Standard' })).rejects.toThrow(
        'Скопируйте полную ссылку на поиск для выбранной игры и лиги.',
      );
    },
  );

  it('includes sent trade requests only for the selected league and ignores replies', async () => {
    const preferred = 'Conquerors of Wraeclast';
    const prefix = '2026/12/11 10:00:00 1 2 [INFO Client 3] @To Seller: ';
    const buy = prefix + 'Hi, I would like to buy your Orb listed for 2 exalted in ';
    const lines = [buy + preferred + '\r', buy + 'Standard', prefix + 'Thanks!'];
    const { result } = await ask({ action: 'trades', game: 'poe2', preferred, lines });
    expect(result).toEqual([
      expect.objectContaining({ character: 'Seller', direction: 'outgoing' }),
    ]);
  });

  it('matches a Russian trade whisper to the canonical league only', async () => {
    const lines = [
      '2026/12/21 12:34:56 123456 cffb0716 [INFO Client 1234] @От кого Искра: Здравствуйте, хочу купить у вас Кольцо за 1,5 divine в лиге Завоеватели Рэкласта (секция "Продажа"; позиция: 10 столбец, 3 ряд).',
    ];
    const request = { action: 'trades', game: 'poe2', lines };
    const { result } = await ask({ ...request, preferred: 'Conquerors of Wraeclast' });
    expect(result).toEqual([
      expect.objectContaining({
        character: 'Искра',
        direction: 'incoming',
        invite: '/invite Искра',
      }),
    ]);
    expect((await ask({ ...request, preferred: 'Standard' })).result).toEqual([]);
  });

  it('filters the selected league before limiting trade whispers', async () => {
    const preferred = 'Conquerors of Wraeclast';
    const lines = [preferred, 'HC ' + preferred, ...Array(31).fill('Standard')].map(
      (league, index) =>
        `2026/12/11 10:00:00 1 2 [INFO Client 3] @From Buyer${index}: Hi, I would like to buy your Orb listed for 2 exalted in ${league}`,
    );
    const { result } = await ask({ action: 'trades', game: 'poe2', preferred, lines });
    expect(result).toEqual([expect.objectContaining({ character: 'Buyer0' })]);
  });

  it('uses PoE 2 icons for the price check and overlay', async () => {
    const { result } = await ask({ action: 'icons', game: 'poe2' });
    expect(result).toEqual({ divine: 'https://web.poecdn.com/gen/image/poe2.png' });
  });

  it('prices the PoE 2 Currency page from PoE 2 sources only, in Exalted', async () => {
    const { result, urls } = await ask({
      action: 'market',
      preferred: 'Conquerors of Wraeclast',
      period: '24h',
      game: 'poe2',
    });
    const market = result as {
      game: string;
      league: string;
      baseId: string;
      rows: { id: string; chaos: number }[];
      categories: { id: string }[];
    };
    expect(market.game).toBe('poe2');
    expect(market.league).toBe('Conquerors of Wraeclast');
    expect(market.baseId).toBe(EXALTED);
    expect(market.rows).toEqual([
      expect.objectContaining({
        id: DIVINE,
        displayName: 'Божественная сфера',
        chaos: 300,
        icon: 'https://web.poecdn.com/gen/image/poe2.png',
      }),
    ]);
    expect(market.categories.map((entry) => entry.id)).toContain('Runes');
    const trade = urls.filter((url) => url.includes('pathofexile.com'));
    expect(trade.length).toBeGreaterThan(0);
    expect(trade.every((url) => url.includes('/api/trade2/'))).toBe(true);
    const digests = urls.filter((url) => url.includes('currency-exchange'));
    expect(digests.length).toBeGreaterThan(0);
    expect(digests.every((url) => url.includes('/currency-exchange/poe2/'))).toBe(true);
    expect(urls.some((url) => url.includes('/poe2/base_items'))).toBe(true);
  });

  it('keeps PoE 1 (and requests from older builds without a game) on PoE 1, in Chaos', async () => {
    const { result, urls } = await ask({
      action: 'market',
      preferred: null,
      period: '24h',
    });
    const market = result as { game: string; league: string; baseId: string };
    expect(market).toMatchObject({ game: 'poe1', league: 'Covens', baseId: CHAOS });
    expect(urls.some((url) => url.includes('trade2') || url.includes('poe2'))).toBe(
      false,
    );
  });
});

describe('Runeshape tooltip prices', () => {
  const base = {
    action: 'runeshapeGem',
    game: 'poe2',
    preferred: 'Conquerors of Wraeclast',
  };
  it.each([
    'Support: Runeforged Blades',
    'Skill Level 20: Grim Pillars',
    'Skill (any): Animus Exchange',
    'Skill Level 17: Skyfall',
  ])('uses listed asks for %s', async (text) => {
    const { result, urls } = await ask({ ...base, text });
    expect(result).toMatchObject({
      text: expect.stringContaining('exalted'),
      url: expect.stringContaining('/trade2/search/poe2/'),
    });
    expect(urls.every((url) => url.includes('/trade2/'))).toBe(true);
  });
  it.each([
    'Support: Unknown',
    'Skill: Grim Pillars',
    'Skill Level 21: Grim Pillars',
    'Support: Grim Pillars',
  ])('rejects %s', async (text) => {
    await expect(ask({ ...base, text })).rejects.toThrow('Не удалось определить камень');
  });
});
