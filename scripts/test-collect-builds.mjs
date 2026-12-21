import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { URL } from 'node:url';
import { collect, parseSummary } from './collect-builds.mjs';

const meta = JSON.parse(
  await readFile(
    new URL('../apps/windows/src/poe2-build-meta.json', import.meta.url),
    'utf8',
  ),
);
const dateLabel = (iso) =>
  new Date(iso).toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
const ladderDate = dateLabel(meta.capturedAt);

// Build a small test article from aggregate numbers only. Deliberately vary
// class order, header order, headline skills and where the tracked skill lives.
function page(rows = meta.builds) {
  const tiles = [],
    table = [];
  for (const { class: name, skill, classPct, skillPct } of rows) {
    const count = Math.round((meta.characters * classPct * skillPct) / 1000000) * 100;
    const headline = name === 'Knight' || name === 'Infiltrator' ? 'Alternate' : skill;
    tiles.push(
      '<span><span>' +
        name +
        ' · Build</span><span>≈' +
        count.toLocaleString('en-US') +
        ' characters &middot; ' +
        classPct +
        '% &times; ' +
        headline +
        ' ' +
        skillPct +
        '%</span></span>',
    );
    const target = '<a href="#">' + skill + '</a> ' + skillPct + '%';
    const top =
      name === 'Knight'
        ? 'Companion: Zekoa, the Headcrusher 76%'
        : (name === 'Infiltrator' ? 'Alternate ' + skillPct + '%, ' : '') + target;
    const spirit =
      name === 'Knight' ? 'Alternate ' + skillPct + '%, ' + target : 'Buff 40%';
    table.unshift(
      '<tr><td>' + name + '</td><td>' + spirit + '</td><td>' + top + '</td></tr>',
    );
  }
  return (
    '<script>Source: poe.ninja (bogus) Ladder data from 1 January 2020, 1000 characters</script>' +
    '<time datetime="2040-01-02">article updated</time><span>Source: poe.ninja (' +
    meta.league +
    ') + 9SKY economy data</span>' +
    '<span>Ladder data from ' +
    ladderDate +
    ' (league day 9), ' +
    meta.characters.toLocaleString('en-US') +
    ' characters; unique prices from 1 January 2020</span>' +
    '<article>' +
    tiles.join('') +
    '<table><tr><th>Build</th><th>Spirit</th><th>Top skills</th></tr>' +
    table.join('') +
    '</table></article>'
  );
}

test('reconstructs the reviewed pairs in stable order, including secondary skills and Spirit', () => {
  const snapshot = parseSummary(page());
  assert.deepEqual(snapshot, meta);
  assert.equal(snapshot.builds.find((x) => x.class === 'Infiltrator').skill, 'Gas Arrow');
  assert.equal(snapshot.builds.find((x) => x.class === 'Knight').skill, 'War Banner');
});

test('rejects a future, invalid, missing or different ladder identity', () => {
  for (const wrong of ['31 February 2026', '1 January 2088', '']) {
    assert.throws(() => parseSummary(page().replace(ladderDate, wrong)), /ladder/);
  }
  assert.throws(() => parseSummary(page().replace(meta.league, 'Standard')), /league/);
});

test('one reviewed skill dropping out of a complete table has no stale or substituted share', () => {
  const data = parseSummary(page().replace('>War Banner</a>', '>Other Skill</a>'));
  assert.equal(data.builds.length, meta.builds.length - 1);
  assert.ok(!data.builds.some((b) => b.class === 'Knight'));
  assert.throws(() => parseSummary(page(meta.builds.slice(0, 5))), /insufficient/);
});

test('contradictions, partial markup and impossible statistics fail closed', () => {
  const duplicate = [...meta.builds, meta.builds[0]];
  assert.throws(() => parseSummary(page(duplicate)), /duplicate/);
  assert.throws(
    () => parseSummary(page().replace('<td>Knight</td>', '<td>Missing</td>')),
    /disagree/,
  );
  assert.throws(
    () => parseSummary(page().replace(/≈[\d,]+ characters/, '≈1 characters')),
    /inconsistent/,
  );
  assert.throws(
    () => parseSummary(page().replace(/&times; Engage [\d.]+%/, '&times; Engage 110%')),
    /percentage/,
  );
  assert.throws(
    () => parseSummary(page().replace(/>Ice Shot<\/a> [\d.]+%/, '>Ice Shot</a> 1%')),
    /disagree/,
  );
  assert.throws(
    () => parseSummary(page(meta.builds.map((b) => ({ ...b, classPct: 10 })))),
    /class shares/,
  );
});

test('idempotent import preserves the last good file on a regression or conflict', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'chapoe-builds-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, 'out.json'),
    fixture = join(dir, 'page.html');
  await writeFile(fixture, page());
  assert.deepEqual(await collect(output, fixture), meta);
  const known = JSON.stringify(meta);
  await writeFile(output, known);
  await collect(output, fixture);
  const earlier = dateLabel(Date.parse(meta.capturedAt) - 86400000);
  for (const body of [
    page().replace(ladderDate, earlier),
    page(meta.builds.slice(1)),
    '<article>incomplete',
  ]) {
    await writeFile(fixture, body);
    await assert.rejects(collect(output, fixture), /9SKY/);
    assert.equal(await readFile(output, 'utf8'), known);
  }

  const tomorrow = Date.parse(meta.capturedAt) + 86400000;
  t.mock.method(Date, 'now', () => tomorrow);
  const changed = meta.builds.map((b) =>
    b.class === 'Knight' ? { ...b, classPct: 3.2, skillPct: 95 } : b,
  );
  await writeFile(fixture, page(changed).replace(ladderDate, dateLabel(tomorrow)));
  await collect(output, fixture);
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), {
    ...meta,
    capturedAt: new Date(tomorrow).toISOString().slice(0, 10),
    builds: changed,
  });
});
