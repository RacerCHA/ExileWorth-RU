import React from 'react';
import { TextInput } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import type { SelectableFilter } from '@vaaluation/trade-client';
import { PriceFilterActions, PriceModifiers } from '../src/components/PriceModifiers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const filter: SelectableFilter = {
  key: 'life',
  label: '+80 to maximum Life',
  value: 80,
  min: 80,
  max: null,
  selected: true,
  statId: 'life',
  kind: 'stat',
  weight: 1,
};

describe('Mac price filter controls', () => {
  let tree: ReactTestRenderer;
  afterEach(() => {
    if (tree) act(() => tree.unmount());
  });

  it('shows the elemental breakdown below attributes without hovering', () => {
    const rows = ['Total Attributes: 15', 'Total Elemental Resistance: 0%'].map(
      (label, i) => ({
        ...filter,
        key: i ? 'combined:elemental-resistance' : 'combined:attributes',
        tooltip: i ? '0% fire + 0% cold + 0% lightning' : 'Strength',
        label,
        value: i ? 0 : 15,
        min: i ? 0 : 15,
        selected: false,
        combinedKeys: [],
      }),
    );
    function Panel() {
      const [filters, onChange] = React.useState<SelectableFilter[]>(rows);
      return (
        <PriceModifiers
          filters={filters}
          onChange={onChange}
          onValidityChange={() => {}}
        />
      );
    }
    act(() => {
      tree = renderer.create(<Panel />);
    });
    const inputs = () => tree.root.findAllByType(TextInput);
    expect(inputs().map((input) => input.props.accessibilityLabel)).toEqual(
      rows.map((r) => r.label + ' минимум для поиска'),
    );
    act(() => inputs()[1]!.props.onChangeText('60'));
    expect(
      tree.root.findByProps({ children: '0% fire + 0% cold + 0% lightning' }),
    ).toBeTruthy();
    expect(inputs().map((input) => input.props.value)).toEqual(['15', '60']);
    expect(
      rows.map(
        (r) =>
          tree.root.findByProps({ accessibilityLabel: r.label }).props.accessibilityState
            .checked,
      ),
    ).toEqual([false, true]);
  });
  it('switches between the attribute sum and individual rolls when editing', () => {
    const strength = { ...filter, key: 'str', label: 'Strength' };
    const total = {
      ...filter,
      key: 'combined:attributes',
      label: 'Total Attributes',
      combinedKeys: ['str'],
      selected: false,
    };
    function Panel() {
      const [rows, setRows] = React.useState<SelectableFilter[]>([
        total,
        strength,
        filter,
      ]);
      return (
        <PriceModifiers filters={rows} onChange={setRows} onValidityChange={() => {}} />
      );
    }
    act(() => {
      tree = renderer.create(<Panel />);
    });
    const checked = () =>
      [total, strength, filter].map(
        (row) =>
          tree.root.findByProps({ accessibilityLabel: row.label }).props
            .accessibilityState.checked,
      );
    expect(checked()).toEqual([false, true, true]);
    act(() => tree.root.findAllByType(TextInput)[0]!.props.onChangeText('45'));
    expect(checked()).toEqual([true, false, true]);
    act(() => tree.root.findByProps({ accessibilityLabel: 'Strength' }).props.onPress());
    expect(checked()).toEqual([false, true, true]);
  });

  it('edits the minimum sent to Search and reports invalid drafts', () => {
    const change = jest.fn(),
      validity = jest.fn();
    act(() => {
      tree = renderer.create(
        <PriceModifiers
          filters={[filter]}
          onChange={change}
          onValidityChange={validity}
        />,
      );
    });
    const input = tree.root.findByType(TextInput);
    act(() => input.props.onChangeText('72'));
    expect(change).toHaveBeenLastCalledWith([{ ...filter, min: 72 }]);
    act(() => input.props.onChangeText('72,5'));
    expect(change).toHaveBeenLastCalledWith([{ ...filter, min: 72.5 }]);
    act(() => input.props.onChangeText(''));
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(change).toHaveBeenCalledTimes(2);
  });

  it('lets the player change Identified to No and clear it with Any', () => {
    const choice: SelectableFilter = {
      ...filter,
      key: 'base:identified',
      kind: 'property',
      label: 'Identified',
      statId: '',
      value: null,
      min: null,
      choice: 'true',
      choices: [
        { id: 'any', label: 'Any' },
        { id: 'true', label: 'Yes' },
        { id: 'false', label: 'No' },
      ],
    };
    const change = jest.fn();
    function View() {
      const [rows, setRows] = React.useState([choice, filter]);
      return (
        <PriceModifiers
          filters={rows}
          onValidityChange={jest.fn()}
          onChange={(next) => {
            setRows(next);
            change(next);
          }}
        />
      );
    }
    act(() => {
      tree = renderer.create(<View />);
    });
    const press = (label: string) =>
      act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress());
    press('Настроить фильтры предмета');
    press('Identified No');
    expect(change).toHaveBeenLastCalledWith([
      { ...choice, choice: 'false' },
      { ...filter, selected: false },
    ]);
    press('Identified Any');
    expect(change).toHaveBeenLastCalledWith([
      { ...choice, choice: 'any', selected: false },
      { ...filter, selected: false },
    ]);
  });

  it('opens item filters, lowers level 82 to 81, and removes it without losing the roll', () => {
    const level: SelectableFilter = {
      ...filter,
      kind: 'property',
      key: 'base:ilvl',
      property: 'ilvl',
      label: 'Item level',
      value: 82,
      min: 82,
      statId: '',
    };
    const change = jest.fn();
    function View() {
      const [rows, setRows] = React.useState([level, filter]);
      return (
        <PriceModifiers
          filters={rows}
          onValidityChange={jest.fn()}
          onChange={(next) => {
            setRows(next);
            change(next);
          }}
        />
      );
    }
    act(() => {
      tree = renderer.create(<View />);
    });
    const toggle = () =>
      tree.root
        .findByProps({ accessibilityLabel: 'Настроить фильтры предмета' })
        .props.onPress();
    expect(tree.root.findAllByType(TextInput)).toHaveLength(1);
    act(toggle);
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Item level минимум для поиска' })
        .props.onChangeText('81'),
    );
    expect(change).toHaveBeenLastCalledWith([{ ...level, min: 81 }, filter]);
    act(toggle);
    act(toggle);
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Item level' }).props.onPress(),
    );
    expect(change).toHaveBeenLastCalledWith([
      { ...level, min: 81, selected: false },
      filter,
    ]);
  });

  it('opens a compact preset menu and applies −10% from the original roll', () => {
    const change = jest.fn();
    act(() => {
      tree = renderer.create(<PriceFilterActions filters={[filter]} onChange={change} />);
    });
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Минимум для поиска' }).props.onPress(),
    );
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Применить минимум −10%' })
        .props.onPress(),
    );
    expect(change).toHaveBeenLastCalledWith([{ ...filter, min: 72 }]);
    expect(
      tree.root.findByProps({ accessibilityLabel: 'Минимум для поиска' }).props
        .accessibilityState.expanded,
    ).toBe(false);
  });

  it('keeps an edited cluster passive count exact in the trade filter', () => {
    const count: SelectableFilter = {
      ...filter,
      key: 'passives',
      label: 'Adds 4 Passive Skills',
      statId: 'enchant.stat_3086156145',
      value: 4,
      min: 4,
      max: 4,
      exact: true,
    };
    const change = jest.fn();
    act(() => {
      tree = renderer.create(
        <PriceModifiers
          filters={[count]}
          onChange={change}
          onValidityChange={jest.fn()}
        />,
      );
    });
    act(() => tree.root.findByType(TextInput).props.onChangeText('5'));
    expect(change).toHaveBeenLastCalledWith([{ ...count, min: 5, max: 5 }]);
  });
});
