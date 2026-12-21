import { describe, expect, it } from 'vitest';
import { EXALTED_ID } from '@vaaluation/trade-client';
import {
  countedMoney,
  moneyInfo,
  itemIcons,
  localizeMoney,
  findMoney,
} from '../src/currencyArt';
import rows from '../src/currency-names.json';
import quickData from '../src/quick-data.json';
import { parseItemText } from '@vaaluation/item-parser';
import { itemIconName } from '../src/gearValue';

describe('Russian presentation for trade and exchange currencies', () => {
  it('uses original PoE 2 inventory images for every supported exchange id', () => {
    for (const [metadata, [, id]] of Object.entries(quickData.items)) {
      if (!id) continue;
      const info = moneyInfo(id);
      expect(info.name, id).toMatch(/[а-яё]/iu);
      expect(info.icon, id).toBe(id);
      expect(moneyInfo(metadata), metadata).toEqual(info);
      expect(itemIcons[id], id).toBeTruthy();
    }
    for (const [, , icon] of rows) if (icon) expect(itemIcons).toHaveProperty(icon);
    for (const [key, url] of Object.entries(itemIcons)) {
      expect(key).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(url).toMatch(
        /^https:\/\/web\.poecdn\.com\/gen\/image\/[\w-]+\/[a-f0-9]+\/(?:[\w-]|%20)+\.png$/,
      );
      const [, , record] = JSON.parse(
        Buffer.from(url.split('/')[5]!, 'base64url').toString('utf8'),
      );
      expect(record.realm).toBe('poe2');
      expect(record.f).toMatch(/^2DItems\//);
    }
  });
  it('looks up exact items and never substitutes another unique or a class symbol', () => {
    const url = (id: string) => itemIcons[moneyInfo(id).icon];
    expect(url('ex')).toMatch(/\/CurrencyAddModToRare\.png$/);
    expect(url('div')).toMatch(/\/CurrencyModValues\.png$/);
    expect(url('chaos')).toMatch(/\/CurrencyRerollRare\.png$/);
    expect(url('Большая руна решительности')).toMatch(/\/IntRuneTier3\.png$/);
    expect(url('Грубый лук')).toMatch(/\/Bow01\.png$/);
    expect(url('Amethyst Ring')).toMatch(/\/AmethystRing\.png$/);
    expect(url("Thief's Torment")).toMatch(/\/ThiefsTorment\.png$/);
    expect(url('temporalis')).not.toBe(url('Temporalis'));
    expect(moneyInfo('temporalis').name).toContain('Ключ');
    expect(moneyInfo('Temporalis').name).toBe('Темпоралис');
    expect(url('Воровская мука')).toBe(url("Thief's Torment"));
    expect(url('Unknown Jeweller’s Orb')).toBeUndefined();
    // GGG returns the same image for these tiers. Keep distinct trade keys and captions.
    expect(url('perfect-exalted-orb')).toBe(url('ex'));
    expect(moneyInfo('perfect-exalted-orb').name).toBe('Совершенная сфера возвышения');
  });
  it('distinguishes the three Grand Spectrum jewels by their exact bases', () => {
    for (const base of ['Ruby', 'Emerald', 'Sapphire']) {
      const parsed = parseItemText(
        'Item Class: Jewels\nRarity: Unique\nGrand Spectrum\n' +
          base +
          '\n--------\nItem Level: 80',
      );
      if (!parsed.ok) throw Error('Missing fixture');
      const key = moneyInfo(itemIconName(parsed.item)).icon;
      expect(itemIcons[key]?.endsWith('/GrandSpectrum_' + base + '.png')).toBe(true);
    }
  });
  it('inflects the displayed unit, but keeps menu and search names unchanged', () => {
    expect(countedMoney('exalted', '3–112')).toBe('сфер возвышения');
    expect(countedMoney('div', '1,5')).toBe('божественной сферы');
    expect(countedMoney('div', '1 002')).toBe('божественные сферы');
    expect(countedMoney('chaos', '101')).toBe('сфера хаоса');
    expect(moneyInfo('exalted').name).toBe('Сфера возвышения');
  });
  it('matches exact names including variants, without changing unknown items', () => {
    for (const alias of [EXALTED_ID, 'Exalted Orb', 'exalted', 'ВОЗВ.', 'ex']) {
      expect(moneyInfo(alias)).toEqual({
        name: 'Сфера возвышения',
        short: 'возв.',
        icon: 'exalted',
      });
    }
    expect(moneyInfo('Perfect Exalted Orb').icon).not.toBe(moneyInfo('ex').icon);
    expect(moneyInfo('Perfect Orb of Augmentation').icon).not.toBe(moneyInfo('aug').icon);
    expect(moneyInfo('Unknown token')).toEqual({
      name: 'Unknown token',
      short: 'Unknown token',
      icon: '',
    });
    expect(moneyInfo('Uncut Skill Gem').name).toBe('Неогранённый камень умения');
    expect(findMoney('Лот 2 × Совершенная сфера хаоса')).toBe('Совершенная сфера хаоса');
    expect(findMoney('10 бож.')).toBe('бож.');
    expect(localizeMoney('4 div ≈ 300 ex / 100 chaos')).toBe(
      '4 бож. ≈ 300 возв. / 100 хаос',
    );
    expect(localizeMoney('Text · perfect-exalted-orb · divine_link')).toBe(
      'Text · perfect-exalted-orb · divine_link',
    );
  });
});
