// Wrap the exact Windows release ZIP in a per-user NSIS installer. All
// generated paths are relative to the build directory (including on macOS).
import { execFileSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env, platform } from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { TextDecoder } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const native = join(root, 'apps/windows/native');
const project = await readFile(join(native, 'Vaaluation.Windows.csproj'), 'utf8');
const version = project.match(/<Version>(\d+\.\d+\.\d+(?:\.\d+)?)<\/Version>/)?.[1];
if (!version) throw new Error('Expected a numeric Windows application version.');
const name = `CHApoe-Overlay-${version}-Setup.exe`;
const bundle = 'CHApoe-Overlay-Windows-x64';
const zip = join(root, 'dist', bundle + '.zip');
const windows = platform === 'win32';
const compiler =
  env.MAKENSIS ||
  (windows &&
    [env['ProgramFiles(x86)'], env.ProgramFiles]
      .filter(Boolean)
      .map((dir) => join(dir, 'NSIS', 'makensis.exe'))
      .find((file) => existsSync(file))) ||
  'makensis';

if (!existsSync(zip)) throw new Error('Run npm run package:windows first.');
const cwd = await mkdtemp(join(tmpdir(), 'exileworth-setup-'));
const source = join(cwd, bundle);
const directories = [];
const files = [];
let bytes = 0;

// Generate an exact removal list. Don't recursively delete a user-selected
// folder or trust a writable list of paths at uninstall time.
async function collect(directory) {
  for (const leaf of (await readdir(join(source, directory))).sort()) {
    const relative = join(directory, leaf);
    const path = relative.replaceAll('/', '\\');
    const info = await lstat(join(source, relative));
    if (info.isDirectory()) {
      directories.push(path);
      await collect(relative);
    } else if (info.isFile()) {
      files.push(path);
      bytes += info.size;
    } else {
      throw new Error(`Unexpected file type: ${relative}`);
    }
  }
}

try {
  const entries = execFileSync('tar', ['-tf', zip], { cwd, encoding: 'utf8' });
  for (const entry of entries.trimEnd().split(/\r?\n/)) {
    const [top, ...parts] = entry.replace(/\/$/, '').split('/');
    if (top !== bundle || parts.some((part) => !/^[\w-][\w.-]*$/.test(part)))
      throw new Error(`Unexpected archive path: ${entry}`);
  }
  execFileSync('tar', ['-xf', zip], { cwd, stdio: 'inherit' });
  await collect('');
  for (const required of [
    'CHApoeOverlay.exe',
    'ExileWorthSteam.exe',
    'RewardOCR.exe',
    'node.exe',
    'worker.cjs',
    'runeshapes.cjs',
    'coreclr.dll',
    'LICENSE.txt',
    'EE2-LICENSE.txt',
    'REPOE-LICENSE.txt',
    'README.md',
  ]) {
    if (!files.includes(required)) throw new Error(`Missing ${required} in ${zip}.`);
  }
  // .NET writes the version and optional Git SHA to the apphost's UTF-16
  // version resource. Don't label a stale portable build with a new version.
  const app = await readFile(join(source, 'CHApoeOverlay.exe'));
  const packaged = app.toString('utf16le').match(/ProductVersion\0+([\d.]+)/)?.[1];
  if (packaged !== version) {
    throw new Error(
      `Expected CHApoe Overlay ${version}, found ${packaged}. Run npm run package:windows.`,
    );
  }

  const uninstall = [
    ...files.map((file) => `Delete "$INSTDIR\\${file}"`),
    ...directories.reverse().map((dir) => `RMDir "$INSTDIR\\${dir}"`),
  ];
  await writeFile(join(cwd, 'uninstall.nsh'), uninstall.join('\n') + '\n');
  await copyFile(join(native, 'CHApoeOverlay.ico'), join(cwd, 'CHApoeOverlay.ico'));
  // Unicode true controls the output, not how makensis reads the script.
  // Without a BOM, Windows defaults to its local ANSI code page. Normalize
  // both BOM and BOM-less UTF-8 checkouts to one explicit UTF-8 BOM.
  const script = new TextDecoder('utf-8', { fatal: true }).decode(
    await readFile(join(root, 'scripts/installer-windows.nsi')),
  );
  await writeFile(join(cwd, 'setup.nsi'), '\ufeff' + script, 'utf8');
  const fileVersion = version.split('.').length === 3 ? version + '.0' : version;
  const args = [
    'V3',
    'WX',
    'DVERSION=' + version,
    'DFILE_VERSION=' + fileVersion,
    'DSIZE_KB=' + Math.ceil(bytes / 1024),
    'DOUTPUT=' + name,
  ].map((arg) => (windows ? '/' : '-') + arg);
  execFileSync(compiler, [...args, 'setup.nsi'], { cwd, stdio: 'inherit' });
  const exe = await readFile(join(cwd, name));
  if (!exe.includes(Buffer.from('Установка CHApoe Overlay для Windows x64\0', 'utf16le')))
    throw new Error('Invalid Russian text in the installer version resource.');
  await copyFile(join(cwd, name), join(root, 'dist', name));
} finally {
  await rm(cwd, { recursive: true, force: true });
}
