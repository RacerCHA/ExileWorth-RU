import React from 'react';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { permanentLeagues } from '@vaaluation/shared-types';
import type { League } from '@vaaluation/shared-types';
import { LeaguePicker } from '../src/components/LeaguePicker';
import { SellersMenu } from '../src/components/SellersMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const text = (tree: ReactTestRenderer) =>
  tree.root
    .findAll((node) => (node.type as unknown) === 'Text')
    .map((node) => [node.props.children].flat().join(''))
    .join('\n');
/** Pressables by role: the toggle is a button, the choices are menu items. */
const pressables = (tree: ReactTestRenderer, role: 'button' | 'menuitem') =>
  tree.root.findAll(
    (node) =>
      typeof node.type !== 'string' &&
      node.props.accessibilityRole === role &&
      typeof node.props.onPress === 'function',
    { deep: false },
  );

describe('sellers menu', () => {
  let tree: ReactTestRenderer;
  afterEach(() => act(() => tree.unmount()));

  it('offers Instant Buyout, In Person and both, and reports the choice', () => {
    const change = jest.fn();
    act(() => {
      tree = renderer.create(<SellersMenu status="available" onChange={change} />);
    });
    expect(text(tree)).toBe('Все ▾');
    act(() => pressables(tree, 'button')[0]!.props.onPress());
    expect(
      pressables(tree, 'menuitem').map((node) => node.props.accessibilityLabel),
    ).toEqual(['Мгновенный выкуп', 'Личный обмен', 'Выкуп и личный обмен']);
    act(() => pressables(tree, 'menuitem')[0]!.props.onPress());
    expect(change).toHaveBeenCalledWith('securable');
    expect(pressables(tree, 'menuitem')).toHaveLength(0);
  });

  it('cannot be opened while a search runs', () => {
    act(() => {
      tree = renderer.create(
        <SellersMenu status="securable" onChange={() => {}} disabled />,
      );
    });
    expect(pressables(tree, 'button')[0]!.props.disabled).toBe(true);
  });
});

describe('Price Check league dropdown', () => {
  let tree: ReactTestRenderer;
  afterEach(() => act(() => tree.unmount()));

  it('opens, lists the leagues and saves the one picked', () => {
    const leagues: League[] = ['Covens', 'Hardcore Covens', 'Standard'].map((id) => ({
      id,
      text: id,
      realm: 'pc',
    }));
    const change = jest.fn();
    act(() => {
      tree = renderer.create(
        <LeaguePicker leagues={leagues} selected="Covens" onChange={change} />,
      );
    });
    expect(text(tree)).toBe('Covens ▾');
    act(() => pressables(tree, 'button')[0]!.props.onPress());
    expect(pressables(tree, 'menuitem')).toHaveLength(3);
    act(() => pressables(tree, 'menuitem')[2]!.props.onPress());
    expect(change).toHaveBeenCalledWith('Standard');
  });

  it('explains when only the permanent leagues are known', () => {
    act(() => {
      tree = renderer.create(
        <LeaguePicker
          leagues={permanentLeagues('poe2')}
          selected="Standard"
          onChange={() => {}}
        />,
      );
    });
    act(() => pressables(tree, 'button')[0]!.props.onPress());
    expect(text(tree)).toContain('показаны постоянные лиги');
  });
});
