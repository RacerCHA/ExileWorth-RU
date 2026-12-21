import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatExchangeAmount, type ExchangeQuote } from '@vaaluation/trade-client';
import { useTheme, spacing, radii, typography } from '@vaaluation/ui';

/** Exchange quotes never reuse the trade-listing headline or its labels. */
const UNIT_NAMES: Record<string, string> = {
  chaos: 'Сфера хаоса',
  exalted: 'Сфера возвышения',
};

export function ExchangePriceCard({ quote }: { quote: ExchangeQuote }) {
  const theme = useTheme();
  // Chaos on PoE 1, exalted on PoE 2.
  const unit = quote.unit;
  const unitName = UNIT_NAMES[unit] ?? unit;
  const short = unit === 'exalted' ? 'ex' : unit === 'chaos' ? 'c' : unit;
  const payment =
    unit === 'exalted' ? 'сферы возвышения' : unit === 'chaos' ? 'сферы хаоса' : unit;
  return (
    <View style={styles.card}>
      <View style={styles.source}>
        <Text
          style={[styles.tag, { color: theme.accentText, borderColor: theme.accent }]}
        >
          Обмен
        </Text>
        <Text style={styles.detail}>Оптовые предложения · {unitName}</Text>
      </View>
      <Text style={styles.price}>
        {quote.perItemChaos === null
          ? `Нет предложений за ${payment}`
          : `${formatExchangeAmount(quote.perItemChaos)} ${short} за шт.`}
      </Text>
      {quote.stackChaos !== null && quote.quantity > 1 ? (
        <Text style={styles.stack}>
          {quote.quantity} шт. ≈ {formatExchangeAmount(quote.stackChaos)} {short}
        </Text>
      ) : null}
      <Text style={styles.detail}>
        {quote.item.id === unit
          ? `Базовая валюта — ${unitName}.`
          : `Предложений в выборке — ${quote.rate?.sampleSize ?? 0}. Возможна продажа только оптом.`}
      </Text>
      <Text style={styles.detail}>
        Проверено{' '}
        {new Date(quote.updatedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}{' '}
        · кэш до 5 мин
      </Text>
      <Text style={styles.detail}>
        Цены продавцов на сайте торговли. Заявки игровой биржи могут отличаться.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.sm },
  source: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  tag: {
    fontSize: 11,
    fontWeight: '700',
    borderWidth: 1,
    borderRadius: radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  price: { color: '#f1e9eb', fontSize: 22, fontWeight: '600' },
  stack: { color: '#e0d0d4', fontSize: typography.sizeBody },
  detail: { color: '#a8999e', fontSize: 11 },
});
