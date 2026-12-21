"""Pack only the Decky runtime and licenses, in a reproducible order."""
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
DECK = ROOT / 'apps/decky'
package = json.loads((DECK / 'package.json').read_text('utf-8'))
manifest = json.loads((DECK / 'plugin.json').read_text('utf-8'))
version = package['version']
name = manifest['name']
assert name == 'CHApoe Overlay' and not manifest['flags']
# A stable release may target Decky alone. Match the plugin updater's version format.
assert package['name'] == 'chapoe-decky' and package['type'] == 'module' and manifest['api_version'] == 1
assert re.fullmatch(r'(?:0|[1-9]\d{0,6})(?:\.(?:0|[1-9]\d{0,6})){2}', version, re.ASCII)
target = ROOT / 'dist' / f'CHApoe-Overlay-{version}-Decky.zip'
target.parent.mkdir(exist_ok=True)
runtime = [
    'main.py', 'py_modules/chapoe_capture.py', 'py_modules/chapoe_pad.py',
    'py_modules/chapoe_hud.py', 'py_modules/chapoe_icons.py', 'py_modules/chapoe_update.py', 'plugin.json', 'dist/index.js',
]
files = {path: (DECK / path).read_bytes() for path in runtime}
files['package.json'] = json.dumps({k: package[k] for k in ('name', 'version', 'type')}).encode()
for dest, source in {
    'LICENSE': 'LICENSE',
    'licenses/RePoE.txt': 'apps/windows/REPOE-LICENSE.txt',
    'licenses/decky-api.txt': 'node_modules/@decky/api/LICENSE',
    'licenses/noble-hashes.txt': 'node_modules/@noble/hashes/LICENSE',
    'README.md': 'docs/DECKY.md',
    'py_modules/item-icons.json': 'apps/windows/src/item-icons.json',
    'GEAR_VALUE.md': 'docs/GEAR_VALUE.md',
}.items():
    files[dest] = (ROOT / source).read_bytes()

with ZipFile(target, 'w') as archive:
    for path, data in files.items():
        entry = ZipInfo(f'{name}/{path}')
        entry.external_attr = 0o100644 << 16
        entry.create_system = 3
        archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
print(target)
