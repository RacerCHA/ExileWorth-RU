import { describe, expect, it, vi } from 'vitest';
import { moneyInfo } from '../../windows/src/currencyArt';
import { TradeClient } from '@vaaluation/trade-client';
import { craftPanel, panel, settings } from '../src/panel';
import data from '../../windows/src/quick-data.json';
import { createPricing, defaultLeague as league } from '../src/pricing';

vi.mock('@decky/api', () => ({ fetchNoCors: vi.fn() }));

const bow = `Item Class: Bows
Rarity: Rare
Doom Arc
Crude Bow
--------
Item Level: 82
--------
+4 to Level of all Projectile Skills
15% increased Attack Speed
120% increased Physical Damage`;
const currency = `Класс предмета: Валюта
Редкость: Валюта
Божественная сфера
--------
Размер стопки: 2/10`;
const ring = `Класс предмета: Кольца
Редкость: Редкий
Гнев ветра
Кольцо с аметистом
--------
Уровень предмета: 82
--------
+82 к максимуму здоровья
+31% к сопротивлению огню
+23% к сопротивлению молнии`;

function fixture(ageHours = 0) {
  const values = new Map<string, unknown>();
  const store = {
    read: (key: string) => values.get(key),
    write: (key: string, value: unknown) => {
      values.set(key, value);
    },
  };
  const request = vi.fn(
    async () => new Response('{}', { status: 429, headers: { 'Retry-After': '60' } }),
  );
  // Exchange.at marks the start of the completed hour. The same snapshot
  // can contain unique-item pages collected minutes later.
  const snapshotAt = Math.max(
    data.exchange.at,
    ...Object.values(data.uniques).map((page) => page.at),
  );
  const make = () => createPricing(store, request, () => snapshotAt + ageHours * 3600000);
  return { request, make, prices: make() };
}

