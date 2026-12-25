// Offline training and grouped replays. No access to Trade or the user's cache.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { bundle, median, metrics, parseOffer, round, signature } from './gear-replay.mjs';
import { format, resolveConfig } from 'prettier';

const root = fileURLToPath(new URL('../', import.meta.url));
const baseline = '615ccdbb53170f8edaf21d8cefbd51c93b590010';
const fixture = join(root, 'apps/windows/test/fixtures/gear-asks-2026-12.json');
const modelPath = join(root, 'apps/windows/src/gear-calibration.json');
const input = (path) => readFile(path, 'utf8').then(JSON.parse);
const dir = await mkdtemp(join(tmpdir(), 'chapoe-gear-learning-'));
const args = process.argv.slice(2);
const control = args.includes('--control');
const extra = args.includes('--train');
const write = args.includes('--write');
const seen = new Set();

function records(engine, archived, dataset) {
  return Object.entries(dataset).flatMap(([session, batch]) => {
    const now = Date.parse(batch.observed);
    const league = batch.league;
    const rates = { ...batch.rates, exalted: 1 };
    const midpoint = engine.priceScale(rates.chaos, rates.divine);
    assert.ok(Number.isFinite(now) && rates.divine > rates.chaos && rates.chaos > 0);
    if (batch.rateAt) assert.ok(Date.parse(batch.rateAt) <= now);
    if (batch.builds) assert.ok(Date.parse(batch.builds.capturedAt) <= now);
    const context = {
      rate: (key) => rates[key],
      comparables: [],
      now,
      builds: batch.builds ?? archived.builds,
    };
    return batch.offers.map((offer) => {
      const key = signature(offer);
      assert.ok(!seen.has(key), 'Duplicate item in ' + session);
      seen.add(key);
      const item = parseOffer(engine, offer);
      const profile = engine.gearProfile(item);
      const point = profile && engine.describe(profile);
      const before = archived.gearValue(parseOffer(archived, offer), league, context);
      const ask = offer.price[1] * rates[offer.price[0]];
      assert.ok(Number.isFinite(ask) && ask > 0);
      return {
        session,
        item,
        profile,
        point,
        league,
        context,
        ask,
        expensive: ask >= rates.divine,
        slot: offer.slot,
        unanchored:
          before.basis === 'model' &&
          before.source.startsWith('Модель · свойства и спрос'),
        baseline: before.basis === 'model' ? before.suggested : null,
        bias: point && Math.log(ask / midpoint(point.grade)),
      };
    });
  });
}

