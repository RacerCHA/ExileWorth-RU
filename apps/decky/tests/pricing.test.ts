import { describe, expect, it, vi } from 'vitest';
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

function fixture() {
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
  const make = () => createPricing(store, request, () => data.exchange.at);
  return { request, make, prices: make() };
}

describe('Decky pricing', () => {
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
    const { estimate: q } = await prices.estimateItem(currency, league);
    expect(q).toMatchObject({ basis: 'exchange', quantity: 2 });
    const result = prices.importBulk('WTB 2 Divine Orb = 600 ex', league, true);
    expect(result.rejected).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(
      (await prices.estimateItem(currency, league)).estimate.bulk?.length,
    ).toBeGreaterThan(0);
    expect(request).not.toHaveBeenCalled();
  });
  it('uses the local craft model and gives context for the chance', async () => {
    const { request, prices } = fixture();
    const report = await prices.craftItem(ring, league);
    if (report.chance != null) expect(report.target).toBeTruthy();
    expect(report.reason).not.toContain('По рынку');
    expect(request).not.toHaveBeenCalled();
  });
});
