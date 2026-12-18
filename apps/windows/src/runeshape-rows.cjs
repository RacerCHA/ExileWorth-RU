// Only punctuation may be missing. Keep tier, spelling and stack size intact.
const currencyKey = (name) => name.toLowerCase().replace(/['’]/g, '');
const currencies = new Map(
  Object.values(require('./runeshape-currencies.json')).map((name) => [
    currencyKey(name),
    name,
  ]),
);
function currencyStack(labels) {
  let stack;
  for (const label of labels) {
    const match = /^([1-9]\d{0,3})\s*[x×]\s*([a-z'’ ]+?)['|}.!]*$/i.exec(label);
    if (!match) continue;
    const name = currencies.get(currencyKey(match[2]));
    if (!name) continue;
    const row = match[1] + 'x ' + name;
    if (stack && stack !== row) return null;
    stack = row;
  }
  return stack;
}

// A strip represents one physical offer. Only a full frame can show several
// offers of the same item together. Repeated contrast passes are not votes.
function mergeStackReads(strips, frames = []) {
  const candidates = new Set();
  const groups = new Map();
  function record(reads, isFrame) {
    const local = new Map();
    for (const label of reads) {
      candidates.add(label);
      const split = label.indexOf('x ');
      const name = label
        .slice(split + 2)
        .trim()
        .toLowerCase();
      const count = label.slice(0, split);
      if (!local.has(name)) local.set(name, new Set());
      local.get(name).add(count);
      if (!groups.has(name))
        groups.set(name, {
          labels: new Map(),
          rows: [],
          page: new Set(),
          together: new Set(),
        });
      const { labels } = groups.get(name);
      if (!labels.has(count)) labels.set(count, new Set());
      labels.get(count).add(label);
    }
    for (const [name, counts] of local) {
      const group = groups.get(name);
      if (!isFrame) group.rows.push(counts);
      else
        for (const count of counts) {
          group.page.add(count);
          if (counts.size > 1) group.together.add(count);
        }
    }
  }
  for (const strip of strips) record(strip, false);
  for (const frame of frames) record(frame, true);

  for (const [name, { labels, rows, page, together }] of groups) {
    if (labels.size < 2) continue;
    const confirmed = new Set();
    for (const row of rows) {
      const matches = [...row].filter((count) => page.has(count));
      if (matches.length === 1) confirmed.add(matches[0]);
      else if (row.size === 1 && rows.length > 1) confirmed.add([...row][0]);
    }
    // A separate offer may be outside the detected strips. Preserve both
    // counts when they appear together and no strip contradicts itself.
    if (!rows.some((row) => row.size > 1))
      for (const count of together) confirmed.add(count);

    for (const [count, variants] of labels) {
      const keep = confirmed.has(count) ? variants.values().next().value : undefined;
      for (const label of variants) if (label !== keep) candidates.delete(label);
    }
    // Even the provisional price list must not rank an unresolved quantity.
    if (!confirmed.size) candidates.add('?x ' + name);
  }
  return candidates;
}

// A fast mixed scan needs two identical, complete readings per row. The
// catalogue is only for identification. Prices still come from league trades.
const rewards = new Map(
  require('./runeshape-stacks.json').map((name) => [name.toLowerCase(), name]),
);
const { skills, supports } = require('./runeshape-gems.json');
// Moving the right border can repair a clipped currency suffix, but
// cannot turn a known Rune, Saga or Flux opening into a currency name.
// Keep the retry for unreadable, contradictory and unfamiliar labels.
function needsCurrencyRetry(labels) {
  if (!labels.some((text) => /^\d+\s*[x×]/i.test(text))) return false;
  let first;
  for (const label of labels) {
    const hit = /^([1-9]\d{0,3}|[Il])\s*[x×]\s*(.*)$/i.exec(label);
    if (
      !hit ||
      !/^(?:rune of |thane |thaumaturgic |(?:greater |lesser |perfect )?[a-z]+ rune\b|[a-z]+'s saga\b)/i.test(
        hit[2],
      )
    )
      return true;
    const prefix = (Number(hit[1]) || 1) + 'x ' + hit[2].slice(0, 4).toLowerCase();
    if (first && first !== prefix) return true;
    first = prefix;
  }
  return false;
}

// The narrow Saga retry must match the first four letters of the
// previous read. Skip only unambiguous non-Saga prefixes.
function needsSagaRetry(prefix) {
  const key = prefix.toLowerCase();
  if ('thaumaturgic flux'.startsWith(key)) return false;
  let known = false;
  for (const name of rewards.keys()) {
    if (!name.startsWith(key)) continue;
    if (name.endsWith("'s saga")) return true;
    known = true;
  }
  if (known) return false;
  for (const name of currencies.keys()) if (name.startsWith(key)) return false;
  return true;
}

// Long Thane labels leave very little space between the icons and the
// right rule. Discard edge noise only around a complete catalogued name.
function thaneStack(text) {
  const hit =
    /(?:^|\s)([1-9]\d{0,3}|[Il])\s*[xX×]\s*(Thane [a-z]+['’]?s Rune of [a-z]+)(?:\s+[a-z0-9|]{1,3})?[.|!]*$/i.exec(
      text,
    );
  if (!hit) return;
  const name = rewards.get(
    hit[2].toLowerCase().replace(/['’]?s rune of /, "'s rune of "),
  );
  if (name) return (Number(hit[1]) || 1) + 'x ' + name;
}

function exactReward(text) {
  const label = text.replace(/[.|]+$/, '').trim();
  const gem = /^(Support|Skill Level (?:[1-9]|1\d|20)): (.+)$/.exec(label);
  if (gem && (gem[1] === 'Support' ? supports : skills).includes(gem[2])) return label;
  const stack = /^([1-9]\d{0,3})\s*[x×]\s*(.+)$/i.exec(label);
  if (!stack) return;
  const name = rewards.get(stack[2].toLowerCase());
  if (name) return stack[1] + 'x ' + name;
  if (/^Thaumaturgic Flux \(Level (?:[1-9]|1\d|20)\)$/.test(stack[2]))
    return stack[1] + 'x ' + stack[2];
  return currencyStack([label]);
}

// Faded gutters can leave a reward outside the detected run. Don't stop
// early if there's more bright parchment above or below, or a gap inside.
function completeBands(boxes, width, height, pixels) {
  if (boxes.length < 3) return false;
  const { size, right, top } = boxes[0];
  const end = boxes.at(-1).end;
  if (right >= width || top < size / 2 || height - end < size / 2) return false;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (
      Math.abs(box.right - right) > size / 2 ||
      Math.abs(box.end - box.top - size) > size * 0.25 ||
      (i && Math.abs(box.top - boxes[i - 1].top - size * 1.2) > size * 0.25)
    )
      return false;
  }
  // Sample the label column every third pixel. A sustained majority of
  // bright pixels outside the list warrants checking the whole frame.
  const left = Math.max(0, right - 8 * size);
  let run = 0;
  for (let y = 0; y < height; y += 2) {
    if (y >= top - 3 && y < end + 3) {
      run = 0;
      continue;
    }
    let hits = 0;
    for (let x = left; x < right; x += 3) if (pixels[y * width + x] > 185) hits++;
    run = hits * 6 > right - left ? run + 2 : 0;
    if (run >= size * 0.3) return false;
  }
  return true;
}

function confirmedPanel(boxes, read) {
  if (boxes.length < 3) return;
  const rows = new Set();
  let hasNonCurrency = false;
  for (const box of boxes) {
    const row = exactReward(read(box, false));
    if (!row || rows.has(row)) return;
    rows.add(row);
    if (!currencyStack([row])) hasNonCurrency = true;
  }
  if (!hasNonCurrency) return;
  const labels = [...rows];
  if (boxes.every((box, i) => exactReward(read(box, true)) === labels[i])) return labels;
}

// The right border can leave punctuation after a complete name. Require
// two agreeing original-size strips before asking the native reader to
// confirm the panel. Never trim the leading quantity or a letter/digit.
function panelReading(boxes, read) {
  let border = false;
  const labels = confirmedPanel(boxes, (box, contrast) => {
    const text = read(box, contrast);
    const clean = text.replace(/\s*[!;:,]$/, '');
    if (clean !== text) border = true;
    return clean;
  });
  if (labels) return { labels, needsNative: border };
}

// Native OCR may confirm a complete strip that the other contrast pass
// missed. It must never break a tie or supply a missing count, tier or level.
function nativeCandidates(boxes, read, observed = [], enlarged) {
  if (boxes.length < 3) return;
  const labels = [];
  let needsConfirmation = false;
  for (const box of boxes) {
    const raw = read(box, false);
    const contrast = read(box, true);
    const first = exactReward(raw);
    const second = exactReward(contrast);
    // A larger unmodified verification strip may resolve tiny lettering.
    // Unlike the recovery pass it never reconstructs a missing digit.
    const row = first || second || (enlarged && exactReward(enlarged(box)));
    if (!row || labels.includes(row)) return;
    if (!first || !second) needsConfirmation = true;
    for (const other of [raw, contrast, ...(observed[labels.length] ?? [])]) {
      const alternative = exactReward(other);
      if (alternative && alternative !== row) return;
      const count = /^(\d+)\s*[x×]/i.exec(other);
      const level = /\blevel\s+(\d+)/i.exec(other);
      const tier = /\b(greater|lesser|perfect)\b/i.exec(other);
      if (
        (count && !row.startsWith(count[1] + 'x ')) ||
        (level && /\blevel\s+(\d+)/i.exec(row)?.[1] !== level[1]) ||
        (tier && !row.toLowerCase().includes(tier[1].toLowerCase() + ' '))
      )
        return;
    }
    labels.push(row);
  }
  if (needsConfirmation && (enlarged || labels.some((row) => !currencyStack([row]))))
    return labels;
}

function nativeMatches(labels, reply) {
  return (
    Array.isArray(reply) &&
    labels.length === reply.length &&
    reply.every(
      (text, i) =>
        typeof text === 'string' &&
        exactReward(text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ')) === labels[i],
    )
  );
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
        // Text can split every reward into two narrower bright bands.
        // Score vertical coverage, with a bonus for consistent heights.
        const value = group.reduce((sum, row) => {
          const height = row.end - row.top;
          return (
            sum +
            Math.min(height, size) * (Math.abs(height - size) < size * 0.14 ? 1.5 : 1)
          );
        }, 0);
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

function findRows(width, height, pixels) {
  // Compare full row coverage across brightness levels. A single extra
  // fragment should not displace a regular set of full-height strips.
  const options = [
    bands(width, height, pixels),
    bands(width, height, pixels, 203),
    bands(width, height, pixels, 190, 185),
    bands(width, height, pixels, 175, 190),
  ];
  const coverage = (rows) =>
    rows.reduce((sum, row) => sum + Math.min(row.size, row.end - row.top), 0);
  return options.sort((a, b) => coverage(b) - coverage(a))[0];
}

// The recovery crop starts in the gutter before the label. A lone x
// can look like 3 when only its left half reaches the digit classifier.
// Check the full prefix through the space before the reward name.
function hasStackPrefix(pixels, width, x, top, end, size) {
  const gap = Math.max(2, Math.round(size * 0.1));
  const minimum = Math.ceil(size * 0.34);
  let first = -1,
    last = -1;
  for (let i = x; i < Math.min(width, x + size); i++) {
    for (let y = top + 1; y < end - Math.ceil((end - top) * 0.15); y++) {
      if (pixels[y * width + i] >= 165) continue;
      if (first < 0) first = i;
      last = i;
      break;
    }
    if (first < 0) continue;
    if (last - first + 1 >= minimum) return true;
    if (i - last >= gap) return false;
  }
  return false;
}

function missingRune(label) {
  const match = /^[x×]\s+(.+?)(?: [il])?$/i.exec(label);
  if (match && /\brune\b/i.test(match[1])) return rewards.get(match[1].toLowerCase());
}

module.exports = {
  missingRune,
  hasStackPrefix,
  needsCurrencyRetry,
  needsSagaRetry,
  mergeStackReads,
  thaneStack,
  currencyStack,
  findRows,
  confirmedPanel,
  panelReading,
  completeBands,
  nativeCandidates,
  nativeMatches,
};
