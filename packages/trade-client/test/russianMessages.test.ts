import { describe, expect, it } from 'vitest';
import { russianTradeMessage, russianTradeWarning, TradeError } from '../src';

describe('Russian price-check messages', () => {
  it('preserves the amount, currency, age and rate-limit interval', () => {
    expect(russianTradeMessage('Cached first ask · 2.5 divine · 42s ago')).toBe(
      'Минимум из кэша · 2.5 divine · 42 с назад',
    );
    const error = new TradeError(
      'rate_limited',
      'Rate limited by the trade API. Try again in 3s.',
      3000,
    );
    expect(russianTradeMessage(error.message)).toBe(
      'Лимит запросов. Повторите через 3 с.',
    );
    expect(error.retryAfterMs).toBe(3000);
    expect(error.message).toMatch(/^Rate limited/);
  });
  it('keeps server details and unknown messages intact', () => {
    expect(
      russianTradeMessage('The trade API rejected the search (HTTP 400). Invalid query.'),
    ).toBe('Сайт торговли отклонил запрос (HTTP 400). Invalid query.');
    expect(russianTradeMessage('Не удалось определить «Ремень».')).toBe(
      'Не удалось определить «Ремень».',
    );
    expect(russianTradeMessage('Other error')).toBe('Other error');
  });
  it('keeps the affected item, modifier or filter identifiable', () => {
    expect(
      russianTradeMessage(
        'No trade category for “Ремни” in PoE 2. Check the game selector and copy the item again.',
      ),
    ).toContain('«Ремни» нет торговой категории в PoE 2');
    expect(
      russianTradeMessage(
        "This item's modifier is not supported yet: “+15 к силе”. Check this item on the trade site.",
      ),
    ).toContain('Свойство «+15 к силе»');
    expect(
      russianTradeMessage(
        'Quality minimum exceeds the maximum. Lower the minimum or untick the maximum.',
      ),
    ).toContain('Минимальное качество');
    expect(
      russianTradeWarning({ kind: 'single-seller', message: 'Original warning' }),
    ).toContain('одного продавца');
  });
});
