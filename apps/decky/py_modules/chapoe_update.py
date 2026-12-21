"""Check this plugin's public release and prepare a verified ZIP for Decky's importer.

Runs under SteamOS Python without Decky's bundled libraries. The caller cannot
supply a URL, destination, installed version or shell command. No installation.
"""

import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request
from zipfile import ZipFile, BadZipFile

REPO = "RacerCHA/ExileWorth-RU"
API = f"https://api.github.com/repos/{REPO}/releases?per_page=20"
WEB = f"https://github.com/{REPO}/releases"
MAX_ZIP = 12 * 1024 * 1024
MAX_FILES = 32 * 1024 * 1024
NAME = "CHApoe Overlay"
VERSION = re.compile(r"(?:0|[1-9]\d{0,6})(?:\.(?:0|[1-9]\d{0,6})){2}", re.ASCII)


class InvalidUpdate(Exception):
    pass


def require(condition):
    if not condition:
        raise InvalidUpdate()


def sequence(version):
    require(isinstance(version, str) and VERSION.fullmatch(version))
    return tuple(map(int, version.split(".")))


def release(info, installed):
    require(isinstance(info, dict) and info.get("draft") is False and info.get("prerelease") is False)
    tag = info.get("tag_name")
    require(isinstance(tag, str) and tag.startswith("v") and info.get("html_url") == f"{WEB}/tag/{tag}")
    version = tag[1:]
    if sequence(version) <= sequence(installed):
        return None
    filename = f"CHApoe-Overlay-{version}-Decky.zip"
    assets = info.get("assets")
    require(isinstance(assets, list))
    matches = [a for a in assets if isinstance(a, dict) and a.get("name") == filename]
    if not matches:
        return None  # A newer release might only ship Windows.
    require(len(matches) == 1)
    asset = matches[0]
    require(asset.get("state") == "uploaded")
    require(asset.get("browser_download_url") == f"{WEB}/download/{tag}/{filename}")
    require(type(asset.get("size")) is int and 0 < asset["size"] <= MAX_ZIP)
    require(isinstance(asset.get("digest"), str) and re.fullmatch("sha256:[a-f0-9]{64}", asset["digest"]))
    return version, asset


class AssetRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        require(req.full_url.startswith(WEB + "/download/") and dest.scheme == "https"
                and dest.netloc in ("release-assets.githubusercontent.com", "objects.githubusercontent.com"))
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit, installed):
    request = Request(url, headers={"User-Agent": f"CHApoe-Overlay/{installed} (Steam Deck)",
                                    "Accept": "application/vnd.github+json" if url == API else "application/octet-stream"})
    with build_opener(ProxyHandler({}), AssetRedirect()).open(request, timeout=10) as response:
        require(response.status == 200)
        data = response.read(limit + 1)
        require(0 < len(data) <= limit)
        return data


def verify(data, version, asset):
    require(len(data) == asset["size"] and "sha256:" + hashlib.sha256(data).hexdigest() == asset["digest"])
    with ZipFile(BytesIO(data)) as archive:
        files = archive.infolist()
        require(0 < len(files) <= 128 and sum(f.file_size for f in files) <= MAX_FILES)
        paths = set()
        for f in files:
            parts = f.orig_filename.split("/")
            require(len(parts) > 1 and parts[0] == NAME and not f.is_dir())
            require(all(re.fullmatch(r"[a-zA-Z0-9._ -]+", p) and p not in (".", "..") for p in parts))
            require(f.filename not in paths and not f.flag_bits & 1)
            require(stat.S_IFMT(f.external_attr >> 16) in (0, stat.S_IFREG))
            paths.add(f.filename)
        require(all(f"{NAME}/{file}" in paths for file in ("main.py", "plugin.json", "package.json", "dist/index.js")))
        require(archive.testzip() is None)
        manifest = json.loads(archive.read(f"{NAME}/plugin.json"))
        package = json.loads(archive.read(f"{NAME}/package.json"))
        require(isinstance(manifest, dict) and manifest.get("name") == NAME
                and manifest.get("flags") == [] and manifest.get("api_version") == 1)
        require(isinstance(package, dict) and package.get("name") == "chapoe-decky"
                and package.get("version") == version and package.get("type") == "module")


def save(data, destination):
    # Link a completed file without ever replacing other content or following a
    # colliding symlink. An earlier identical download is already usable.
    destination.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent) as temp:
        temp.write(data)
        temp.flush()
        os.fsync(temp.fileno())
        try:
            os.link(temp.name, destination)
        except FileExistsError:
            info = destination.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_size == len(data) and destination.read_bytes() == data:
                return
            raise


def prepare(installed, download, folder):
    sequence(installed)
    feed = json.loads(fetch(API, 512 * 1024, installed))
    require(isinstance(feed, list))
    candidate = None
    for row in feed:
        if not isinstance(row, dict) or row.get("draft") or row.get("prerelease"):
            continue
        tag = row.get("tag_name")
        if not isinstance(tag, str) or not tag.startswith("v") or not VERSION.fullmatch(tag[1:]):
            continue
        found = release(row, installed)
        if found and (not candidate or sequence(found[0]) > sequence(candidate[0])):
            candidate = found
    if not candidate:
        return {"status": "current", "message": "Для Decky нет более новой стабильной версии."}
    version, asset = candidate
    if not download:
        return {"status": "available", "message": f"Доступна версия {version} для Decky."}
    data = fetch(asset["browser_download_url"], asset["size"], installed)
    verify(data, version, asset)
    save(data, folder / asset["name"])
    return {"status": "ready", "message": "SHA-256 проверен.", "file": asset["name"]}


def run(mode):
    try:
        require(mode in ("check", "download") and os.geteuid() != 0)
        installed = json.loads((Path(__file__).resolve().parents[1] / "package.json").read_text("utf-8"))["version"]
        return prepare(installed, mode == "download", Path.home() / "Downloads")
    except FileExistsError:
        message = "В Downloads уже есть другой файл с таким именем. Переименуйте его и повторите."
    except (HTTPError, URLError, TimeoutError, ConnectionError):
        message = "Не удалось связаться с GitHub. Повторите позже."
    except OSError:
        message = "Проверьте доступ к Downloads и свободное место."
    except (InvalidUpdate, ValueError, BadZipFile, KeyError, TypeError, RuntimeError):
        message = "Версия или содержимое архива не прошли проверку."
    return {"status": "error", "message": message}


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1] if len(sys.argv) == 2 else ""), ensure_ascii=False))