function train(rows, replayAt) {
  const groups = new Map();
  const league = rows[0]?.league ?? '';
  for (const row of rows) {
    assert.equal(league, row.league, 'Train each league separately');
    if (!row.point || !row.baseline) continue;
    const k = JSON.stringify([row.session, row.point.type, row.point.signature]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  const cohorts = [];
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const { type, signature, features } = group[0].point;
    const center = (value) => Number(median(group.map(value)).toFixed(6));
    cohorts.push({
      type,
      signature,
      size: group.length,
      observed: replayAt ?? group[0].context.now,
      grade: center((r) => r.point.grade),
      features: features.map((_, i) => center((r) => r.point.features[i])),
      bias: center((r) => r.bias),
    });
  }
  // An item collected during training must never see its own quotation
  // when the original dated replay is run with the production bundle.
  return {
    league,
    observed: replayAt ?? Math.max(0, ...rows.map((r) => r.context.now)) + 1,
    cohorts,
  };
}
function evaluate(engine, row, overrides) {
  const value = engine.gearValue(row.item, row.league, { ...row.context, ...overrides });
  return value.basis === 'model' || value.basis === 'listings' ? value.suggested : null;
}

function folds(engine, archived, rows) {
  const result = [];
  for (const session of new Set(rows.map((r) => r.session))) {
    const test = rows.filter((r) => r.session === session);
    const training = rows.filter((r) => r.session !== session);
    const now = test[0].context.now;
    const grouped = train(training, now);
    const chronological = train(training.filter((r) => r.context.now < now));
    const global = median(training.filter((r) => r.point).map((r) => r.bias));
    for (const r of test) {
      if (!r.point) continue;
      const slot = grouped.cohorts.filter((x) => x.type === r.point.type);
      const offset = slot.length ? median(slot.map((x) => x.bias)) : 0;
      // A deliberately favourable warm-cache scenario. No label from the
      // target itself. Seller IDs are absent, assume one per other offer.
      const comparables = test
        .filter((x) => x !== r && x.point && x.slot === r.slot)
        .map((x, i) => ({
          profile: x.profile,
          price: x.ask,
          at: now - 1,
          league: x.league,
          key: 'peer-' + i,
        }));
      result.push({
        ...r,
        global: r.baseline && r.baseline * Math.exp(global),
        perSlot: r.baseline && r.baseline * Math.exp(offset),
        grouped: evaluate(engine, r, { calibration: grouped }),
        chronological: evaluate(engine, r, { calibration: chronological }),
        warmBaseline: evaluate(archived, r, { comparables }),
        warm: evaluate(engine, r, { calibration: grouped, comparables }),
      });
    }
  }
  return result;
}
function report(rows, columns) {
  const stats = (subset) =>
    Object.fromEntries(
      columns.map((k) => {
        const m = metrics(subset, k);
        const absolute = subset
          .filter((r) => r[k])
          .map((r) => Math.abs(Math.log(r[k] / r.ask)))
          .sort((a, b) => a - b);
        if (absolute.length)
          m.p90 = round(Math.exp(absolute[Math.ceil(absolute.length * 0.9) - 1]));
        return [k, m];
      }),
    );
  return {
    all: stats(rows),
    budget: stats(rows.filter((r) => !r.expensive)),
    expensive: stats(rows.filter((r) => r.expensive)),
    unanchored: stats(rows.filter((r) => r.unanchored)),
    slots: Object.fromEntries(
      [...new Set(rows.map((r) => r.slot))].map((s) => [
        s,
        stats(rows.filter((r) => r.slot === s)),
      ]),
    ),
  };
}

try {
  assert.ok(!control || !write, 'Control cannot enter training');
  assert.ok(!write || !args.includes('--check'), 'Choose --write or --check');
  const archived = await bundle(dir, 'baseline', baseline);
  const engine = await bundle(
    dir,
    'current',
    undefined,
    "export {gearProfile} from './apps/windows/src/gearValue';" +
      "export {priceScale} from './apps/windows/src/gearModel';" +
      "export {describe} from './apps/windows/src/gearLearning';",
  );
  const sessions = await input(fixture);
  if (extra) {
    const more = await input(args[args.indexOf('--train') + 1]);
    for (const [k, v] of Object.entries(more)) {
      assert.ok(!Object.hasOwn(sessions, k), 'Duplicate session name');
      sessions[k] = v;
    }
  }
  const rows = records(engine, archived, sessions);
  if (control) {
    const model = await input(modelPath);
    // Validate the frozen bundle before even opening the control file.
    // For expanded training, require all of its source rows for overlap checks.
    assert.deepEqual(model, train(rows), 'Frozen model and training sessions differ');
    const data = await input(args[args.indexOf('--control') + 1]);
    const test = records(engine, archived, data.offers ? { control: data } : data);
    const result = test.map((r) => ({
      ...r,
      current: evaluate(engine, r, {}),
      // If the external batch predates training, distinguish this independent
      // split from chronological replay at the actual collection time.
      independent: evaluate(engine, r, { now: Math.max(model.observed, r.context.now) }),
    }));
    process.stdout.write(
      JSON.stringify(
        {
          baseline,
          trainingEnd: new Date(model.observed).toISOString(),
          ...report(result, ['baseline', 'current', 'independent']),
        },
        null,
        2,
      ) + '\n',
    );
  } else {
    const model = train(rows);
    const results = folds(engine, archived, rows);
    const contents = await format(JSON.stringify(model), {
      ...(await resolveConfig(modelPath)),
      filepath: modelPath,
    });
    if (write) await writeFile(modelPath, contents);
    else if (args.includes('--check'))
      assert.equal(
        await readFile(modelPath, 'utf8'),
        contents,
        'Stale calibration. Regenerate with --write.',
      );
    process.stdout.write(
      JSON.stringify(
        {
          baseline,
          sessions: Object.keys(sessions).length,
          cohorts: model.cohorts.length,
          ...report(results, [
            'baseline',
            'global',
            'perSlot',
            'grouped',
            'chronological',
            'warmBaseline',
            'warm',
          ]),
        },
        null,
        2,
      ) + '\n',
    );
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
