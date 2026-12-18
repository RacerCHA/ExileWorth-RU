const { Buffer } = require('node:buffer');
const { execFile } = require('node:child_process');
const { join } = require('node:path');
const { nativeMatches } = require('./runeshape-rows.cjs');

// Pack the entire list as one text block. Keep the left edge (stack digits)
// intact and remove the dark parchment rule at the far right.
function panelImage(pixels, stride, crops) {
  if (crops.length < 3 || crops.length > 32) return;
  const width = 20 + Math.max(...crops.map((c) => c[2]));
  const slot = 20 + Math.max(...crops.map((c) => c[3]));
  const height = slot * crops.length;
  if (width > 4200 || height > 4200 || width * height > 8 * 1024 * 1024) return;
  const image = Buffer.alloc(width * height, 255);
  for (const [i, [x, y, w, h]] of crops.entries()) {
    const end = w - Math.round(h * 0.32);
    if (
      x < 0 ||
      y < 0 ||
      end <= 0 ||
      h <= 0 ||
      x + w > stride ||
      (y + h) * stride > pixels.length
    )
      return;
    for (let j = 0; j < h; j++) {
      const src = (y + j) * stride + x;
      const dest = (i * slot + 10 + j) * width + 10;
      for (let k = 0; k < end; k++)
        image[dest + k] = Math.max(0, Math.min(255, (pixels[src + k] - 65) * 5));
    }
  }
  return { width, height, image };
}

// Run out of process so a native failure cannot take down the price reader.
// Reuse the installed WASM model in memory. No temporary screenshots or files.
async function confirmFullPanel(rows, pixels, stride, crops, core, launch = execFile) {
  try {
    const panel = panelImage(pixels, stride, crops);
    if (!panel) return false;
    const reply = await recognize(
      core,
      panel.width,
      panel.height,
      [panel.image],
      [],
      1200,
      launch,
    );
    return nativeMatches(
      rows,
      reply.split(/\r?\n/).filter((line) => line.trim()),
    );
  } catch {
    return undefined;
  }
}

function recognize(core, width, height, images, args, timeout, launch) {
  const model = core.FS.readFile('eng.traineddata');
  const header = Buffer.alloc(12);
  header.writeUInt32LE(model.length);
  header.writeUInt32LE(width, 4);
  header.writeUInt32LE(height, 8);
  return new Promise((resolve, reject) => {
    const child = launch(
      join(__dirname, 'RewardOCR.exe'),
      args,
      {
        windowsHide: true,
        timeout,
        maxBuffer: 65536,
        encoding: 'utf8',
      },
      (error, text) => (error ? reject(error) : resolve(text)),
    );
    child.stdin.on('error', reject);
    child.stdin.write(header);
    child.stdin.write(model);
    for (const image of images) child.stdin.write(image);
    child.stdin.end();
  });
}

// One short-lived helper overlaps the serial reader. Treat a missing helper,
// an old panel-only binary or a truncated response as an unconfirmed batch.
async function contrastPages(core, width, height, images, timeout, launch = execFile) {
  try {
    const text = await recognize(
      core,
      width,
      height,
      images,
      ['--binary-contrast'],
      timeout,
      launch,
    );
    const pages = text.split('\0');
    if (pages.length === 6 && pages.pop() === '') return pages;
  } catch {
    return undefined;
  }
}

module.exports = { confirmFullPanel, contrastPages };
