/* global fetch, AbortSignal */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { copyFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { platform } from 'node:process';

// Build only. The portable app needs no network, package manager or VC installer for OCR.
export async function buildRewardOcr(root, scratch, bundle, run) {
  async function source(repo, version, digest) {
    const name = repo.split('/')[1];
    const archive = join(scratch, name + '.tar.gz');
    const response = await fetch(
      'https://codeload.github.com/' + repo + '/tar.gz/refs/tags/' + version,
      { signal: AbortSignal.timeout(90000) },
    );
    if (!response.ok) throw new Error(name + ' download failed ' + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== digest)
      throw new Error(name + ' source checksum mismatch');
    await writeFile(archive, bytes);
    run('tar', ['-xf', archive], scratch);
    return join(scratch, name + '-' + version);
  }
  const lept = await source(
    'DanBloomberg/leptonica',
    '1.87.0',
    'fa2b40c5caea96d1bb93a97486262aed8731b69ce25a84a6bf5d25323e33f631',
  );
  const tess = await source(
    'tesseract-ocr/tesseract',
    '5.5.3',
    '9218e62793116d42a9f6d14cd9348518b27f382096eea3d0f2d1a24616bb5884',
  );

  const windows = platform === 'win32';
  const toolchain = windows
    ? [
        '-A',
        'x64',
        '-DCMAKE_POLICY_DEFAULT_CMP0091=NEW',
        '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
      ]
    : [
        '-G',
        'Ninja',
        '-DCMAKE_SYSTEM_NAME=Windows',
        '-DCMAKE_SYSTEM_PROCESSOR=AMD64',
        '-DCMAKE_C_COMPILER=x86_64-w64-mingw32-clang',
        '-DCMAKE_CXX_COMPILER=x86_64-w64-mingw32-clang++',
        '-DCMAKE_RC_COMPILER=x86_64-w64-mingw32-windres',
        '-DCMAKE_C_FLAGS=-ffunction-sections',
        '-DCMAKE_CXX_FLAGS=-ffunction-sections',
      ];
  function build(src, dir, target, flags) {
    run('cmake', [
      '-S',
      src,
      '-B',
      dir,
      ...toolchain,
      '-DCMAKE_BUILD_TYPE=Release',
      '-DBUILD_SHARED_LIBS=OFF',
      ...flags,
    ]);
    run('cmake', [
      '--build',
      dir,
      '--config',
      'Release',
      '--target',
      target,
      '--parallel',
      '4',
    ]);
  }
  const prefix = join(scratch, 'lept');
  build(lept, join(scratch, 'lept-build'), 'install', [
    '-DCMAKE_INSTALL_PREFIX=' + prefix,
    '-DSW_BUILD=OFF',
    ...['PNG', 'JPEG', 'GIF', 'TIFF', 'WEBP', 'OPENJPEG', 'ZLIB'].map(
      (codec) => '-DENABLE_' + codec + '=OFF',
    ),
  ]);
  const output = join(scratch, 'ocr-build');
  build(join(root, 'apps/windows/ocr'), output, 'RewardOCR', [
    '-DCMAKE_PREFIX_PATH=' + prefix,
    '-DTESS_SOURCE=' + tess,
    // Cross builds cannot run the optional TIFF probe. We use raw grayscale only.
    ...(windows ? [] : ['-DLEPT_TIFF_RESULT=1']),
  ]);
  await copyFile(
    join(output, windows ? 'Release' : '', 'RewardOCR.exe'),
    join(bundle, 'RewardOCR.exe'),
  );
  await copyFile(
    join(lept, 'leptonica-license.txt'),
    join(bundle, 'LEPTONICA-LICENSE.txt'),
  );
  await copyFile(join(tess, 'LICENSE'), join(bundle, 'TESSERACT-NATIVE-LICENSE.txt'));
}
