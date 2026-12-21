import { expect, it, vi } from 'vitest';
import { russianPanel } from '../src/runeshape-russian.cjs';

const crops = [0, 40, 80].map((y) => [10, y, 60, 30]);
const labels = ['2х Большая руна барьера', '1× Сага Олрота', '10x Сфера возвышения'];

it('confirms exact Cyrillic stacks against a second render of the same rows', async () => {
  const native = vi
    .fn()
    .mockResolvedValueOnce(labels)
    .mockResolvedValueOnce(['2 x БОЛЬШАЯ РУНА БАРЬЕРА', '1х Сага Олрота', labels[2]]);
  expect(await russianPanel(crops, native)).toEqual([
    '#visible=3',
    '2x Greater Ward Rune',
    "1x Olroth's Saga",
    '10x Exalted Orb',
  ]);
  expect(native.mock.calls).toEqual([
    [crops, { language: 'ru', contrast: false }],
    [crops, { language: 'ru', contrast: true }],
  ]);
});

it('keeps only catalogued, explicitly typed and levelled Russian gems', async () => {
  expect(
    await russianPanel(crops, async () => [
      'Поддержка: Исцеляющие руны',
      'Умение уровень 17: Падение небес',
      'Камень умения 20 уровня: Дождь клинков',
    ]),
  ).toEqual([
    '#visible=3',
    'Support: Healing Runes',
    'Skill Level 17: Skyfall',
    'Skill Level 20: Rain of Blades',
  ]);
});

it('does not rank partial, conflicting, unlevelled or ambiguous Russian reads', async () => {
  expect(await russianPanel(crops, undefined)).toEqual([]);
  expect(await russianPanel(crops, async () => [])).toEqual([]);
  expect(await russianPanel(crops, async () => labels.slice(1))).toEqual([]);
  expect(
    await russianPanel(crops, async () => [labels[0], labels[0], labels[2]]),
  ).toEqual([]);
  for (const other of ['2х Руна барьера', '1х Большая руна барьера']) {
    const native = vi
      .fn()
      .mockResolvedValueOnce(labels)
      .mockResolvedValueOnce([other, ...labels.slice(1)]);
    expect(await russianPanel(crops, native), other).toEqual([]);
  }
  for (const invalid of [
    'х Большая руна барьера',
    'Iх Большая руна барьера',
    '2х Большая руна барьер',
    '2х Кольцо с сапфиром',
    'Поддержка: Падение небес',
    'Умение: Падение небес',
    'Умение уровень 21: Падение небес',
    'Умение уровень 19: Исцеляющие руны',
  ]) {
    // Two identical bad reads are still not evidence of an item or quantity.
    const native = async () => [invalid, ...labels.slice(1)];
    expect(await russianPanel(crops, native), invalid).toEqual([]);
  }
});
