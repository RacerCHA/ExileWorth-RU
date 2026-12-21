/* global fetch, AbortSignal */

import { buildRewardOcr } from './build-reward-ocr.mjs';
import { Buffer } from 'node:buffer';

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { env } from 'node:process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const nodeVersion = '22.23.4';
const nodeArchive = `node-v${nodeVersion}-win-x64`;
const checksum = 'cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20';
const scratch = await mkdtemp(join(tmpdir(), 'vaaluation-windows-'));
const folder = 'CHApoe-Overlay-Windows-x64';
const bundle = join(scratch, folder);

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} exited with status ${result.status}`);
}

try {
  await build({
    absWorkingDir: root,
    entryPoints: ['apps/windows/src/worker.ts'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    outfile: 'apps/windows/dist/worker.cjs',
  });
  await build({
    absWorkingDir: root,
    entryPoints: ['apps/windows/src/runeshapes.cjs'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    loader: { '.gz': 'binary' },
    outfile: join(bundle, 'runeshapes.cjs'),
  });
  await copyFile(
    join(root, 'node_modules/tesseract.js-core/LICENSE'),
    join(bundle, 'TESSERACT-LICENSE.txt'),
  );
  // Cross-building without MinGW: reuse only the unchanged native OCR helper
  // and its notices from the exact upstream release. Build both apps and JS
  // workers from this checkout in either mode.
  if (env.EXILEWORTH_OCR_ARCHIVE) {
    const archive = resolve(env.EXILEWORTH_OCR_ARCHIVE);
    const digest = createHash('sha256')
      .update(await readFile(archive))
      .digest('hex');
    if (digest !== 'eb6e259f15ceff49a49650fab8bccbd80f092f92068653bf47a203fc28d134f7')
      throw new Error('Expected the original ExileWorth 0.1.46 Windows x64 ZIP.');
    const files = [
      'RewardOCR.exe',
      'LEPTONICA-LICENSE.txt',
      'TESSERACT-NATIVE-LICENSE.txt',
    ];
    // The upstream ZIP still uses the original application's root directory.
    const original = 'ExileWorth-Windows-x64';
    run('tar', ['-xf', archive, ...files.map((file) => original + '/' + file)], scratch);
    for (const file of files)
      await copyFile(join(scratch, original, file), join(bundle, file));
  } else {
    await buildRewardOcr(root, scratch, bundle, run);
  }
  for (const project of ['steam/SteamLauncher', 'native/Vaaluation.Windows']) {
    run('dotnet', [
      'publish',
      `apps/windows/${project}.csproj`,
      '-c',
      'Release',
      '-r',
      'win-x64',
      '--self-contained',
      'true',
      '-p:DebugType=None',
      '-o',
      bundle,
    ]);
  }
  const response = await fetch(
    `https://nodejs.org/dist/v${nodeVersion}/${nodeArchive}.zip`,
    {
      signal: AbortSignal.timeout(90_000),
    },
  );
  if (!response.ok) throw new Error(`Node download returned ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== checksum) {
    throw new Error('The Node download did not match the pinned SHA-256 checksum.');
  }
  const nodeZip = join(scratch, 'node.zip');
  await writeFile(nodeZip, bytes);
  run(
    'tar',
    ['-xf', nodeZip, `${nodeArchive}/node.exe`, `${nodeArchive}/LICENSE`],
    scratch,
  );
  await copyFile(join(scratch, nodeArchive, 'node.exe'), join(bundle, 'node.exe'));
  await copyFile(join(scratch, nodeArchive, 'LICENSE'), join(bundle, 'NODE-LICENSE.txt'));
  await copyFile(join(root, 'apps/windows/dist/worker.cjs'), join(bundle, 'worker.cjs'));
  await copyFile(join(root, 'README.ru.md'), join(bundle, 'README.md'));
  await copyFile(
    join(root, 'packages/item-parser/src/data/EE2-LICENSE.txt'),
    join(bundle, 'EE2-LICENSE.txt'),
  );
  await copyFile(
    join(root, 'apps/windows/REPOE-LICENSE.txt'),
    join(bundle, 'REPOE-LICENSE.txt'),
  );
  await copyFile(join(root, 'LICENSE'), join(bundle, 'LICENSE.txt'));
  const output = join(root, 'dist');
  await mkdir(output, { recursive: true });
  run('tar', ['-a', '-cf', join(output, `${folder}.zip`), folder], scratch);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
