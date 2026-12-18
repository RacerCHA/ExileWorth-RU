const { setTimeout: pause } = require('node:timers/promises');
const { Buffer } = require('node:buffer');
const { contrastPages } = require('./runeshape-native.cjs');
const { createHash } = require('node:crypto');
const { availableParallelism, freemem } = require('node:os');
const { Worker } = require('node:worker_threads');
const { setTimeout, clearTimeout } = require('node:timers');

const thresholds = [0, 135, 26, 32, 185, 210, -185, -12, 186, 193, 165];

// The native probes use only 0 and 255. Pack each page continuously
// (no row padding), least significant bit first, including the last partial byte.
function packMask(mask) {
  const bytes = Buffer.alloc(Math.ceil(mask.length / 8));
  for (let i = 0; i < mask.length; i++) bytes[i >> 3] |= (mask[i] & 1) << (i & 7);
  return bytes;
}

function readContrast(
  { core, api, ptr },
  { pixels, width, height, masks, orbRight, orbRows, previous },
  threshold,
  capture = false,
) {
  const scale = threshold < 0 ? 2 : 1;
  const stride = width * scale;
  const mask = core.HEAPU8.subarray(ptr, ptr + pixels.length * scale * scale);
  const darkOnWhite = threshold !== 0 && threshold !== 135 && threshold !== 165;
  if (darkOnWhite) mask.fill(255);
  if (threshold < 0) {
    for (let y = 10; y < height - 10; y++)
      for (let x = 10; x < width - 10; x++) {
        const i = y * width + x;
        const bg =
          (pixels[i - 5] +
            pixels[i + 5] +
            pixels[i - width * 5] +
            pixels[i + width * 5] +
            pixels[i - 6 * width - 7] +
            pixels[i + 6 * width + 7] +
            pixels[i + 6 * width - 7] +
            pixels[i - 6 * width + 7]) /
          8;
        if (bg < (threshold === -185 ? 184 : 180)) continue;
        const value =
          threshold === -185
            ? 128 + 8 * (pixels[i] - 185)
            : 255 - 5 * (bg - pixels[i] - 12);
        const j = y * 2 * stride + x * 2;
        mask[j] =
          mask[j + 1] =
          mask[j + stride] =
          mask[j + stride + 1] =
            Math.max(0, Math.min(255, value));
      }
  }
  if (threshold > 165 || (threshold > 0 && threshold < 100))
    for (let y = 8; y < height - 8; y++) {
      for (let i = y * width + 8; i < (y + 1) * width - 8; i++) {
        if (
          // Local contrast recovers narrow quantity digits against uneven parchment.
          (threshold < 100
            ? pixels[i] + threshold <
              Math.max(
                pixels[i - 6],
                pixels[i + 6],
                pixels[i - width * 6],
                pixels[i + width * 6],
              )
            : pixels[i] < threshold) &&
          pixels[i - 8] + pixels[i + 8] + pixels[i - 8 * width] + pixels[i + 8 * width] >
            690
        )
          mask[i] = 0;
      }
    }
  // Keep the thin leading 1 on bright double-height currency rows.
  // Only accept complete Orb stacks from this extra contrast pass.
  if (threshold === 135)
    for (let i = 0; i < pixels.length; i++)
      mask[i] = Math.max(0, Math.min(255, (pixels[i] - 135) * 4));
  if (threshold === 0) mask.set(pixels);
  if (threshold === 165) {
    for (let i = 0; i < pixels.length; i++) mask[i] = pixels[i] > 165 ? 255 : 0;
  }
  if (capture) return packMask(mask);
  // The same frame with a slight background change can still produce
  // identical contrast images. Match the full mask, geometry, crop and
  // inversion mode. Never reuse a native result as WASM confirmation.
  const autoInvert = !darkOnWhite || threshold === 185 || threshold === 186;
  const right =
    threshold === 135 && masks && orbRight > 0 && orbRight < width ? orbRight : stride;
  const band = threshold === 135 && masks && orbRows;
  const top = band ? band.top : 0;
  const bottom = band ? band.bottom : height * scale;
  let key;
  if (masks) {
    const mode = darkOnWhite ? (autoInvert ? 'auto' : 'dark') : threshold;
    key = [
      mode,
      stride,
      height * scale,
      right,
      top,
      bottom,
      createHash('sha256').update(mask).digest('hex'),
    ].join(':');
    if (masks.has(key)) return masks.get(key);
    const cached = previous?.get(key);
    if (cached) {
      masks.set(key, cached);
      return cached;
    }
  }
  api.SetImage(ptr, stride, height * scale, 1, stride);
  // Only the Orb probe ignores tooltip and title text. SetImage resets
  // the rectangle for the next pass, including after a failed read.
  if (right < stride || top || bottom < height * scale)
    api.SetRectangle(0, top, right, bottom - top);
  api.SetPageSegMode(11);
  if (!key) return api.GetUTF8Text();

  // These masks isolate dark strokes on light parchment. Avoid re-reading
  // them as light-on-dark. Keep both polarities for raw frames and tooltips.
  if (!autoInvert) api.SetVariable('invert_threshold', '0');
  try {
    const text = api.GetUTF8Text();
    masks.set(key, text);
    return text;
  } finally {
    if (!autoInvert) api.SetVariable('invert_threshold', '0.7');
  }
}

// Each thread owns its own Tesseract instance. Only the read-only grayscale
// frame and next pass index are shared. Merge by index, never completion time.
function consumePasses(reader, job, save) {
  while (Date.now() < job.deadline) {
    const index = Atomics.add(job.next, 0, 1);
    if (index >= thresholds.length) break;
    save(index, readContrast(reader, job, thresholds[index]));
  }
}

