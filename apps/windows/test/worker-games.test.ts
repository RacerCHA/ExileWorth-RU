import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
globalThis.fetch = async (url) => {
  url = String(url);
  seen.push(url);
  const poe2 = url.includes('/trade2/') || url.includes('/poe2/');
  if (url.endsWith('/data/leagues'))
    return json({ result: [{ id: poe2 ? 'Conquerors of Wraeclast' : 'Covens', realm: poe2 ? 'poe2' : 'pc', text: poe2 ? 'Conquerors of Wraeclast' : 'Covens' }] });
  if (url.endsWith('/data/static')) return json({ result: [{ id: 'Currency', entries: [{id:'divine',text:'Divine Orb',image:poe2?'/gen/image/poe2.png':'/gen/image/poe1.png'}] }] });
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

async function ask(request: object): Promise<{ result: unknown; urls: string[] }> {
  const child = spawn(process.execPath, ['--import', stub, worker], {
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
