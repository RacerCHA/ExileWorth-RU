import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { OnboardingScreen } from '../src/screens/OnboardingScreen';
import {
  AccessibilityCard,
  ScreenRecordingCard,
} from '../src/components/AccessibilityHelp';
import {
  openSystemSettings,
  restartApp,
  resetAccessibility,
} from '../src/native/VLPermissions';

let mockChange: (status: { accessibility: string; inputMonitoring: string }) => void;
jest.mock('../src/native/VLEvents', () => ({
  onPermissionsChanged: (listener: typeof mockChange) => {
    mockChange = listener;
    return () => {};
  },
}));
jest.mock('../src/native/VLPermissions', () => ({
  getPermissionStatus: async () => ({
    accessibility: 'denied',
    inputMonitoring: 'notRequired',
  }),
  openSystemSettings: jest.fn(),
  restartApp: jest.fn(),
  resetAccessibility: jest.fn(),
}));
jest.mock('../src/state/SettingsContext', () => ({
  useSettings: () => ({ update: jest.fn() }),
}));

it('offers restart without resetting permission and clears help on a grant', async () => {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<OnboardingScreen onDone={() => {}} />);
  });
  const restart = () => tree.root.findByProps({ testID: 'accessibility-restart' });
  jest.mocked(restartApp).mockRejectedValueOnce(new Error('launch failed'));
  await act(async () => {
    await restart().props.onPress();
  });
  expect(JSON.stringify(tree.toJSON())).toContain('⌘Q');
  expect(restart().props.disabled).toBe(false);
  jest.mocked(restartApp).mockResolvedValueOnce(undefined);
  await act(async () => {
    await restart().props.onPress();
  });
  expect(restart().props.disabled).toBe(true);
  expect(resetAccessibility).not.toHaveBeenCalled();
  act(() => mockChange({ accessibility: 'granted', inputMonitoring: 'notRequired' }));
  expect(tree.root.findAllByProps({ testID: 'accessibility-restart' })).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).toContain('Доступ разрешён');
  act(() => tree.unmount());
});

it.each(['granted', 'denied', undefined] as const)(
  'opens Accessibility directly from the sidebar with status %s',
  (status) => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = renderer.create(<AccessibilityCard status={status} shortcut="⌃E" />);
    });
    const button = tree.root.findByProps({ testID: 'accessibility-card' });
    expect(button.props.disabled).toBeFalsy();
    jest.mocked(openSystemSettings).mockClear();
    act(() => button.props.onPress());
    expect(openSystemSettings).toHaveBeenCalledWith('accessibility');
    expect(resetAccessibility).not.toHaveBeenCalled();
    act(() => tree.unmount());
  },
);

it.each(['granted', 'denied'] as const)(
  'opens screen privacy settings with access %s',
  (status) => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ScreenRecordingCard status={status} />);
    });
    act(() => tree.root.findByProps({ testID: 'screen-recording-card' }).props.onPress());
    expect(openSystemSettings).toHaveBeenLastCalledWith('screenRecording');
    act(() => tree.unmount());
  },
);
