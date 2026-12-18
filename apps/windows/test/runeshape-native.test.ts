import { PassThrough } from 'node:stream';
import { expect, it } from 'vitest';
import { contrastPages, confirmFullPanel } from '../src/runeshape-native.cjs';
import { nativeCandidates, panelReading } from '../src/runeshape-rows.cjs';

const rows = ['1x Rune of Liberation', '1x Thaumaturgic Flux (Level 17)', '3x Regal Orb'];
const pixels = Buffer.alloc(80 * 120, 200);
const crops = [0, 40, 80].map((y) => [10, y, 60, 30]);
const model = Buffer.from([0, 10, 13, 255]);
const core = { FS: { readFile: () => model } };

it('sends one grayscale panel and the existing English model through a bounded pipe', async () => {
  const read = (result: string | Error) => {
    const launch = (
      path: string,
      args: string[],
      options: { timeout: number; windowsHide: boolean },
      done: (error: Error | null, text?: string) => void,
    ) => {
      expect(path).toMatch(/[/\\]RewardOCR\.exe$/);
      expect(args).toEqual([]);
      expect(options.windowsHide).toBe(true);
      expect(options.timeout).toBeGreaterThan(0);
      const stdin = new PassThrough();
      const chunks: Buffer[] = [];
      stdin.on('data', (data) => chunks.push(data));
      stdin.on('end', () => {
        const frame = Buffer.concat(chunks);
        expect(frame.readUInt32LE()).toBe(model.length);
        expect(frame.readUInt32LE(4)).toBe(80);
        expect(frame.readUInt32LE(8)).toBe(150);
        expect(frame.subarray(12, 16)).toEqual(model);
        expect(frame.length).toBe(16 + 80 * 150);
        if (result instanceof Error) done(result);
        else done(null, result);
      });
      return { stdin };
    };
    return confirmFullPanel(rows, pixels, 80, crops, core, launch);
  };
  expect(await read(rows.join('\r\n\r\n'))).toBe(true);
  expect(await read(rows.join('\n').replace('3x', '8x'))).toBe(false);
  expect(await read(rows.join('\n').replace('17', '7'))).toBe(false);
  expect(await read(rows.slice(1).join('\n'))).toBe(false);
  expect(await read(new Error('timeout'))).toBeUndefined();
});

it('requires a complete independent reading and vetoes conflicting partial quantities', () => {
  const read = (i: number) => (i === 0 ? '' : rows[i]);
  const large = (i: number) => rows[i];
  expect(nativeCandidates([0, 1, 2], read, [], large)).toEqual(rows);
  expect(
    nativeCandidates([0, 1, 2], read, [['2x Rune of Liber']], large),
  ).toBeUndefined();
  expect(
    nativeCandidates([0, 1, 2], read, [], () => 'x Rune of Liberation'),
  ).toBeUndefined();
});

it('requires native agreement for border punctuation and preserves explicit 1x and 2x counts', () => {
  const labels = [
    '1x Rune of Liberation',
    '2x Rune of the Hunt',
    '1x Thaumaturgic Flux (Level 17)',
    '2x Regal Orb',
  ];
  const boxes = labels.map((_, i) => i);
  const read = (i: number) => labels[i]!;
  expect(panelReading(boxes, read)).toEqual({ labels, needsNative: false });
  expect(
    panelReading(
      boxes,
      (i: number, contrast: boolean) => read(i) + (contrast ? '' : '!'),
    ),
  ).toEqual({ labels, needsNative: true });
  for (const bad of [
    'x Rune of Liberation',
    '2x Rune of Liberation',
    '11x Rune of Liberation',
    '1x Rune of Liberatio',
    '1x Rune of Liberation 1',
  ]) {
    expect(
      panelReading(boxes, (i: number, contrast: boolean) =>
        !i && contrast ? bad : read(i) + '!',
      ),
    ).toBeUndefined();
  }
});

it('rejects legacy, truncated and failed native contrast batches', async () => {
  const images = [1, 2, 3, 4, 5].map((n) => Buffer.alloc((32 * 32) / 8, n));
  const read = (result: string | Error) =>
    contrastPages(
      core,
      32,
      32,
      images,
      2500,
      (
        path: string,
        args: string[],
        options: { timeout: number },
        done: (error: Error | null, text?: string) => void,
      ) => {
        expect(path).toMatch(/RewardOCR\.exe$/);
        expect(args).toEqual(['--binary-contrast']);
        expect(options.timeout).toBe(2500);
        const stdin = new PassThrough();
        const chunks: Buffer[] = [];
        stdin.on('data', (data) => chunks.push(data));
        stdin.on('end', () => {
          expect(Buffer.concat(chunks).subarray(12)).toEqual(
            Buffer.concat([model, ...images]),
          );
          if (result instanceof Error) done(result);
          else done(null, result);
        });
        return { stdin };
      },
    );
  expect(await read('a\0b\0\0d\0e\0')).toEqual(['a', 'b', '', 'd', 'e']);
  for (const result of [
    'a',
    'a\0b\0c\0d\0',
    'a\0b\0c\0d\0e',
    'a\0b\0c\0d\0e\0f\0',
    new Error('timeout'),
  ])
    expect(await read(result)).toBeUndefined();
});
