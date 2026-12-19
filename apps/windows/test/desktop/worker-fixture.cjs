const console = require('node:console');

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout } = require('node:timers');

const lines = createInterface({ input: process.stdin });
let checks = 0;
let copiedText = null;
// Later lookups answer late, so the test can dismiss the overlay mid-search.
const reply = (body) => setTimeout(() => console.log(body), checks === 2 ? 2500 : 0);
lines.on('line', (line) => {
  if (line === '!priority' || line === '!cancel') return;
  const request = JSON.parse(line);
  const selected = request.game === 'poe2' ? 'Conquerors of Wraeclast' : 'Covens';
  const leagues = [{ id: selected, text: selected }];
  // The update check finds nothing new, so captures never show the update
  // banner, except in the update test (EXILEWORTH_TEST_UPDATE), which offers
  // a newer release to check the banner appears.
  if (request.action === 'update') {
    const offered =
      process.env.EXILEWORTH_TEST_UPDATE && (request.refresh || request.manual)
        ? {
            platform: 'windows',
            version: '9.9.9',
            tag: 'v9.9.9',
            name: 'ExileWorth 9.9.9',
            pageUrl: 'https://github.com/wild-butterfly/ExileWorth/releases/tag/v9.9.9',
            publishedAt: '2026-12-11T00:00:00Z',
            notes: 'Test release.',
            download: {
              name: 'ExileWorth-9.9.9-Windows-x64.zip',
              url: 'https://github.com/wild-butterfly/ExileWorth/releases/download/v9.9.9/ExileWorth-9.9.9-Windows-x64.zip',
              size: 1,
              sha256: null,
            },
          }
        : null;
    console.log(
      JSON.stringify({
        result: {
          currentVersion: request.currentVersion,
          latest: offered,
          updateAvailable: offered !== null,
          checkedAt: null,
          problem: null,
          fromCache: false,
        },
      }),
    );
    return;
  }
  if (request.action === 'icons') {
    console.log(JSON.stringify({ result: {} }));
    return;
  }
  // A sample of real Covens market data, captured once, for deterministic screenshots.
  if (request.action === 'market' || request.action === 'itemHistory') {
    const fixture = JSON.parse(
      readFileSync(join(__dirname, 'market-fixture.json'), 'utf8'),
    );
    const result = request.action === 'market' ? fixture.market : fixture.itemHistory;
    console.log(JSON.stringify({ result }));
    return;
  }
  if (request.action === 'check' && process.env.EXILEWORTH_TEST_EXCHANGE === '1') {
    console.log(
      JSON.stringify({
        result: JSON.parse(
          readFileSync(join(__dirname, 'exchange-snapshot.json'), 'utf8'),
        ),
      }),
    );
    return;
  }
  if (request.action === 'check' && request.text !== null && request.text !== undefined) {
    checks += 1;
    copiedText = request.text;
    // The desktop test dismisses the rate limit, then reopens it with Alt+E.
    if (checks === 4) {
      console.log(
        JSON.stringify({
          error: 'Slow down',
          code: 'rate_limited',
          retryAfterMs: 4000,
          cachedPrice: { amount: 145, currency: 'divine', at: Date.now() - 42000 },
        }),
      );
      return;
    }
  }
  if (
    request.action === 'check' &&
    request.minimums?.['fixture:life'] === 72 &&
    request.enabled?.includes('fixture:life')
  ) {
    writeFileSync(process.env.EXILEWORTH_TEST_FILTERS, 'verified');
  }
  if (request.action === 'watch') {
    console.log(
      JSON.stringify({
        result: {
          item: {
            ...request.watch,
            name: 'Mageblood',
            sellerStatus: request.watch.sellerStatus ?? 'available',
            price: request.watch.sellerStatus === 'securable' ? 155 : 139,
            currency: 'divine',
            checked: Date.now(),
          },
        },
      }),
    );
    return;
  }
  if (request.action === 'leagues') {
    console.log(JSON.stringify({ result: { leagues, selected } }));
  } else if (request.action === 'trades') {
    const expected = [
      'Hi, one moment please.',
      'Sorry, that one is already sold.',
      'Hi, are you still interested?',
    ];
    if (
      request.lines.some((line) => line.includes('@From FixtureBuyer:')) &&
      JSON.stringify(request.replies) === JSON.stringify(expected)
    ) {
      writeFileSync(process.env.EXILEWORTH_TEST_REPLIES, 'verified');
    }
    // Return the latest matching fixture whisper so the popup must render its actual direction.
    const match = request.lines
      .map((entry) =>
        /@(From|To) (\w+): Hi, I would like to buy your (.+) listed for (.+) in Covens/.exec(
          entry,
        ),
      )
      .filter(Boolean)
      .at(-1);
    if (!match) return console.log(JSON.stringify({ result: [] }));
    const [, marker, character, item, price] = match;
    console.log(
      JSON.stringify({
        result: [
          {
            character,
            summary: `${item} — ${price}`,
            direction: marker === 'To' ? 'outgoing' : 'incoming',
            reply: `@${character} Thanks!`,
            invite: `/invite ${character}`,
            trade: `/tradewith ${character}`,
            kick: `/kick ${character}`,
            replies: request.replies.map((message) => `@${character} ${message}`),
          },
        ],
      }),
    );
  } else if (copiedText?.includes('Divine Orb')) {
    reply(
      JSON.stringify({
        result: {
          leagues,
          selected,
          total: 3,
          itemName: 'Divine Orb',
          listings: [
            { amount: 42, currency: 'chaos', accountName: 'Fixture', presence: 'online' },
            { amount: 43, currency: 'chaos', accountName: 'FixtureTwo', presence: 'afk' },
            {
              amount: 44,
              currency: 'chaos',
              accountName: 'FixtureThree',
              presence: 'online',
            },
          ],
          filters: [
            {
              key: 'fixture:life',
              label: '+80 to maximum Life',
              enabled: true,
              value: 80,
              min: request.minimums?.['fixture:life'] ?? 80,
            },
          ],
          tradeUrl: 'https://www.pathofexile.com/trade/search/Covens/fixture',
        },
      }),
    );
  } else {
    reply(JSON.stringify({ error: 'The expected copy did not reach the worker.' }));
  }
});
