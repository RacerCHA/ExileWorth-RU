import React from 'react';
import { AccessibilityInfo, NativeModules, Settings, Text, View } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { CharacterBanner } from '../src/components/CharacterBanner';
import { classes, detected, resolveCharacter } from '../src/state/character';
jest.mock('react-native/Libraries/Settings/Settings', () => ({
  default: { get: jest.fn(), set: jest.fn() },
}));

it('resolves base classes and ascendancies only in the correct game', () => {
  const event = { name: 'Tester', role: 'Blood Mage', level: 42 };
  expect(detected('poe1', event)).toBeNull();
  const mage = detected('poe2', event);
  expect(mage).toEqual({
    base: 'Witch',
    name: 'Tester',
    level: '42',
    ascendancy: 'Blood Mage',
  });
  expect(
    resolveCharacter(mage, detected('poe2', { ...event, name: 'Someone', level: 50 })),
  ).toEqual(mage);
  expect(
    resolveCharacter(mage, detected('poe2', { ...event, role: 'Witch', level: 43 })),
  ).toMatchObject({ level: '43', ascendancy: 'Blood Mage' });
  expect(detected('poe1', { ...event, role: 'Duelist', level: 101 })).toBeNull();
});
it.each(['poe1', 'poe2'] as const)(
  'allows every %s portrait to be previewed and pinned without XP',
  async (game) => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<CharacterBanner game={game} activity={null} watching />);
    });
    const click = async (label: string) =>
      act(async () => {
        tree.root.findByProps({ accessibilityLabel: label }).props.onPress();
      });
    await click('Find character');
    await click('Enter manually');
    for (const [base, options] of Object.entries(classes[game])) {
      await click(base);
      await click(options[0]!);
    }
    await click('Pin character');
    expect(Settings.set).toHaveBeenCalledWith({
      ['ew.character.' + game]: expect.objectContaining({ base: 'Witch' }),
    });
    expect(
      tree.root
        .findAllByType(Text)
        .map((t) => t.props.children)
        .join(''),
    ).not.toMatch(/XP|%/);
    await click('Compact ⌃');
    await click('Expand ⌄');
    await act(async () => tree.unmount());
  },
);

it.each(['poe1', 'poe2'] as const)(
  'rotates %s artwork until an independent choice is saved',
  async (game) => {
    jest.useFakeTimers();
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    let tree!: ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <CharacterBanner
            game={game}
            activity={{
              day: 123,
              checks: 0,
              areas: {},
              area: game === 'poe1' ? 'Bone Crypt' : 'Chimeral Wetlands',
              areaLevel: game === 'poe1' ? 81 : 36,
              visitSeconds: 65,
            }}
            watching
          />,
        );
      });
      const button = (label: string) =>
        tree.root.findByProps({ accessibilityLabel: label }).props;
      expect(button('Find character').disabled).toBe(false);
      const banner = tree.root.findAllByType(View).find((v) => v.props.onLayout)!;
      act(() => banner.props.onLayout({ nativeEvent: { layout: { width: 740 } } }));
      const portrait = () =>
        tree.root.find(
          (n) => n.props.testID?.startsWith('portrait-') && typeof n.type !== 'string',
        ).props.testID;
      const initial = portrait();
      act(() => {
        jest.advanceTimersByTime(30000);
      });
      expect(portrait()).not.toBe(initial);
      const copy = tree.root
        .findAllByType(Text)
        .map((t) => t.props.children)
        .join('|');
      expect(copy).toContain(game === 'poe1' ? 'Bone Crypt' : 'Chimeral Wetlands');
      expect(copy).toContain(game === 'poe1' ? 'Area level 81' : 'Area level 36');
      expect(copy).toContain('1m 5s this visit');
      act(() => button('Choose artwork').onPress());
      expect(button('Automatic').accessibilityState.selected).toBe(true);
      act(() => button('Ranger').onHoverIn());
      expect(button('Ranger').accessibilityState.selected).toBe(false);
      act(() => button('Ranger').onPress());
      expect(button('Automatic').accessibilityState.selected).toBe(false);
      expect(button('Ranger').accessibilityState.selected).toBe(true);
      expect(Settings.set).toHaveBeenCalledWith({ ['ew.artwork.' + game]: 'Ranger' });
      act(() => button('Done').onPress());
      act(() => {
        jest.advanceTimersByTime(60000);
      });
      expect(portrait()).toBe('portrait-Ranger');
      act(() => button('Choose artwork').onPress());
      expect(button('Ranger').accessibilityState.selected).toBe(true);
      act(() => button('Done').onPress());
      expect(button('Find character').disabled).toBe(false);
    } finally {
      await act(async () => tree?.unmount());
      motion.mockRestore();
      jest.useRealTimers();
    }
  },
);

