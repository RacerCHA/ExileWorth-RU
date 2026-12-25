// Cold-start replay. No trade client, account, network or local price history.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { bundle, estimate, median, metrics, round, signature } from './gear-replay.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = '67a262d04abb4859aec6f44a57e41c1a503fbfc9';
const sample =
  process.argv[2] ?? join(root, 'apps/windows/test/fixtures/gear-asks-2026-12.json');
const { history, development, evaluation, validation, followup } = JSON.parse(
  await readFile(sample, 'utf8'),
);

function replay(batch, before, after) {
  const rates = { ...batch.rates, exalted: 1 };
  const now = Date.parse(batch.observed);
  assert.ok(Number.isFinite(now) && rates.divine > 0 && rates.chaos > 0);
  if (batch.rateAt) assert.ok(Date.parse(batch.rateAt) <= now, 'Rate from the future');
  if (batch.builds)
    assert.ok(Date.parse(batch.builds.capturedAt) <= now, 'Builds from the future');
  if (batch.frozenAt)
    assert.ok(
      Date.parse(batch.frozenAt) < now,
      'The blind model must predate the offers',
    );
  const context = {
    rate: (key) => rates[key],
    comparables: [],
    now,
    builds: batch.builds ?? before.builds,
  };
  return batch.offers.map((item) => {
    const [currency, quantity] = item.price;
    const ask = rates[currency] * quantity;
    assert.ok(ask > 0 && Number.isFinite(ask), 'Missing rate or price');
    if (batch.frozenAt)
      assert.ok(
        Number.isFinite(item.beforeReview) && item.beforeReview > 0,
        'Missing recorded estimate',
      );
    return {
      slot: item.slot,
      rarity: item.rarity ?? 'rare',
      base: item.base,
      ask,
      band: ask >= rates.divine ? 'expensive' : 'budget',
      baseline: estimate(before, item, context, batch.league),
      // Archived output of the blind experiment. Never passed to the estimator.
      ...(batch.frozenAt ? { beforeReview: item.beforeReview } : {}),
      current: estimate(after, item, context, batch.league),
    };
  });
}

function report(batch, before, after, scale) {
  const rows = replay(batch, before, after);
  assert.ok(rows.length > 0);
  for (const row of rows) row.scaled = row.baseline == null ? null : row.baseline * scale;
  const methods = [
    'baseline',
    'scaled',
    ...(batch.frozenAt ? ['beforeReview'] : []),
    'current',
  ];
  const stats = (group) =>
    Object.fromEntries(methods.map((key) => [key, metrics(group, key)]));
  const kind = (row) => row.slot + ' / ' + row.rarity;
  const slots = [...new Set(rows.map(kind))];
  return {
    league: batch.league,
    observed: batch.observed,
    bands: {
      all: stats(rows),
      budget: stats(rows.filter((r) => r.band === 'budget')),
      expensive: stats(rows.filter((r) => r.band === 'expensive')),
      rare: stats(rows.filter((r) => r.rarity === 'rare')),
      magic: stats(rows.filter((r) => r.rarity === 'magic')),
      ...(batch.reviewed
        ? { unreviewed: stats(rows.filter((r) => !batch.reviewed.includes(kind(r)))) }
        : {}),
    },
    slots: Object.fromEntries(
      slots.map((name) => [name, stats(rows.filter((row) => kind(row) === name))]),
    ),
    rows,
  };
}

// The public fixtures contain no listing or account IDs. Reject exact
// equipment overlaps across subsets, including reordered affixes.
const seen = new Set([...history.offers, ...(development?.offers ?? [])].map(signature));
let previous = development ?? history;
for (const batch of [evaluation, validation, followup]) {
  if (!batch) continue;
  assert.ok(
    Date.parse(batch.observed) > Date.parse(previous.observed),
    'Evaluate on later offers only',
  );
  for (const item of batch.offers) {
    const key = signature(item);
    assert.ok(!seen.has(key), 'Duplicate evaluation item ' + item.base);
    seen.add(key);
  }
  previous = batch;
}
const dir = await mkdtemp(join(tmpdir(), 'chapoe-replay-'));
try {
  const before = await bundle(dir, 'old', baseline);
  const after = await bundle(dir, 'new');
  const training = replay(history, before, after);
  const fit = training.filter((r) => r.baseline);
  assert.ok(fit.length > 0 && (development || evaluation || validation));
  // A deliberately simple alternative to test the global-bias hypothesis.
  // Never fit this multiplier on any of the evaluated offers.
  const scale = Math.exp(median(fit.map((r) => Math.log(r.ask / r.baseline))));
  process.stdout.write(
    JSON.stringify(
      {
        baseline,
        history: {
          n: training.length,
          scale: round(scale),
          baseline: metrics(training, 'baseline'),
          current: metrics(training, 'current'),
        },
        development: development && report(development, before, after, scale),
        evaluation: evaluation && report(evaluation, before, after, scale),
        validation: validation && report(validation, before, after, scale),
        followup: followup && report(followup, before, after, scale),
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
