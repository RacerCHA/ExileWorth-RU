// Optional asset build: npm install --no-save --package-lock=false @resvg/resvg-js@2.6.2
// Then run node scripts/chapoe-icon.mjs. Publishing uses the checked-in ICO.
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { URL } from 'node:url';

const { Resvg } = createRequire(import.meta.url)('@resvg/resvg-js');
const svg = await readFile(new URL('../assets/chapoe.svg', import.meta.url));
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
const images = sizes.map((size, index) => {
  const renderer = new Resvg(svg, { fitTo: { mode: 'width', value: size } });
  const png = renderer.render().asPng();
  const entry = 6 + index * 16;
  header[entry] = header[entry + 1] = size === 256 ? 0 : size;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
  return png;
});
await writeFile(
  new URL('../apps/windows/native/CHApoeOverlay.ico', import.meta.url),
  Buffer.concat([header, ...images]),
);
