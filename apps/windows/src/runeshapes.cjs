// Offline reader. Each frame contains width and height (uint32 LE), then one byte per pixel.
const { Buffer } = require('node:buffer');
const { createHash } = require('node:crypto');
const { consumePasses, startPasses, thresholds } = require('./runeshape-passes.cjs');
const { workerData, parentPort } = require('node:worker_threads');
const { confirmFullPanel } = require('./runeshape-native.cjs');
const strips = new Map();
// The model and WASM are embedded in the shipped script. No network or image files.
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const create = require('tesseract.js-core/tesseract-core-simd-lstm.wasm.js');
const english = require('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');

const { supports, skills } = require('./runeshape-gems.json');

const {
  currencyStack,
  hasStackPrefix,
  missingRune,
  needsCurrencyRetry,
  needsSagaRetry,
  mergeStackReads,
  thaneStack,
  findRows,
  panelReading,
  completeBands,
  nativeCandidates,
  nativeMatches,
} = require('./runeshape-rows.cjs');

// Merge complete catalog names across passes. A hidden level is never borrowed
// from another row. Tooltip levels apply only to their exact title.
function readPanel(list, titles, candidates, heading) {
  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  // A complete skill prefix is mandatory. Correct a single substitution
  // only when the bundled gem catalog supplies one unambiguous match.
  const lines = list.map(normalize).map((line) => {
    const clean = line.replace(/^.{1,9}?\b(skill|support) /, '$1 ');
    const hit = /^(skill(?: level (?:[1-9]|1[0-9]|20))?|support) (.{8,})$/.exec(clean);
    if (!hit) return clean;
    const catalog = (hit[1] === 'support' ? supports : skills).map(normalize);
    if (catalog.includes(hit[2])) return clean;
    const matches = catalog.filter(
      (key) =>
        key.length === hit[2].length &&
        [...key].filter((c, i) => c !== hit[2][i]).length === 1,
    );
    return matches.length === 1 ? hit[1] + ' ' + matches[0] : clean;
  });
  const title = titles.map(normalize).filter(Boolean);
  const hasPanel =
    heading ||
    lines.filter((l) => /^(skill|support|verisium pile)/.test(l)).length >= 2 ||
    candidates.size >= 2;
  // The highlighted row can be obscured. An isolated rune tooltip can
  // still provide a unit price, but never an inferred quantity.
  const tooltip = titles
    .map((line) => line.trim().replace(/’/g, "'"))
    .find(
      (line) =>
        /^(?:[A-Z][A-Z' -]* )?RUNE(?: OF [A-Z][A-Z' -]+)?$/.test(line) && line !== 'RUNE',
    );
  if (!hasPanel && !tooltip) return [];
  if (
    tooltip &&
    ![...candidates].some(
      (row) => normalize(row.slice(row.indexOf(' ') + 1)) === normalize(tooltip),
    )
  )
    candidates.add('?x ' + tooltip);
  if (!hasPanel) return [...candidates];
  const rows = [];
  for (const name of [...supports, ...skills]) {
    const key = normalize(name);
    const support = supports.includes(name);
    // Ignore a short icon fragment only if the list confirms the same skill.
    const hover = title.findIndex(
      (t) =>
        t === key ||
        (t.endsWith(' ' + key) &&
          t.length <= key.length + 4 &&
          lines.some((l) => l.startsWith('ski') && l.endsWith(' ' + key))),
    );
    const hits = lines.filter(
      (l) => l === key || (l.endsWith(' ' + key) && /^(ski|support)/.test(l)),
    );
    if (!hits.length && hover < 0) continue;
    if (support) {
      rows.push('Support: ' + name);
      continue;
    }
    const levels = new Set();
    for (const hit of hits) {
      const m = /^skill level ([1-9]|1[0-9]|20) /.exec(hit);
      if (m) levels.add(m[1]);
    }
    if (!levels.size && hover >= 0) {
      const level = title
        .slice(hover + 1, hover + 13)
        .find((l) => /^level ([1-9]|1[0-9]|20)$/.test(l));
      if (level) levels.add(level.split(' ')[1]);
    }
    // A panel may offer an explicit level and a separate unspecific roll.
    // A tooltip refines only a single otherwise unlevelled offer.
    for (const level of levels) rows.push('Skill Level ' + level + ': ' + name);
    if (
      !levels.size ||
      (hits.includes('skill ' + key) && hits.some((h) => /^skill level \d+ /.test(h)))
    )
      rows.push('Skill (any): ' + name);
  }
  if (lines.includes('verisium pile')) rows.push('Verisium Pile');
  return [...rows, ...candidates].slice(0, 96);
}