it.each(['poe1', 'poe2'] as const)(
  'only scans %s after consent and reviews before saving',
  async (game) => {
    const previous = NativeModules.VLTrade;
    const motion = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    const scan = jest
      .fn()
      .mockResolvedValue([{ name: 'Tester', role: 'Witch', level: 42 }]);
    NativeModules.VLTrade = { recentCharacters: scan };
    let tree!: ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <CharacterBanner game={game} activity={null} watching={false} />,
        );
      });
      const click = async (label: string) =>
        act(async () => {
          await tree.root.findByProps({ accessibilityLabel: label }).props.onPress();
        });
      await click('Find character');
      expect(scan).not.toHaveBeenCalled();
      jest.mocked(Settings.set).mockClear();
      await click('Scan game log');
      expect(scan).toHaveBeenCalledWith(game);
      await click('Tester · Witch · Level 42');
      expect(Settings.set).not.toHaveBeenCalled();
      await click('Pin character');
      expect(Settings.set).toHaveBeenCalledWith({
        ['ew.character.' + game]: expect.objectContaining({
          name: 'Tester',
          level: '42',
        }),
      });
    } finally {
      NativeModules.VLTrade = previous;
      motion.mockRestore();
      await act(async () => tree?.unmount());
    }
  },
);

it('shows the current area independently of character identity or XP', async () => {
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = renderer.create(
        <CharacterBanner
          game="poe2"
          activity={{
            day: 123,
            checks: 0,
            areas: {},
            area: 'Chimeral Wetlands',
            areaLevel: 36,
            visitSeconds: 142,
          }}
          watching
        />,
      );
    });
    const copy = tree.root
      .findAllByType(Text)
      .map((t) => t.props.children)
      .join('|');
    expect(copy).toContain('Chimeral Wetlands');
    expect(copy).toContain('Area level 36');
    expect(copy).toContain('2m 22s this visit');
    expect(copy).not.toMatch(/Level [0-9]|XP/);
  } finally {
    await act(async () => tree?.unmount());
    motion.mockRestore();
  }
});

it('keeps the loaded crop until the latest artwork loads during rapid switches', async () => {
  let tree!: ReactTestRenderer;
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  try {
    await act(async () => {
      tree = renderer.create(<CharacterBanner game="poe2" activity={null} watching />);
    });
    const click = (label: string) =>
      act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
    const image = (testID: string) => tree.root.findByProps({ testID }).props;
    const banner = tree.root.findAllByType(View).find((v) => v.props.onLayout)!;
    act(() => banner.props.onLayout({ nativeEvent: { layout: { width: 740 } } }));
    click('Choose artwork');
    click('Duelist');
    const first = image('portrait-Duelist');
    act(() => first.onLoad());
    click('Warrior');
    expect(image('previous-Duelist').style).toEqual(first.style);
    click('Witch');
    expect(image('previous-Duelist').style).toEqual(first.style);
    expect(tree.root.findAllByProps({ testID: 'portrait-Warrior' })).toHaveLength(0);
    act(() => image('portrait-Witch').onLoad());
    expect(tree.root.findAllByProps({ testID: 'previous-Duelist' })).toHaveLength(0);
  } finally {
    motion.mockRestore();
    await act(async () => tree?.unmount());
  }
});
