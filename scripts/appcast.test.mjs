import { describe, expect, it } from 'vitest';
import {
  addToAppcast,
  appcastItem,
  emptyAppcast,
  notesToHtml,
  parseSignature,
} from './appcast.mjs';

const signed = 'sparkle:edSignature="QUJD+/==" length="11242789"';
const item = (version, build) =>
  appcastItem({
    version,
    build,
    zipName: `ExileWorth-${version}-macOS.zip`,
    signature: 'QUJD+/==',
    length: 11242789,
    notes: '<p>Fixes</p>',
    date: new Date(Date.UTC(2026, 11, 11, 12)),
  });

describe('Sparkle appcast', () => {
  it('reads sign_update output', () => {
    expect(parseSignature(signed)).toEqual({ signature: 'QUJD+/==', length: 11242789 });
    expect(() => parseSignature('error: no key in keychain')).toThrow();
  });

  it('points each version at its own Mac release download', () => {
    const xml = item('0.1.16', 16);
    expect(xml).toContain('<sparkle:version>16</sparkle:version>');
    expect(xml).toContain(
      '<sparkle:shortVersionString>0.1.16</sparkle:shortVersionString>',
    );
    expect(xml).toContain(
      'url="https://github.com/wild-butterfly/ExileWorth/releases/download/v0.1.16-macos/ExileWorth-0.1.16-macOS.zip"',
    );
    expect(xml).toContain('sparkle:edSignature="QUJD+/=="');
    expect(xml).toContain('<pubDate>Fri, 11 Dec 2026 12:00:00 GMT</pubDate>');
  });

  it('refuses a ZIP named for another version or platform', () => {
    expect(() =>
      appcastItem({
        version: '0.1.16',
        build: 16,
        zipName: 'ExileWorth-0.1.16-Windows-x64.zip',
        signature: 'x',
        length: 1,
        notes: '',
        date: new Date(),
      }),
    ).toThrow('ExileWorth-0.1.16-macOS.zip');
  });

  it('publishes only the latest signed installer, including after re-signing', () => {
    let appcast = emptyAppcast();
    for (let build = 16; build <= 28; build++)
      appcast = addToAppcast(appcast, item(`0.1.${build}`, build), `0.1.${build}`);
    appcast = addToAppcast(appcast, item('0.1.28', 28), '0.1.28');
    const versions = [...appcast.matchAll(/<sparkle:version>(\d+)</g)].map((m) => m[1]);
    expect(versions).toEqual(['28']);
    expect(appcast).toMatch(/^<\?xml/);
    expect(appcast.trimEnd().endsWith('</rss>')).toBe(true);
  });

  it('turns release notes into escaped HTML', () => {
    expect(notesToHtml('## Fixes\n- Price <checks> & more\n- Faster\n\nThanks')).toBe(
      '<h3>Fixes</h3><ul><li>Price &lt;checks&gt; &amp; more</li><li>Faster</li></ul><p>Thanks</p>',
    );
  });
});
