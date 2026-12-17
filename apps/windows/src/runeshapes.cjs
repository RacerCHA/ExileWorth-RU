// Short-lived, offline reader. Input is one green channel byte per pixel, via stdin.
// The model and WASM are embedded in the shipped script. No network or image files.
const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const create = require('tesseract.js-core/tesseract-core-simd-lstm.wasm.js');
const english = require('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');

const { supports, skills } = require('./runeshape-gems.json');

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

// Find runs of pale parchment separated by darker horizontal gutters.
// Sample vertical strips to avoid icons, tooltips and perspective skew.
function bands(w, h, pixels, brightLimit = 213, rowLimit = 202) {
  let best = [],
    score = 0;
  const half = Math.max(12, Math.round(Math.min(w, h) / 32));
  for (let x = half; x < w - half; x += half) {
    const runs = [];
    let top = -1;
    for (let y = 0; y <= h; y++) {
      let n = 0;
      for (let i = x - half; i < x + half; i += 2) if (pixels[y * w + i] >= rowLimit) n++;
      if (n >= half * 0.56) {
        if (top < 0) top = y;
        continue;
      }
      if (top >= 0) {
        const last = runs.at(-1);
        if (last && top - last.end <= 3) last.end = y;
        else runs.push({ top, end: y });
        top = -1;
      }
    }
    for (const size of new Set(runs.map((r) => r.end - r.top))) {
      if (size < 14 || size > h * 0.13) continue;
      let group = [];
      for (const a of runs) {
        const len = a.end - a.top;
        if (len < size * 0.76 || len > size * 2.23) continue;
        const gap = a.top - (group.at(-1)?.end ?? 0);
        if (gap > size * 0.62) group = [];
        group.push(a);
        if (group.length < 3 || group.length > 32) continue;
        const value =
          group.length +
          group.filter((b) => Math.abs(b.end - b.top - size) < size * 0.14).length * 0.5 +
          size / 1000;
        if (value > score) {
          score = value;
          best = group.map((b) => ({ x, top: b.top, end: b.end, size }));
        }
      }
    }
  }
  return best.flatMap(({ x, top, end, size }) => {
    const step = Math.max(4, Math.round(size / 5));
    function bright(i) {
      let hits = 0,
        n = 0;
      for (let y = top; y < end; y += 2)
        for (let j = i; j < Math.min(w, i + step); j += 2) {
          hits += pixels[y * w + j] > brightLimit;
          n++;
        }
      return hits / n;
    }
    let right = x,
      left = x;
    while (right < w && bright(right) > 0.4) right += step;
    while (left > step && bright(left - step) > 0.4) left -= step;
    if (right - left < size * 2.8) return [];
    return [
      {
        x: Math.max(0, left - size),
        right: Math.min(w, right),
        top: end - top > size * 1.48 ? end - size : top,
        end,
        size,
      },
    ];
  });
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

function readStrip(api, core, ptr, pixels, width, box, scale, recover = false) {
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
  top += pad;
  end -= pad;
  const w = (right - x) * scale,
    h = (end - top) * scale;
  const mask = core.HEAPU8.subarray(ptr, ptr + w * h);
  mask.fill(255);
  for (let j = 0; j < h; j++) {
    const offset = (top + Math.floor(j / scale)) * width + x;
    for (let i = 0; i < w; i++) {
      const g = pixels[offset + Math.floor(i / scale)];
      mask[j * w + i] = scale === 1 ? g : Math.max(0, Math.min(255, (g - 157) * 4));
    }
  }
  api.SetImage(ptr, w, h, 1, w);
  api.SetPageSegMode(7);
  const text = api.GetUTF8Text().trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ');
  if (recover && separated && /^x\s+[a-z]/i.test(text)) {
    const digit = leadingDigit(api, core, ptr, pixels, width, x, top, end, box.size);
    if (digit) return digit + text;
  }
  return text;
}

async function scan(width, height, pixels) {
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
  const core = await create({ print: () => {}, printErr: () => {} });
  core.FS.writeFile('eng.traineddata', gunzipSync(english));
  const api = new core.TessBaseAPI();
  if (api.Init(null, 'eng', 1) !== 0) throw new Error('Could not load English');
  // Two enlarged passes help separate narrow digits and apostrophes.
  const ptr = core._malloc(pixels.length * 4);
  const candidates = new Set();
  const singles = new Map();
  let heading = false;
  const list = [];
  const titles = [];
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
    let boxes = bands(width, height, pixels);
    const dim = bands(width, height, pixels, 203);
    // Require multiple extra strips, not just the header or a decorative footer.
    if (dim.length >= Math.max(3, boxes.length + 2)) boxes = dim;
    if (boxes.length < 4) {
      const faint = bands(width, height, pixels, 190, 185);
      if (faint.length >= 4 && faint.length > boxes.length) boxes = faint;
    }
    // Letter strokes can split a bright strip and clip the right-aligned
    // stack or level. Keep the common right edge of neighbouring rows.
    const shaded = bands(width, height, pixels, 175, 190);
    if (
      shaded.length >= 3 &&
      shaded.length > boxes.length &&
      (!boxes.length || shaded[0].size >= boxes[0].size * 0.75)
    )
      boxes = shaded;
    if (boxes.length >= 3) {
      const ends = boxes.map((b) => b.right).sort((a, b) => b - a);
      const common = ends[1];
      for (const box of boxes) {
        if (box.right < common - box.size / 2) box.right = common;
      }
      const edge = Math.max(...boxes.map((b) => b.right));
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
    for (const box of boxes) {
      if (Date.now() - start > 5000) break;
      const reads = new Map();
      for (const scale of [1, 2]) {
        const label = readStrip(api, core, ptr, pixels, width, box, scale, true)
          .replace(/[.,!:|]+$/, '')
          .trim();
        const match =
          /^([1-9]\d{0,3}|[Il])\s*[x×]\s*([A-Za-z][A-Za-z' ()0-9-]{2,70})$/i.exec(label);
        if (match) {
          const key = match[2].toLowerCase(),
            count = Number(match[1]) || 1;
          reads.set(key, reads.has(key) && reads.get(key) !== count ? null : count);
        }
      }
      for (const [name, count] of reads) if (count) candidates.add(count + 'x ' + name);
      for (const scale of [1, 2]) {
        const text = readStrip(api, core, ptr, pixels, width, box, scale);
        const label = text.replace(/\s+'s /g, "'s ").replace(/ (?:[iIl]{1,3}|1)$/, '');
        list.push(label.replace(/[:|]+$/, '').trim());
        const m =
          /(?:^|\s)([Il1-9]\d{0,3})\s*[x×]\s*([A-Za-z][A-Za-z' ()0-9-]{2,75})$/i.exec(
            label,
          );
        if (m) candidates.add((Number(m[1]) || 1) + 'x ' + m[2]);
        // A wide blank gutter can confuse segmentation on stacked labels.
        // Require the same count on both reads before trusting a tighter crop.
        if (scale === 2 && box.right - box.x > 4 * box.size) {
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
          const previous = /(?:^|\s)([Il1-9]\d{0,3})\s*[x×]\s*([a-z]{4})/i.exec(label);
          if (
            stack &&
            previous &&
            (Number(stack[1]) || 1) === (Number(previous[1]) || 1) &&
            stack[2].toLowerCase().startsWith(previous[2].toLowerCase())
          )
            candidates.add((Number(stack[1]) || 1) + 'x ' + stack[2]);
        }
        if (
          /^(?:Support|Skill(?: Level \d+)?): /i.test(text) &&
          [...skills, ...supports].some((n) => text.endsWith(': ' + n))
        )
          break;
      }
    }
    // Preserve room for tooltips while avoiding unrelated HUD and chat text.
    if (boxes.length >= 3 && height > width) {
      const from = Math.max(0, boxes[0].top - 6 * boxes[0].size);
      const to = Math.min(height, boxes.at(-1).end + 6 * boxes.at(-1).size);
      pixels = pixels.subarray(from * width, to * width);
      height = to - from;
    }
    for (const threshold of [0, 135, 26, 32, 185, 210, -185, -12, 186, 193, 165]) {
      // Leave time for the host to render partial matches on slower PCs.
      if (Date.now() - start > 15500) break;
      const scale = threshold < 0 ? 2 : 1;
      const stride = width * scale;
      const mask = core.HEAPU8.subarray(ptr, ptr + pixels.length * scale * scale);
      mask.fill(255);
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
              pixels[i - 8] +
                pixels[i + 8] +
                pixels[i - 8 * width] +
                pixels[i + 8 * width] >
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
      api.SetImage(ptr, stride, height * scale, 1, stride);
      api.SetPageSegMode(11);
      const text = api.GetUTF8Text();
      if (threshold === 135) {
        for (const line of text.split('\n')) {
          const orb =
            /^([1-9]\d{0,3}|[Il])\s*[x×]\s*((?:Perfect|Greater|Lesser) (?:[a-z]+ Orb|Orb of [a-z]+)|Chaos Orb)[ |}]*$/i.exec(
              line.trim(),
            );
          if (orb) candidates.add((Number(orb[1]) || 1) + 'x ' + orb[2]);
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
        const match =
          /^([1-9][0-9]{0,3}|[Iil])?\s*[xX×]\s*([A-Za-z][A-Za-z' :\-0-9()]{2,75})$/.exec(
            clean,
          );
        if (!match || (!match[1] && !/\s/.test(clean[1] ?? ''))) continue;
        const name = match[2]
          .replace(/( Saga| Rune| Orb) [iIl]$/i, '$1')
          .replace(/(Rune of [a-z ]+)\)$/i, '$1')
          .replace(/\s+/g, ' ');
        if (match[1]) candidates.add((Number(match[1]) || 1) + 'x ' + name);
        else singles.set(name.toLowerCase(), name);
      }
    }
    // A missing digit means we only know a unit price. Never overwrite a
    // confirmed quantity, or guess the missing digit from another offer.
    for (const row of candidates)
      singles.delete(row.slice(row.indexOf(' ') + 1).toLowerCase());
    for (const name of singles.values()) candidates.add('?x ' + name);
    const rows = readPanel(list, titles, candidates, heading);
    if (boxes.length >= 3 && (heading || rows.length >= 2))
      rows.unshift('#visible=' + boxes.length);
    return rows;
  } finally {
    api.End();
    core._free(ptr);
  }
}
scan(Number(process.argv[2]), Number(process.argv[3]), readFileSync(0))
  .then((rows) => process.stdout.write(JSON.stringify(rows)))
  .catch(() => {
    process.exitCode = 1;
  });
