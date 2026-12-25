import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { parseItemText } from '@vaaluation/item-parser';
import { EXALTED_ID, DIVINE_ID, type ExchangeQuote } from '@vaaluation/trade-client';
import { LocalStore } from '../src/localStore';
import { QuickMarket, startLeague as league } from '../src/quickMarket';
import { BulkBook } from '../src/bulk';
import { HOUR } from '../src/marketSheet';
import data from '../src/quick-data.json';

function fixture(root?: string) {
  let time = data.exchange.at;
  const now = () => time;
  const store = new LocalStore(root);
  const rates = new QuickMarket(store, now);
  return {
    rates,
    now,
    book: new BulkBook(store, rates, now),
    advance: (delta: number) => {
      time += delta;
    },
  };
}
describe('bulk prices from separate sources', () => {
  it('decodes RU, EN, custom Discord emoji and per-unit or total prices without sending messages', () => {
    const { book, rates } = fixture();
    const copy =
      '**WTS**\n100x Chaos Orb = 4 <:divine:12000>\nWTB 25 Сфера хаоса по 12 ex\nПродам 20x Божественная сфера - 320 ex/шт\nКуплю 10 сфер хаоса @ 0,1 div\n100 chaos';
    const preview = book.run(league, 'preview', copy);
    expect(preview).toMatchObject({ stored: 0, rejected: 0 });
    const rate = rates.rate(league, 'divine')!;
    expect(preview.rows[0]).toMatchObject({
      source: 'TFT',
      side: 'WTS',
      lot: 100,
      divine: 4,
      exalted: 4 * rate,
      unit: (rate * 4) / 100,
    });
    expect(preview.rows[1]).toMatchObject({
      side: 'WTB',
      lot: 25,
      unit: 12,
      exalted: 300,
    });
    expect(preview.rows[1]?.delta).toBeCloseTo(
      (12 / rates.rate(league, 'chaos')! - 1) * 100,
    );
    expect(preview.rows[2]?.exalted).toBe(6400);
    expect(preview.rows[3]?.divine).toBeCloseTo(1);
    expect(preview.rows[4]?.chaos).toBeCloseTo(100);
    expect(book.run(league, 'save', copy).stored).toBe(4);
    expect(book.run(league, 'save', copy).stored).toBe(4);
    expect(book.compare(league, 'Chaos Orb', 20)).toMatchObject([
      { label: 'Купят TFT · 25', value: '300 ex' },
      { label: 'Продажа TFT · 100' },
    ]);
    expect(rates.rate(league, 'divine')).toBe(rate);
    expect(book.compare('Standard', 'Chaos Orb', 20)).toEqual([]);
    expect(book.run('Standard', 'clear').stored).toBe(0);
    expect(book.run(league, 'list').stored).toBe(4);
    expect(book.run(league, 'clear').stored).toBe(0);
  });
  it('rejects unknown, ambiguous and nonpositive prices and never invents missing exchange legs', () => {
    const { book } = fixture();
    const copy =
      '100 chaos = 10 div\nWTS 1:15\nWTB 100 imaginary orb = 4 div\nWTS 40 chaos = 0 div\nWTB 0 chaos = 4 div\n20 chaos = 1 div or best offer\nWTS 10 chaos = 100 chaos';
    expect(book.run(league, 'save', copy)).toMatchObject({
      rows: [],
      stored: 0,
      rejected: 7,
    });
    expect(book.run(league, 'save', 'A'.repeat(65000)).stored).toBe(0);
    const other = book.run('Unknown', 'preview', 'WTS Chaos Orb x100 : 4 div');
    expect(other.rows[0]?.price).toBe('4 div');
    expect(other.rows[0]?.exalted).toBeUndefined();
  });
  it('keeps only available lots, one per GGG seller, and expires offers by source', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bulk-'));
    try {
      const { book, advance, now } = fixture(dir);
      const offer = {
        giveCurrency: 'chaos',
        giveAmount: 10,
        wantAmount: 120,
        wantCurrency: 'exalted',
        online: true,
        stock: 10,
        accountName: 'private-name',
      };
      const quote: ExchangeQuote = {
        item: { id: 'chaos', name: 'Chaos Orb' },
        unit: 'exalted',
        source: 'bulk-exchange',
        perItemChaos: 12,
        stackChaos: 120,
        quantity: 10,
        rate: null,
        url: 'https://example.test',
        updatedAt: now(),
        offers: [
          offer,
          offer,
          { ...offer, accountName: 'two', wantAmount: 100 },
          { ...offer, accountName: 'three', stock: 9 },
          { ...offer, online: false, accountName: 'four' },
        ],
      };
      book.observe(league, quote);
      book.run(league, 'save', '@private-message\nWTS 10 chaos = 99 ex');
      expect(book.compare(league, 'Chaos Orb', 25)[1]).toEqual({
        label: 'Опт GGG · 10',
        value: '≈ 110 ex',
      });
      expect(fixture(dir).book.run(league, 'list').stored).toBe(3);
      const disk = readFileSync(join(dir, 'bulk-v1.json'), 'utf8');
      expect(disk).not.toMatch(/private|example|https|WTS 10/);
      advance(HOUR / 2);
      expect(book.run(league, 'list').stored).toBe(1);
      advance(HOUR * 3.5);
      expect(book.run(league, 'list').stored).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('retains the time of the last traded hour when a pair disappears, including across restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rolling-'));
    try {
      const { rates, advance, now } = fixture(dir);
      const stack = parseItemText(
        'Item Class: Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 5/20',
      );
      if (!stack.ok) throw Error(stack.message);
      const price = rates.exchange(stack.item, league)!;
      for (let i = 1; i <= 6; i++) {
        advance(HOUR);
        await rates.refresh({
          latestHour: () => now() - HOUR,
          markets: async () => [
            {
              league,
              volume: { [DIVINE_ID]: 10, [EXALTED_ID]: 3200 },
              hour: now() - HOUR,
            },
          ],
        });
        const next = new QuickMarket(new LocalStore(dir), now).exchange(
          stack.item,
          league,
        );
        if (i < 6)
          expect(next).toMatchObject({ at: price.at, low: price.low, confidence: 'low' });
        else
          expect(next).toMatchObject({
            basis: 'unknown',
            exchangeOnly: true,
            quantity: 5,
          });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
