import { setEnvironmentData } from 'node:worker_threads';
import { expect, it } from 'vitest';
import {
  packMask,
  serialPasses,
  helperCount,
  startPasses,
  thresholds,
} from '../src/runeshape-passes.cjs';

it('keeps OCR results in threshold order and retries a pass lost on worker exit', async () => {
  // The helper claims the queue before the main reader joins, then fails mid-scan.
  const ready = new Int32Array(new SharedArrayBuffer(4));
  setEnvironmentData('runeshape-test-ready', ready);
  const script = new URL(
    'data:text/javascript,' +
      encodeURIComponent(`
    import { getEnvironmentData, parentPort, workerData } from 'node:worker_threads';
    const ready = getEnvironmentData('runeshape-test-ready');
    const first = Atomics.add(workerData.next, 0, ${thresholds.length});
    for (let index = ${thresholds.length} - 1; index >= Math.max(first, 1); index--) {
      if (index !== 3) parentPort.postMessage({ index, text: index === 2 ? '' : String(index) });
    }
    Atomics.store(ready, 0, 1);
    Atomics.notify(ready, 0);
    throw new Error('Failed after claiming pass 3');
  `),
  );
  const frame = new Uint8Array(32 * 32).fill(180);
  const reader = {
    ptr: 0,
    core: { HEAPU8: new Uint8Array(frame.length * 4) },
    api: {
      SetVariable() {},
      SetImage() {},
      SetPageSegMode() {},
      GetUTF8Text() {
        return 'local';
      },
    },
  };
  try {
    const finish = startPasses(frame, 32, 32, Date.now() + 4000, script, 1);
    // Helpers must already be working while the main reader checks individual rows.
    Atomics.wait(ready, 0, 0, 2000);
    expect(Atomics.load(ready, 0)).toBe(1);
    const texts = await finish(reader);
    expect(texts).toEqual([
      'local',
      '1',
      '',
      'local',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
    expect(frame[0]).toBe(180);
    const serial = await startPasses(frame, 32, 32, Date.now() + 4000, script, 0)(reader);
    expect(serial).toEqual(Array(11).fill('local'));
  } finally {
    setEnvironmentData('runeshape-test-ready', undefined);
  }
});

it('bounds helper count by frame size, free memory and available CPUs', () => {
  const mib = 1024 * 1024;
  expect(helperCount(978 * 771, 2, 4096 * mib)).toBe(0);
  expect(helperCount(978 * 771, 16, 300 * mib)).toBe(0);
  expect(helperCount(978 * 771, 16, 600 * mib)).toBe(2);
  expect(helperCount(2100 * 2100, 16, 600 * mib)).toBe(1);
  expect(helperCount(2100 * 2100, 16, 4096 * mib)).toBe(4);
  expect(helperCount(978 * 771, 4, 4096 * mib)).toBe(1);
});

it('reuses only identical serial masks and restores normal OCR between scans', async () => {
  const frame = new Uint8Array(32 * 32).fill(220);
  const heap = new Uint8Array(frame.length * 4);
  let setting = '0.7';
  const calls: string[] = [];
  let fail = false;
  const reader = {
    ptr: 0,
    core: { HEAPU8: heap },
    api: {
      SetImage() {},
      SetPageSegMode() {},
      SetVariable(name: string, value: string) {
        expect(name).toBe('invert_threshold');
        setting = value;
      },
      GetUTF8Text() {
        calls.push(setting);
        if (fail && setting === '0') throw new Error('OCR failed');
        return String(calls.length);
      },
    },
  };
  const scan = () => startPasses(frame, 32, 32, Date.now() + 4000, '', 0)(reader);
  // All generated masks are white, but size and inversion mode must match too.
  const rows = await scan();
  expect(rows).toEqual(['1', '2', '3', '3', '4', '3', '5', '5', '4', '3', '6']);
  expect(calls).toEqual(['0.7', '0.7', '0', '0.7', '0', '0.7']);
  expect(setting).toBe('0.7');
  // One pixel is enough to separate the 185 and 186 thresholds.
  frame[16 * 32 + 16] = 185;
  const changed = await scan();
  expect(changed[4]).not.toBe(changed[8]);
  expect(changed[4]).not.toBe(rows[4]);
  fail = true;
  await expect(scan()).rejects.toThrow('OCR failed');
  expect(setting).toBe('0.7');
});

it('limits only the serial Orb pass to the padded reward column', async () => {
  const frame = new Uint8Array(64 * 32).fill(220);
  let region = '';
  const reader = {
    ptr: 0,
    core: { HEAPU8: new Uint8Array(frame.length * 4) },
    api: {
      SetImage() {
        region = 'full';
      },
      SetRectangle(x: number, y: number, width: number, height: number) {
        region = [x, y, width, height].join(',');
      },
      SetVariable() {},
      SetPageSegMode() {},
      GetUTF8Text: () => region,
    },
  };
  const scan = (right: number, orbRows?: { top: number; bottom: number }) =>
    startPasses(frame, 64, 32, Date.now() + 4000, '', 0, right, orbRows)(reader);
  expect(await scan(40, { top: 3, bottom: 28 })).toEqual(
    thresholds.map((threshold: number) => (threshold === 135 ? '0,3,40,25' : 'full')),
  );
  expect(await scan(40)).toEqual(
    thresholds.map((threshold: number) => (threshold === 135 ? '0,0,40,32' : 'full')),
  );
  for (const right of [0, 64, 80])
    expect(await scan(right)).toEqual(thresholds.map(() => 'full'));
});

it('uses native contrast only for nonempty pages without stack evidence', async () => {
  const frame = new Uint8Array(32 * 32).fill(220);
  let probe = 'XY';
  const reader = {
    ptr: 0,
    core: { HEAPU8: new Uint8Array(frame.length * 4) },
    api: {
      SetImage() {},
      SetPageSegMode() {},
      SetVariable() {},
      GetUTF8Text: () => probe,
    },
  };
  let calls = 0;
  const run = async (last = 'Skill: Leyline') => {
    const results = new Map<number, string>();
    const job = {
      width: 32,
      height: 32,
      pixels: frame,
      masks: new Map(),
      next: new Int32Array(new SharedArrayBuffer(4)),
      deadline: Date.now() + 4000,
    };
    await serialPasses(
      reader,
      job,
      (index: number, text: string) => results.set(thresholds[index], text),
      async () => {
        calls++;
        return ['Skill: Skyfall', '', '2x Regal Orb', 'x Rune of Liberation', last];
      },
    );
    return results;
  };
  const results = await run();
  expect(results.get(26)).toBe('Skill: Skyfall');
  for (const t of [210, 185, 186]) expect(results.has(t)).toBe(false);
  expect(results.get(32)).toBe('XY');
  expect(results.get(193)).toBe('Skill: Leyline');
  for (const last of ['', '1x Greater Ward Rune', 'x Greater Ward Rune', '2× Regal Orb'])
    expect((await run(last)).has(193)).toBe(false);
  probe = '1x Blacksmith';
  expect((await run()).size).toBe(11);
  expect(calls).toBe(5);
});

it('packs binary pages without dropping partial bytes or padding each row', () => {
  // Three 5-pixel rows crossing a byte boundary. The final bit is unused.
  const mask = Uint8Array.from([255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 0, 255]);
  expect([...packMask(mask)]).toEqual([0x55, 0x41]);
  expect([...packMask(new Uint8Array(8).fill(255))]).toEqual([255]);
});

it('reuses exact serial images across frames and invalidates changed digits, crops and geometry', async () => {
  const frame = new Uint8Array(64 * 32).fill(220);
  const cache: { previous?: Map<string, string> } = {};
  let calls = 0;
  let blank = false;
  const reader = {
    cache,
    ptr: 0,
    core: { HEAPU8: new Uint8Array(frame.length * 4) },
    api: {
      SetImage() {},
      SetRectangle() {},
      SetPageSegMode() {},
      SetVariable() {},
      GetUTF8Text() {
        calls++;
        return blank ? '' : String(calls);
      },
    },
  };
  const scan = (width = 64, right = 40, top = 0) =>
    startPasses(frame, width, frame.length / width, Date.now() + 5000, '', 0, right, {
      top,
      bottom: frame.length / width,
    })(reader);
  const initial = await scan();
  const count = calls;
  // A minor brightness change affects the raw read but no processed pixels.
  frame[16 * 64 + 16] = 221;
  const light = await scan();
  expect(calls).toBe(count + 1);
  expect(light[0]).not.toBe(initial[0]);
  expect(light.slice(1)).toEqual(initial.slice(1));
  const cropped = await scan(64, 50);
  expect(calls).toBe(count + 2);
  expect(cropped[1]).not.toBe(light[1]);
  const shorter = await scan(64, 50, 4);
  expect(calls).toBe(count + 3);
  expect(shorter[1]).not.toBe(cropped[1]);
  frame[16 * 64 + 16] = 0;
  const digit = await scan(64, 50);
  for (const i of [0, 1, 3, 6, 7, 10]) expect(digit[i]).not.toBe(cropped[i]);
  const reshaped = await scan(32, 32);
  expect(reshaped.every((text: string) => !digit.includes(text))).toBe(true);
  expect(cache.previous?.size).toBeLessThanOrEqual(thresholds.length);
  blank = true;
  frame.fill(100);
  const empty = await scan();
  expect(empty.every((text: string) => !text)).toBe(true);
  blank = false;
  expect((await scan()).every(Boolean)).toBe(true);
});

it('checks every native mask before reusing a complete contrast batch', async () => {
  const frame = new Uint8Array(32 * 32).fill(220);
  const reader = {
    ptr: 0,
    core: { HEAPU8: new Uint8Array(frame.length * 4) },
    api: {
      SetImage() {},
      SetPageSegMode() {},
      SetVariable() {},
      GetUTF8Text: () => 'plain',
    },
  };
  let calls = 0;
  let previous = new Map();
  async function run() {
    const masks = new Map();
    await serialPasses(
      reader,
      {
        width: 32,
        height: 32,
        pixels: frame,
        deadline: Date.now() + 4000,
        next: new Int32Array(new SharedArrayBuffer(4)),
        masks,
        previous,
      },
      () => {},
      async () => {
        calls++;
        return ['a', 'b', 'c', 'd', 'x Greater Ward Rune'];
      },
    );
    previous = masks;
  }
  await run();
  await run();
  expect(calls).toBe(1);
  frame[16 * 32 + 16] = 193;
  await run();
  frame[16 * 32 + 16] = 192;
  await run();
  expect(calls).toBe(3);
});
