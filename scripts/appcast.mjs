/* global process, console */

// Adds a macOS release to website/appcast.xml, the feed Sparkle reads
// (SUFeedURL in apps/macos/macos/Vaaluation-macOS/Info.plist).
//
//   node scripts/appcast.mjs --version 0.1.16 --build 16 \
//     --zip dist/ExileWorth-0.1.16-macOS.zip \
//     --signature 'sparkle:edSignature="…" length="…"' \
//     [--notes docs/RELEASE_NOTES.md] [--appcast website/appcast.xml]
//
// --signature is sign_update's output for the ZIP. scripts/release.sh runs
// this after notarizing; the release must be on GitHub before the appcast is
// published, or Sparkle would offer a download that does not exist yet.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPOSITORY = 'wild-butterfly/ExileWorth';
export const FEED_URL = 'https://wild-butterfly.github.io/ExileWorth/appcast.xml';
const MINIMUM_SYSTEM = '14.0';

const escape = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Reads sign_update's `sparkle:edSignature="…" length="…"` line. */
export function parseSignature(output) {
  const signature = /sparkle:edSignature="([A-Za-z0-9+/=]+)"/.exec(output)?.[1];
  const length = /length="(\d+)"/.exec(output)?.[1];
  if (!signature || !length)
    throw new Error('sign_update output has no signature and length.');
  return { signature, length: Number(length) };
}

/** Release notes as simple HTML: "- " lines become a list, other lines paragraphs. */
export function notesToHtml(markdown) {
  const html = [];
  let list = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) html.push('<ul>');
      list = true;
      html.push(`<li>${escape(bullet[1])}</li>`);
      continue;
    }
    if (list) html.push('</ul>');
    list = false;
    if (!line) continue;
    const heading = /^#+\s+(.*)$/.exec(line);
    html.push(heading ? `<h3>${escape(heading[1])}</h3>` : `<p>${escape(line)}</p>`);
  }
  if (list) html.push('</ul>');
  return html.join('');
}

export function appcastItem({ version, build, zipName, signature, length, notes, date }) {
  if (!/^\d+(\.\d+){1,3}$/.test(version)) throw new Error(`Bad version: ${version}`);
  if (!/^\d+$/.test(String(build))) throw new Error(`Bad build number: ${build}`);
  if (zipName !== `ExileWorth-${version}-macOS.zip`)
    throw new Error(
      `The ZIP must be named ExileWorth-${version}-macOS.zip, not ${zipName}.`,
    );
  const tag = `v${version}-macos`;
  const page = `https://github.com/${REPOSITORY}/releases/tag/${tag}`;
  const url = `https://github.com/${REPOSITORY}/releases/download/${tag}/${zipName}`;
  const description = notes
    ? `\n      <description><![CDATA[${notes.replace(/]]>/g, ']]&gt;')}]]></description>`
    : '';
  return `    <item>
      <title>ExileWorth ${escape(version)}</title>
      <link>${page}</link>
      <pubDate>${date.toUTCString()}</pubDate>
      <sparkle:version>${build}</sparkle:version>
      <sparkle:shortVersionString>${escape(version)}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>${MINIMUM_SYSTEM}</sparkle:minimumSystemVersion>
      <sparkle:fullReleaseNotesLink>${page}</sparkle:fullReleaseNotesLink>${description}
      <enclosure url="${url}" length="${length}" type="application/octet-stream" sparkle:edSignature="${signature}"/>
    </item>`;
}

export function emptyAppcast() {
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>ExileWorth for macOS</title>
    <link>${FEED_URL}</link>
    <description>Signed, notarized updates for ExileWorth on macOS. Sparkle reads this feed; Windows updates come from GitHub releases.</description>
    <language>en</language>
  </channel>
</rss>
`;
}

/** Keep only the current signed full installer in the public feed. */
export function addToAppcast(appcast, item) {
  const head = appcast.replace(/ {4}<item>[\s\S]*?<\/item>\n/g, '');
  return head.replace('  </channel>', `${item}\n  </channel>`);
}

function argument(args, name) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function main(args) {
  const version = argument(args, 'version');
  const build = argument(args, 'build');
  const zip = argument(args, 'zip');
  const signatureOutput = argument(args, 'signature');
  const appcastPath = argument(args, 'appcast') ?? 'website/appcast.xml';
  const notesPath = argument(args, 'notes');
  if (!version || !build || !zip || !signatureOutput) {
    console.error(
      'usage: appcast.mjs --version V --build N --zip FILE --signature "…" [--notes FILE]',
    );
    process.exit(2);
  }
  const { signature, length } = parseSignature(signatureOutput);
  let current;
  try {
    current = readFileSync(appcastPath, 'utf8');
  } catch {
    current = emptyAppcast();
  }
  const item = appcastItem({
    version,
    build,
    zipName: basename(zip),
    signature,
    length,
    notes: notesPath ? notesToHtml(readFileSync(notesPath, 'utf8')) : '',
    date: new Date(),
  });
  writeFileSync(appcastPath, addToAppcast(current, item));
  console.log(`Added ExileWorth ${version} (build ${build}) to ${appcastPath}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}
