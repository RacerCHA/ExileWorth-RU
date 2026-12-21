import { describe, expect, it } from 'vitest';
import { EXALTED_ID } from '@vaaluation/trade-client';
import {
  countedMoney,
  moneyInfo,
  currencyPng,
  localizeMoney,
  findMoney,
} from '../src/currencyArt';
import rows from '../src/currency-names.json';
import quickData from '../src/quick-data.json';

describe('Russian presentation for trade and exchange currencies', () => {
  it('covers every exchange item with a known trade id and a usable PNG', () => {
    for (const [metadata, [, id]] of Object.entries(quickData.items)) {
      if (!id) continue;
      const info = moneyInfo(id);
      expect(info.name, id).toMatch(/[а-яё]/iu);
      expect(moneyInfo(metadata).name).toBe(info.name);
    }
    for (const [, , icon] of rows) expect(currencyPng).toHaveProperty(icon!);
    for (const base64 of Object.values(currencyPng)) {
      const buf = Buffer.from(base64, 'base64');
      expect(buf.toString('hex', 0, 8)).toBe('89504e470d0a1a0a');
      expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([64, 64]);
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