// OCR single reward strips independently before the wider fallback passes.
// Only retry a missing leading digit when the SAME row contains the
// multiplication mark. Require two independent threshold reads to agree.
function leadingDigit(api, core, ptr, pixels, width, x, top, end, size) {
  const w = Math.floor(size * 0.32),
    h = end - top,
    stride = w + 24;
  if (w < 5 || h < 8 || stride * (h + 24) > pixels.length * 4) return '';
  const mask = core.HEAPU8.subarray(ptr, ptr + stride * (h + 24));
  api.SetVariable('tessedit_char_whitelist', '0123456789');
  try {
    let result = '';
    for (const threshold of [145, 165]) {
      mask.fill(255);
      for (let j = 1; j < h - Math.ceil(h * 0.15); j++)
        for (let i = 0; i < w; i++)
          if (pixels[(j + top) * width + x + i] < threshold)
            mask[(j + 12) * stride + i + 12] = 0;
      api.SetImage(ptr, stride, h + 24, 1, stride);
      api.SetPageSegMode(10);
      const digit = api.GetUTF8Text().trim();
      if (!/^[1-9]$/.test(digit) || (result && result !== digit)) return '';
      result = digit;
    }
    return result;
  } finally {
    api.SetVariable('tessedit_char_whitelist', '');
  }
}

function stripBounds(pixels, width, box, recover) {
  let { x, right, top, end } = box;
  // The right-aligned label follows the blank space after the symbols.
  const pad = Math.floor((end - top) * 0.15);
  const inset = recover ? Math.floor(pad * 1.8) : pad;
  let gap = 0,
    separated = false;
  for (let i = right - 1; i >= x; i--) {
    let empty = true;
    for (let j = top + inset; j < end - inset; j++)
      if (pixels[j * width + i] < (recover ? 158 : 191)) {
        empty = false;
        break;
      }
    gap = empty ? gap + 1 : 0;
    if (gap > box.size * (recover ? 0.36 : 0.6) && right - i > box.size * 1.8) {
      separated = true;
      x = i + Math.floor(gap / 2);
      break;
    }
  }
  return { x, right, top: top + pad, end: end - pad, separated };
}

function readStrip(api, core, ptr, pixels, width, box, scale, mode = 'plain') {
  const { x, right, top, end, separated } = stripBounds(
    pixels,
    width,
    box,
    mode !== 'plain',
  );
  // A missing gutter could mean a clipped quantity. Only accelerate
  // fully separated labels, and never use a reconstructed digit here.
  if ((mode === 'verify' || mode === 'contrast') && !separated) return '';
  const w = (right - x) * scale,
    h = (end - top) * scale;
  const mask = core.HEAPU8.subarray(ptr, ptr + w * h);
  mask.fill(255);
  for (let j = 0; j < h; j++) {
    const offset = (top + Math.floor(j / scale)) * width + x;
    for (let i = 0; i < w; i++) {
      const g = pixels[offset + Math.floor(i / scale)];
      mask[j * w + i] =
        mode === 'contrast'
          ? Math.max(0, Math.min(255, (g - 100) * 5))
          : scale === 1
            ? g
            : Math.max(0, Math.min(255, (g - 157) * 4));
    }
  }
  // Cache just the raw read. Leading digit recovery also looks outside this mask.
  const key = w + ':' + h + ':' + createHash('sha256').update(mask).digest('hex');
  let text = strips.get(key);
  if (text === undefined) {
    api.SetImage(ptr, w, h, 1, w);
    api.SetPageSegMode(7);
    text = api.GetUTF8Text().trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
    if (/thane /i.test(text)) text = thaneStack(text) ?? text;
    if (text) strips.set(key, text);
    if (strips.size > 192) strips.delete(strips.keys().next().value);
  }
  if (mode === 'recover' && separated && /^x\s+[a-z]/i.test(text)) {
    if (/\brune\b/i.test(text) && !hasStackPrefix(pixels, width, x, top, end, box.size))
      return text;
    const digit = leadingDigit(api, core, ptr, pixels, width, x, top, end, box.size);
    if (digit) return digit + text;
  }
  return text;
}