function helperCount(frameLength, cpus = availableParallelism(), free = freemem()) {
  // Keep at least 256 MiB in reserve. Budget extra memory for the enlarged
  // passes on high-resolution captures, and leave CPU time for the game.
  const mib = 1024 * 1024;
  const perHelper = 128 * mib + 32 * frameLength;
  const capacity = Math.floor((free - 256 * mib) / perHelper);
  return Math.max(0, Math.min(4, Math.floor((cpus - 1) / 2), capacity));
}

// Match the helper’s page order. Only 185 and 186 use automatic inversion.
const nativeThresholds = [26, 210, 185, 186, 193];
// Match the reward parser: a missing digit requires a gap after x.
// Bare fragments like "XY" are common in the background.
const stackPrefix = /^\s*(?:[0-9Il]+\s*[xX×]\s*|[xX×]\s+)[A-Za-z]/m;
async function serialPasses(reader, job, save, recognize = contrastPages) {
  const { width, height, deadline } = job;
  // Probe a local-contrast mask with the original reader. If stack text
  // survives, the other masks usually need quantity verification too.
  const probe = readContrast(reader, job, 32);
  if (stackPrefix.test(probe) || deadline - Date.now() < 3000) {
    // The serial mask cache already holds the probe.
    consumePasses(reader, job, save);
    return;
  }
  save(thresholds.indexOf(32), probe);
  const images = nativeThresholds.map((t) => readContrast(reader, job, t, true));
  // The helper processes the five masks together. Reuse a successful
  // batch only if every input matches, in the same order.
  const hash = createHash('sha256');
  for (const image of images) hash.update(image);
  const key = 'native:' + width + ':' + height + ':' + hash.digest('hex');
  const cached = job.previous?.get(key);
  let pending = !cached;
  const batch =
    cached ??
    recognize(reader.core, width, height, images, 2500)
      .catch(() => undefined)
      .finally(() => {
        pending = false;
      });
  // Let the pipe drain between synchronous reads.
  for (const [index, threshold] of thresholds.entries()) {
    if (threshold === 32 || nativeThresholds.includes(threshold)) continue;
    if (pending) await pause(8);
    if (Date.now() >= deadline) break;
    save(index, readContrast(reader, job, threshold));
  }
  const pages = await batch;
  if (pages?.length === nativeThresholds.length && pages.every((page) => page.trim()))
    job.masks.set(key, pages);
  pages?.forEach((text, i) => {
    // A blank page or even a partial stack needs the original reader.
    // Leave that slot empty for the ordered recovery loop below.
    if (text.trim() && !stackPrefix.test(text))
      save(thresholds.indexOf(nativeThresholds[i]), text);
  });
}

// Launch as soon as a full scan is certain. The caller can continue reading
// strips with its own OCR instance until it joins the shared queue.
function startPasses(
  frame,
  width,
  height,
  deadline,
  script,
  helpers = helperCount(frame.length),
  orbRight = width,
  orbRows,
) {
  // Helpers exit after this frame. Currency scans and idle sessions don't
  // keep extra OCR models resident.
  const pixels = helpers ? new Uint8Array(new SharedArrayBuffer(frame.length)) : frame;
  if (helpers) pixels.set(frame);
  const next = new Int32Array(new SharedArrayBuffer(4));
  const job = { pixels, width, height, deadline, next, orbRight, orbRows };
  const texts = [];
  const pending = [];
  const save = (index, text) => {
    texts[index] = text;
  };
  for (let i = 0; i < helpers && Date.now() < deadline; i++) {
    let worker;
    try {
      worker = new Worker(script, { workerData: job });
    } catch {
      break;
    }
    pending.push(
      new Promise((resolve) => {
        // Keep a stalled helper inside the host's capture timeout.
        const timer = setTimeout(() => worker.terminate(), deadline - Date.now() + 1000);
        worker.on('message', ({ index, text }) => save(index, text));
        // Worker errors also emit exit. Missing passes are retried below.
        worker.once('error', () => {});
        worker.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      }),
    );
  }
  if (!pending.length) job.masks = new Map();
  return async function finish(reader) {
    if (job.masks) job.previous = reader?.cache?.previous;
    try {
      if (!reader) Atomics.store(next, 0, thresholds.length);
      // Keep 256 MiB available to the game. Allow 32 MiB for native OCR
      // plus the original four-frame budget. Both copies of the five
      // packed masks together use about 1.25 frames.
      else if (
        job.masks &&
        reader.core.FS &&
        frame.length <= 2300000 &&
        freemem() >= 288 * 1024 * 1024 + 4 * frame.length &&
        deadline - Date.now() >= 3000
      )
        await serialPasses(reader, job, save);
      else consumePasses(reader, job, save);
    } finally {
      await Promise.all(pending);
      if (helpers) pixels.fill(0);
    }
    if (!reader) return;
    // A helper can fail after claiming a pass. Use the original frame to
    // recover it, without changing the order used for parsing or ranking.
    for (let i = 0; i < thresholds.length && Date.now() < deadline; i++) {
      if (texts[i] === undefined)
        texts[i] = readContrast(
          reader,
          job.masks ? job : { pixels: frame, width, height },
          thresholds[i],
        );
    }
    // Retain just one complete serial scan's digests and text, never pixels.
    if (reader.cache && job.masks && thresholds.every((_, i) => texts[i] !== undefined))
      reader.cache.previous = job.masks;
    return texts;
  };
}

module.exports = {
  packMask,
  serialPasses,
  consumePasses,
  startPasses,
  thresholds,
  helperCount,
};