describe('Decky pricing', () => {
  it('keeps exchange captures offline even when a market refresh is due', async () => {
    const { request, prices } = fixture(50);
    const rune =
      'Класс предмета: Руны\nРедкость: Обычный\nРуна пустыни\n--------\nРазмер стопки: 4/10';
    const { estimate } = await prices.estimateItem(rune, league);
    expect(estimate).toMatchObject({
      exchangeOnly: true,
      quantity: 4,
      basis: 'exchange',
      confidence: 'low',
    });
    expect((await prices.estimateItem(currency, 'Private')).estimate).toMatchObject({
      basis: 'unknown',
      exchangeOnly: true,
    });
    expect(request).not.toHaveBeenCalled();
    await prices.refreshMarket();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('selects equipment art from the exact base or unique, not a generated rare name', async () => {
    const { request, prices } = fixture();
    const rare = await prices.estimateItem(bow, league);
    expect(rare.icon).toBeTruthy();
    expect(rare.icon).toEqual(moneyInfo('Crude Bow').icon);
    const unique = await prices.estimateItem(
      "Item Class: Rings\nRarity: Unique\nThief's Torment\nEmerald Ring\n--------\nItem Level: 82",
      league,
    );
    expect(unique.icon).toBeTruthy();
    expect(unique.icon).toEqual(moneyInfo("Thief's Torment").icon);
    expect(unique.icon).not.toEqual(moneyInfo('Emerald Ring').icon);
    expect(request).not.toHaveBeenCalled();
  });
  it('immediately explains the model and separates fit from sample share', async () => {
    const { request, prices } = fixture();
    const { estimate: q } = await prices.estimateItem(bow, league);
    expect(q.basis).toBe('model');
    expect(q.factors?.reduce((n, f) => n + f.points, 0)).toEqual(q.score);
    expect(q.buildFit).toBeGreaterThan(50);
    expect(q.share).toBeGreaterThan(0);
    expect(q.buildBonusPct).toBeGreaterThan(0);
    const plain = await prices.estimateItem(
      bow.replace('+4 to Level of all Projectile Skills', ''),
      league,
    );
    expect(q.low).toBeGreaterThan(plain.estimate.low!);
    expect(request).not.toHaveBeenCalled();
  });
  it('keeps the local estimate and persists a GGG cooldown across plugin reloads', async () => {
    const { request, prices, make } = fixture();
    await expect(prices.checkTrade(bow, league)).rejects.toThrow('Пауза GGG');
    const again = make();
    await expect(again.checkTrade(ring, league)).rejects.toThrow('Пауза GGG');
    expect((await again.estimateItem(ring, league)).estimate.low).toBeGreaterThan(0);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('values the stack and checks imported bulk prices without live trade', async () => {
    const { request, prices } = fixture();
    const item = await prices.estimateItem(currency, league);
    expect(item).toMatchObject({ name: 'Божественная сфера', icon: 'divine' });
    const q = item.estimate;
    expect(q).toMatchObject({ basis: 'exchange', quantity: 2 });
    const result = prices.importBulk('WTB 2 Divine Orb = 600 ex', league, true);
    expect(result.rejected).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.icon).toBe('divine');
    expect(result.rows[0]?.prices[0]).toMatchObject({
      icon: 'exalted',
      value: '600 сфер возвышения',
    });
    const preview = prices.importBulk(
      'WTS 100 Сфера хаоса = 4 Божественная сфера',
      league,
      false,
    );
    expect(preview.rows[0]?.prices[0]).toMatchObject({
      icon: 'divine',
      value: '4 божественные сферы',
    });
    expect(
      (await prices.estimateItem(currency, league)).estimate.bulk?.length,
    ).toBeGreaterThan(0);
    expect(request).not.toHaveBeenCalled();
  });
  it('separates the GGG stack value from per-unit listings and cached local prices', async () => {
    const { prices, request } = fixture();
    const online = vi
      .spyOn(TradeClient.prototype, 'getLeagues')
      .mockResolvedValue([{ id: league, text: league, realm: 'poe2' }]);
    const exchange = vi
      .spyOn(TradeClient.prototype, 'quoteExchangeItem')
      .mockResolvedValue({
        item: { id: 'divine', name: 'Divine Orb' },
        unit: 'exalted',
        source: 'bulk-exchange',
        perItemChaos: 248,
        stackChaos: 496,
        quantity: 2,
        url: 'https://example.test',
        updatedAt: data.exchange.at,
        rate: null,
        offers: [
          {
            giveCurrency: 'divine',
            giveAmount: 3,
            wantAmount: 744,
            wantCurrency: 'exalted',
            online: true,
            stock: 3,
            accountName: 'Test',
          },
        ],
      });
    try {
      const item = await prices.estimateItem(currency, league);
      const trade = await prices.checkTrade(currency, league);
      const view = panel(
        { item, trade, status: '', warning: false },
        settings(null, [league], league),
        true,
      );
      expect(view).toMatchObject({
        title: 'Божественная сфера',
        itemIcon: 'divine',
        price: '496 сфер возвышения',
        priceIcon: 'exalted',
      });
      expect(view.subtitle).toContain('2 шт.');
      expect(view.offers).toEqual([
        { label: 'От 3 шт.', value: '248 сфер возвышения', icon: 'exalted' },
      ]);
      expect(view.rows.some((r) => r.label === 'Локально · 1 шт.')).toBe(true);
      expect(exchange).toHaveBeenCalledTimes(1);
      expect(request).not.toHaveBeenCalled();
    } finally {
      online.mockRestore();
      exchange.mockRestore();
    }
  });
  it('uses the local craft model and gives context for the chance', async () => {
    const { request, prices } = fixture();
    const report = await prices.craftItem(ring, league);
    const card = craftPanel(
      {
        name: 'Гнев ветра',
        estimate: { basis: 'model', reason: '', source: '', confidence: 'low' },
      },
      settings(null, [league], league),
      true,
      report,
    );
    expect(card).toMatchObject({
      tab: 'craft',
      verdict: 'unknown',
      unit: 'Сфера возвышения',
      priceIcon: 'exalted',
    });
    expect(card.subtitle).toContain('Цель');
    expect(card.rows.filter((row) => row.value.endsWith('%'))).toHaveLength(2);
    expect(card.rows.find((row) => row.label === 'Макс. расход')?.icon).toBe('exalted');
    expect(card.rows.find((row) => row.label === 'Средняя выгода')).toBeUndefined();
    const blocked = await prices.craftItem(bow, league);
    expect(blocked.verdict).toBe('stop');
    expect(blocked.next).toBeUndefined();
    expect(blocked.reason).not.toContain('в настройках');
    expect(report.reason).not.toContain('По рынку');
    expect(request).not.toHaveBeenCalled();
  });
});