let engine;
async function initialize() {
  const core = await create({ print: () => {}, printErr: () => {} });
  core.FS.writeFile('eng.traineddata', gunzipSync(english));
  const api = new core.TessBaseAPI();
  if (api.Init(null, 'eng', 1) !== 0) throw new Error('Could not load English');
  return { core, api, cache: {} };
}

async function assist(job) {
  const { core, api } = await initialize();
  const ptr = core._malloc(job.pixels.length * 4);
  try {
    consumePasses({ core, api, ptr }, job, (index, text) =>
      parentPort.postMessage({ index, text }),
    );
  } finally {
    api.Clear();
    core._free(ptr);
  }
}

async function scan(width, height, pixels, preview, budget, native) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 20 ||
    height < 20 ||
    width > 2100 ||
    height > 2100 ||
    pixels.length !== width * height
  )
    throw new Error('Invalid crop');
  const { core, api, cache } = await (engine ??= initialize());
  // Two enlarged passes help separate narrow digits and apostrophes.
  const ptr = core._malloc(pixels.length * 4);
  const stripReads = [];
  const singles = new Map();
  let heading = false;
  const list = [];
  const titles = [];
  let finishPasses;
  try {
    // Dark lettering on bright parchment. Multiple thresholds help with different brightness settings.
    const start = Date.now();
    // Lift dim parchment for OCR without changing normal-brightness captures.
    const histogram = new Uint32Array(256);
    for (let i = 0; i < pixels.length; i += 7) histogram[pixels[i]]++;
    let peak = 255,
      samples = 0;
    while (peak > 0 && (samples += histogram[peak]) < pixels.length / 700) peak--;
    if (peak >= 140 && peak < 220)
      pixels = pixels.map((v) => Math.min(255, Math.round((v * 235) / peak)));
    const boxes = findRows(width, height, pixels);
    let orbRight = width;
    if (boxes.length >= 3) {
      const ends = boxes.map((b) => b.right).sort((a, b) => b - a);
      const common = ends[1];
      for (const box of boxes) {
        if (box.right < common) box.right = common;
      }
      const edge = Math.max(...boxes.map((b) => b.right));
      // Leave two row heights past the widest band. Keep the entire
      // frame when there is no clear space for a separate side panel.
      const padded = edge + 2 * boxes[0].size;
      if (width - padded > width * 0.22) orbRight = padded;
      // A separate tooltip pass preserves the skill level at small scales.
      if (width - edge > width * 0.22) {
        core.HEAPU8.set(
          pixels.map((v) => (v > 180 ? 0 : 255)),
          ptr,
        );
        api.SetImage(ptr, width, height, 1, width);
        api.SetRectangle(edge, 0, width - edge, boxes[0].end);
        api.SetPageSegMode(11);
        titles.push(...api.GetUTF8Text().split('\n'));
      }
    }
    // Allow the full reader to resolve missing quantities, tooltip levels
    // and off-list rewards whenever either strip pass is uncertain.
    const complete = completeBands(boxes, width, height, pixels);
    const readLabel = (box, contrast, scale = 1) => {
      if (Date.now() - start > 5000) return '';
      const mode = contrast ? 'contrast' : 'verify';
      return readStrip(api, core, ptr, pixels, width, box, scale, mode);
    };
    const coversTooltip = (rows) =>
      !titles.length || readPanel([], titles, new Set(rows), true).length === rows.length;
    const nativeCrops = () =>
      boxes.map((b) => {
        const { x, right, top, end } = stripBounds(pixels, width, b, true);
        return [x, top, right - x, end - top];
      });
    let triedNative = false;
    async function confirm(rows) {
      triedNative = true;
      const crops = nativeCrops();
      // A mismatch always requires the full scan. Only an unavailable
      // helper may be replaced by the OS reader.
      const result = await confirmFullPanel(rows, pixels, width, crops, core);
      return result ?? (native && nativeMatches(rows, await native(crops)));
    }
    if (complete) {
      // Check both original-size strips before enlarged recovery can
      // mistake a narrow stroke for another digit.
      const panel = panelReading(boxes, readLabel);
      if (
        panel &&
        coversTooltip(panel.labels) &&
        (!panel.needsNative || (await confirm(panel.labels)))
      )
        return ['#visible=' + boxes.length, ...panel.labels];
    }
    function beginFullScan() {
      // Crop only the fallback view. Strip coordinates still refer to the
      // original frame while the helpers work on their shared copy.
      let from = 0,
        to = height;
      if (boxes.length >= 3 && height > width) {
        from = Math.max(0, boxes[0].top - 6 * boxes[0].size);
        to = Math.min(height, boxes.at(-1).end + 6 * boxes.at(-1).size);
      }
      return startPasses(
        pixels.subarray(from * width, to * width),
        width,
        to - from,
        start + 15500,
        module.filename,
        undefined,
        orbRight,
        // Only the Orb stack check ignores titles and tooltips. Narrow it
        // vertically only when the full reward list passed the band checks.
        complete
          ? {
              top: Math.max(0, boxes[0].top - from - boxes[0].size),
              bottom: Math.min(to - from, boxes.at(-1).end - from + boxes.at(-1).size),
            }
          : undefined,
      );
    }
    const observed = [];
    const stacks = new Set();
    for (const box of boxes) {
      if (Date.now() - start > 5000) {
        if (budget) budget.partial = true;
        break;
      }
      const reads = new Set();
      stripReads.push(reads);
      const labels = [];
      for (const scale of [1, 2]) {
        const label = readStrip(api, core, ptr, pixels, width, box, scale, 'recover')
          .replace(/[.,!:|]+$/, '')
          .trim();
        labels.push(label);
        // Keep the unit price when the multiplication mark survived alone.
        // A complete row or page can still supply the actual quantity.
        const missing = missingRune(label);
        if (missing) singles.set(missing.toLowerCase(), missing);
        const match =
          /^([1-9]\d{0,3}|[Il])\s*[x×]\s*([A-Za-z][A-Za-z' ()0-9-]{2,70})$/i.exec(label);
        if (match) reads.add((Number(match[1]) || 1) + 'x ' + match[2].toLowerCase());
      }
      let stack = currencyStack(labels);
      // Sampling can include a border stroke or clip the final letter.
      // Retry just this strip, never resolve contradictory stacks by cropping.
      if (stack === undefined && needsCurrencyRetry(labels)) {
        const delta = Math.round(box.size * 0.15);
        for (const right of [box.right - delta, box.right + delta]) {
          if (right <= box.x || right > width) continue;
          labels.push(
            readStrip(api, core, ptr, pixels, width, { ...box, right }, 1, 'recover'),
          );
        }
        stack = currencyStack(labels);
      }
      if (complete && !finishPasses) observed.push(labels);
      if (stack) {
        stacks.add(stack);
        reads.clear();
        reads.add(stack);
        continue;
      }
      // From this row on, the all-currency shortcut is impossible.
      if (!finishPasses && complete && !triedNative) {
        const rows = nativeCandidates(boxes, readLabel, observed, (b) =>
          readLabel(b, false, 2),
        );
        if (rows && coversTooltip(rows)) {
          if (await confirm(rows)) return ['#visible=' + boxes.length, ...rows];
        }
      }
      finishPasses ??= beginFullScan();
      for (const scale of [1, 2]) {
        const text = readStrip(api, core, ptr, pixels, width, box, scale);
        const label = text.replace(/\s+'s /g, "'s ").replace(/ (?:[iIl]{1,3}|1)$/, '');
        list.push(label.replace(/[:|]+$/, '').trim());
        const m =
          /(?:^|\s)([Il1-9]\d{0,3})\s*[x×]\s*([A-Za-z][A-Za-z' ()0-9-]{2,75})$/i.exec(
            label,
          );
        if (m) reads.add((Number(m[1]) || 1) + 'x ' + m[2]);
        // A wide blank gutter can confuse segmentation on stacked labels.
        // Require the same count on both reads before trusting a tighter crop.
        const previous = /(?:^|\s)([Il1-9]\d{0,3})\s*[x×]\s*([a-z]{4})/i.exec(label);
        if (
          previous &&
          scale === 2 &&
          box.right - box.x > 4 * box.size &&
          needsSagaRetry(previous[2])
        ) {
          const narrow = {
            ...box,
            x: box.right - 4 * box.size,
            right: Math.min(width, box.right + Math.round(box.size * 0.08)),
          };
          const retry = readStrip(api, core, ptr, pixels, width, narrow, 2).replace(
            /\s+'s /g,
            "'s ",
          );
          const stack = /(?:^|\s)([Il1-9]\d{0,3})\s*[x×]\s*([a-z]+'s Saga)\b/i.exec(
            retry,
          );
          if (
            stack &&
            (Number(stack[1]) || 1) === (Number(previous[1]) || 1) &&
            stack[2].toLowerCase().startsWith(previous[2].toLowerCase())
          )
            reads.add((Number(stack[1]) || 1) + 'x ' + stack[2]);
        }
        if (
          /^(?:Support|Skill(?: Level \d+)?): /i.test(text) &&
          [...skills, ...supports].some((n) => text.endsWith(': ' + n))
        )
          break;
      }
    }
    // A photographed panel can include its short, inset title band.
    // Exclude it only when empty and every following strip is a Thane offer.
    const titleBand =
      boxes.length >= 4 &&
      stripReads.length === boxes.length &&
      boxes[0].x > boxes[1].x + boxes[0].size &&
      !stripReads[0].size &&
      stripReads
        .slice(1)
        .every((group) => [...group].some((label) => /^\d+x thane /i.test(label)));
    const visible = boxes.length - Number(titleBand);
    // Only skip full-frame OCR for a complete, distinct currency list.
    if (boxes.length >= 3 && stacks.size === boxes.length)
      return ['#visible=' + boxes.length, ...stacks];
    if (preview && boxes.length >= 3) {
      const preliminary = readPanel(list, titles, mergeStackReads(stripReads), heading);
      if (preliminary.length >= 2) preview(preliminary);
    }
    const finish = finishPasses ?? beginFullScan();
    finishPasses = undefined;
    const texts = await finish({ core, api, ptr, cache });
    const frameReads = [];
    for (const [index, threshold] of thresholds.entries()) {
      const text = texts[index];
      if (text === undefined) {
        if (budget) budget.partial = true;
        continue;
      }
      const reads = new Set();
      frameReads.push(reads);
      if (threshold === 135) {
        for (const line of text.split('\n')) {
          const orb =
            /^([1-9]\d{0,3}|[Il])\s*[x×]\s*((?:Perfect|Greater|Lesser) (?:[a-z]+ Orb|Orb of [a-z]+)|Chaos Orb)[ |}]*$/i.exec(
              line.trim(),
            );
          if (orb) reads.add((Number(orb[1]) || 1) + 'x ' + orb[2]);
        }
        continue;
      }
      heading ||= /shape combinations/i.test(text);
      const lines = text.split('\n');
      if (threshold === 0) titles.push(...lines);
      list.push(...lines);
      if (threshold === 0 && !lines.some((l) => /\b(?:rune|skill|support)\b/i.test(l)))
        continue;
      for (const line of text.split('\n')) {
        const clean = line
          .trim()
          .replace(/[’‘]/g, "'")
          .replace(/'\s+s\b/g, "'s")
          .replace(/[\s;|:.,!{}[\]’']+$/, '');
        const thane = /thane /i.test(clean) && thaneStack(clean);
        if (thane) {
          reads.add(thane);
          continue;
        }
        const match =
          /^([1-9][0-9]{0,3}|[Iil])?\s*[xX×]\s*([A-Za-z][A-Za-z' :\-0-9()]{2,75})$/.exec(
            clean,
          );
        if (!match || (!match[1] && !/\s/.test(clean[1] ?? ''))) continue;
        const name = match[2]
          .replace(/( Saga| Rune| Orb) [iIl]$/i, '$1')
          .replace(/(Rune of [a-z ]+)\)$/i, '$1')
          .replace(/\s+/g, ' ');
        if (match[1]) reads.add((Number(match[1]) || 1) + 'x ' + name);
        else singles.set(name.toLowerCase(), name);
      }
    }
    const candidates = mergeStackReads(stripReads, frameReads);
    // A missing digit means we only know a unit price. Never overwrite a
    // confirmed quantity, or guess the missing digit from another offer.
    for (const row of candidates)
      singles.delete(row.slice(row.indexOf(' ') + 1).toLowerCase());
    for (const name of singles.values()) candidates.add('?x ' + name);
    const rows = readPanel(list, titles, candidates, heading);
    // Keep every usable English result. Only a complete, otherwise empty
    // Windows panel may request two Russian reads of these same local strips.
    if (native && complete && !rows.length) {
      const { russianPanel } = require('./runeshape-russian.cjs');
      const russian = await russianPanel(nativeCrops(), native);
      if (russian.length) return russian;
    }
    if (boxes.length >= 3 && (heading || rows.length >= 2))
      rows.unshift('#visible=' + visible);
    return rows;
  } finally {
    api.Clear();
    core._free(ptr);
    if (finishPasses) await finishPasses();
  }
}
async function serve() {
  // Handle pipe fragmentation without repeatedly copying a multi-megabyte frame.
  engine = initialize();
  await engine;
  let lastKey, lastRows;
  const header = Buffer.alloc(8);
  let frame = header,
    offset = 0,
    width,
    height;
  const input = process.stdin[Symbol.asyncIterator]();
  // The host sends one frame at a time. Only an opted-in host can receive
  // a crop request, and it must reply before sending the next frame.
  let native =
    process.argv[3] === '--windows-ocr'
      ? async (ocr, options) => {
          process.stdout.write(JSON.stringify({ ocr, ...options }) + '\n');
          let bytes = Buffer.alloc(0);
          while (!bytes.includes(10)) {
            const part = await input.next();
            if (part.done || bytes.length + part.value.length > 32768)
              throw new Error('Invalid OCR response');
            bytes = Buffer.concat([bytes, part.value]);
          }
          const rows = JSON.parse(bytes.toString('utf8'));
          if (rows === null) native = undefined;
          return rows;
        }
      : undefined;
  for await (const chunk of input) {
    let pos = 0;
    while (pos < chunk.length) {
      const count = chunk.copy(frame, offset, pos);
      offset += count;
      pos += count;
      if (offset !== frame.length) continue;
      offset = 0;
      if (frame === header) {
        width = header.readUInt32LE(0);
        height = header.readUInt32LE(4);
        if (Math.min(width, height) < 20 || Math.max(width, height) > 2100)
          throw new Error('Invalid crop');
        frame = Buffer.alloc(width * height);
      } else {
        const key =
          width + ':' + height + ':' + createHash('sha256').update(frame).digest('hex');
        let rows = lastRows;
        if (key !== lastKey) {
          const budget = { partial: false };
          rows = await scan(
            width,
            height,
            frame,
            (preview) => process.stdout.write(JSON.stringify({ preview }) + '\n'),
            budget,
            native,
          );
          // Let another scan retry an empty or time-limited read.
          if (rows.length && !budget.partial) {
            lastRows = rows;
            lastKey = key;
          }
        }
        frame.fill(0);
        frame = header;
        process.stdout.write(JSON.stringify(rows) + '\n');
      }
    }
  }
  if (frame !== header || offset) throw new Error('Incomplete frame');
}

const run = parentPort
  ? assist(workerData)
  : process.argv[2] === '--stream'
    ? serve()
    : scan(Number(process.argv[2]), Number(process.argv[3]), readFileSync(0)).then(
        (rows) => process.stdout.write(JSON.stringify(rows)),
      );
run.catch(() => {
  process.exitCode = 1;
  if (!parentPort) process.stdin.destroy();
});
