"""One bounded, on-demand cache for the HUD and Decky's menu.

RPC calls can name a catalogue key only. Download paths are taken exclusively
from the packaged GGG catalogue. Never fetch the URL of a search result or
accept a path, external host, artwork or redirect from the frontend.
"""

import asyncio
import base64
from collections import OrderedDict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import struct
import tempfile
import time

KEY = re.compile("[a-z0-9-]{1,64}")
HOST = "web.poecdn.com"
PATH = re.compile(r"https://web\.poecdn\.com(/gen/image/[a-zA-Z0-9_-]+/[a-f0-9]+/(?:[a-zA-Z0-9_-]|%20)+\.png)")
MAX_BYTES = 256 * 1024
CACHE_BYTES = 40 * 1024 * 1024


def _catalogue():
    path = Path(__file__).with_name("item-icons.json")
    if not path.is_file():
        path = Path(__file__).resolve().parents[2] / "windows/src/item-icons.json"
    try:
        table = json.loads(path.read_text(encoding="utf-8"))
        return {key: match[1] for key, url in table.items()
                if KEY.fullmatch(key) and isinstance(url, str) and (match := PATH.fullmatch(url))}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def _png(data):
    return (33 <= len(data) <= MAX_BYTES and data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
            and all(0 < n <= 768 for n in struct.unpack_from(">II", data, 16))
            and data.endswith(b"IEND\xaeB\x60\x82"))


def _download(path):
    # No redirect following, cookies, proxies, game data or user identifiers.
    from http.client import HTTPSConnection
    connection = HTTPSConnection(HOST, timeout=5)
    try:
        connection.request("GET", path, headers={"User-Agent": "CHApoe-Overlay (Steam Deck)",
                                                "Accept": "image/png"})
        response = connection.getresponse()
        if response.status != 200:
            return None
        payload = response.read(MAX_BYTES + 1)
        return payload if _png(payload) else None
    finally:
        connection.close()


def _read(path):
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
            if stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                data = f.read(MAX_BYTES + 1)
                if _png(data):
                    return data
    except OSError:
        pass
    return None


def _store(path, data):
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        try:
            f.write(data)
            f.close()
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)
    # Only files created by this cache count towards the quota.
    files = []
    for entry in path.parent.glob("*.png"):
        if re.fullmatch(r"[a-f0-9]{64}\.png", entry.name):
            info = entry.lstat()
            if stat.S_ISREG(info.st_mode):
                files.append((info.st_mtime, info.st_size, entry))
    total = sum(size for _, size, _ in files)
    for _, size, entry in sorted(files):
        if total <= CACHE_BYTES:
            break
        entry.unlink(missing_ok=True)
        total -= size


class IconStore:
    def __init__(self, directory=None):
        self._directory = directory or (Path.home() / ".cache/chapoe-overlay/icons")
        self._paths = _catalogue()
        self._memory = OrderedDict()
        self._pending = {}
        self._retry = {}
        self._slots = asyncio.Semaphore(3)

    def cached(self, key):
        return self._memory.get(self._paths.get(key))

    def _load(self, path):
        # The content address in GGG's URL changes when artwork is replaced.
        dest = self._directory / (sha256(path.encode()).hexdigest() + ".png")
        data = _read(dest)
        if data is None:
            data = _download(path)
            if data:
                try:
                    _store(dest, data)
                except OSError:
                    pass  # Cache is optional on read-only systems.
        return base64.b64encode(data).decode("ascii") if data else None

    async def _fetch(self, path):
        try:
            async with self._slots:
                encoded = await asyncio.to_thread(self._load, path)
            if encoded:
                self._memory[path] = encoded
                if len(self._memory) > 96:
                    self._memory.popitem(last=False)
                self._retry.pop(path, None)
                return encoded
        except Exception:
            pass  # A network or TLS error must not suppress the price.
        finally:
            self._pending.pop(path, None)
        self._retry[path] = time.monotonic() + 120
        return None

    async def get(self, key):
        path = self._paths.get(key) if isinstance(key, str) else None
        if not path or self._retry.get(path, 0) > time.monotonic():
            return None
        if path in self._memory:
            self._memory.move_to_end(path)
            return self._memory[path]
        if path not in self._pending:
            if len(self._pending) >= 32:
                return None
            self._pending[path] = asyncio.create_task(self._fetch(path))
        return await asyncio.shield(self._pending[path])

    def close(self):
        for task in self._pending.values():
            task.cancel()
        self._pending.clear()
