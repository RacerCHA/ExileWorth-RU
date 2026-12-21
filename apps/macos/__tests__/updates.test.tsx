import React from 'react';
import { Text } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { UpdateBanner } from '../src/components/UpdateBanner';
import { describeLastCheck } from '../src/hooks/useUpdates';
import { parseUpdateStatus } from '../src/native/VLUpdates';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const available = parseUpdateStatus({
  configured: true,
  currentVersion: '0.1.16',
  latestVersion: '0.1.17',
  updateAvailable: true,
  checking: false,
  automatic: true,
  lastChecked: 1000,
  releaseNotesUrl: null,
  problem: null,
});

describe('Mac update status', () => {
  it('reads the native payload and treats anything missing as not configured', () => {
    expect(available).toMatchObject({ updateAvailable: true, latestVersion: '0.1.17' });
    expect(parseUpdateStatus(null)).toMatchObject({
      configured: false,
      updateAvailable: false,
      latestVersion: null,
      lastChecked: null,
    });
    // An "available" flag without a version is not an update.
    expect(parseUpdateStatus({ updateAvailable: true }).updateAvailable).toBe(false);
  });

  it('describes the last check in plain words', () => {
    const now = Date.UTC(2026, 11, 11, 12);
    expect(describeLastCheck(null, now)).toBeNull();
    expect(describeLastCheck(now - 10_000, now)).toBe('Только что проверено');
    expect(describeLastCheck(now - 5 * 60_000, now)).toBe('Проверено 5 мин назад');
    expect(describeLastCheck(now - 3 * 3_600_000, now)).toBe('Проверено 3 ч назад');
  });
});

describe('Mac update banner', () => {
  let tree: ReactTestRenderer;
  afterEach(() => {
    if (tree) act(() => tree.unmount());
  });
  const text = () =>
    tree.root
      .findAllByType(Text)
      .map((node) => node.props.children)
      .flat(Infinity)
      .join(' ');

  it('names both versions, updates on click, and hides on Later', () => {
    const onUpdate = jest.fn();
    act(() => {
      tree = renderer.create(<UpdateBanner status={available} onUpdate={onUpdate} />);
    });
    expect(text()).toContain('Доступна версия ExileWorth 0.1.17');
    expect(text()).toContain('У вас версия 0.1.16');
    const button = (testID: string) =>
      tree.root.find((node) => node.props.testID === testID && node.props.onPress);
    act(() => button('update-now').props.onPress());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    act(() => button('update-later').props.onPress());
    expect(tree.toJSON()).toBeNull();
  });

  it('shows nothing when this is the latest version', () => {
    act(() => {
      tree = renderer.create(
        <UpdateBanner
          status={{ ...available, updateAvailable: false }}
          onUpdate={() => {}}
        />,
      );
    });
    expect(tree.toJSON()).toBeNull();
  });
});
