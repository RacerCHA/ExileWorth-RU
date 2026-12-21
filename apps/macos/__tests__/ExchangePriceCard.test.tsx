import React from 'react';
import { Text } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import type { ExchangeQuote } from '@vaaluation/trade-client';
import { ExchangePriceCard } from '../src/components/ExchangePriceCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const quote: ExchangeQuote = {
  item: { id: 'betrayal-thread', name: 'Betrayal Thread' },
  source: 'bulk-exchange',
  unit: 'chaos',
  perItemChaos: 0.0025,
  stackChaos: 0.05,
  quantity: 20,
  offers: [],
  rate: null,
  updatedAt: 1000,
  url: 'https://www.pathofexile.com/trade/exchange/Covens',
};
describe('Mac exchange quote', () => {
  let tree: ReactTestRenderer;
  afterEach(() => {
    if (tree) act(() => tree.unmount());
  });
  function text() {
    return tree.root
      .findAllByType(Text)
      .map((node) => node.props.children)
      .flat(Infinity)
      .join(' ');
  }
  it('labels the source Exchange and shows fractional per-item and stack values', () => {
    act(() => {
      tree = renderer.create(<ExchangePriceCard quote={quote} />);
    });
    expect(text()).toContain('Обмен');
    expect(text()).toContain('Оптовые предложения');
    expect(text()).toContain('0.0025 c за шт.');
    expect(text()).toContain('0.05');
    expect(text()).toContain('Заявки игровой биржи могут отличаться');
  });
  it('shows an unavailable exchange rate without inventing a zero price', () => {
    act(() => {
      tree = renderer.create(
        <ExchangePriceCard quote={{ ...quote, perItemChaos: null, stackChaos: null }} />,
      );
    });
    expect(text()).toContain('Нет предложений за сферы хаоса');
    expect(text()).not.toContain('0 c за шт.');
    expect(text()).not.toContain('шт. ≈');
  });
  it('prices Path of Exile 2 exchange quotes in exalted orbs', () => {
    act(() => {
      tree = renderer.create(
        <ExchangePriceCard
          quote={{
            ...quote,
            item: { id: 'divine', name: 'Divine Orb' },
            unit: 'exalted',
            perItemChaos: 410,
            stackChaos: 820,
            quantity: 2,
          }}
        />,
      );
    });
    expect(text()).toMatch(/Оптовые предложения ·\s+Сфера возвышения/);
    expect(text()).toContain('410 ex за шт.');
    expect(text()).not.toContain('chaos');
  });
});
