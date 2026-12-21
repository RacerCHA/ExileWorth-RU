"""Public release checks. No shell, actual network, loader settings or user files."""

import hashlib
from io import BytesIO
import json
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py_modules"))
import chapoe_update as updates


def archive(version="1.10.3", flags=None, extra=None):
    stream = BytesIO()
    with ZipFile(stream, "w") as zipfile:
        zipfile.writestr("CHApoe Overlay/package.json", json.dumps({
            "name": "chapoe-decky", "version": version, "type": "module",
        }))
        zipfile.writestr("CHApoe Overlay/plugin.json", json.dumps({
            "name": "CHApoe Overlay", "flags": flags or [], "api_version": 1,
        }))
        zipfile.writestr("CHApoe Overlay/main.py", "class Plugin: pass")
        zipfile.writestr("CHApoe Overlay/dist/index.js", "export default 1")
        if extra:
            zipfile.writestr(extra, "invalid")
    return stream.getvalue()


def metadata(data):
    file = "CHApoe-Overlay-1.10.3-Decky.zip"
    return {
        "draft": False, "prerelease": False, "tag_name": "v1.10.3",
        "html_url": updates.WEB + "/tag/v1.10.3",
        "assets": [{"name": "CHApoe-Overlay-1.10.3-Windows-x64.zip"}, {
            "name": file,
            "state": "uploaded",
            "browser_download_url": updates.WEB + "/download/v1.10.3/" + file,
            "size": len(data),
            "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
        }],
    }


class Updates(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.data = archive()
        self.info = metadata(self.data)
        self.path = self.folder / self.info["assets"][1]["name"]

    def test_check_only_and_no_downgrades(self):
        for version, status in (("1.9.9", "available"), ("1.10.3", "current"), ("2.0.0", "current")):
            with patch.object(updates, "fetch", return_value=json.dumps([self.info])) as get:
                result = updates.prepare(version, False, self.folder)
                self.assertEqual(result["status"], status)
                get.assert_called_once_with(updates.API, 512 * 1024, version)
        self.assertEqual(list(self.folder.iterdir()), [])
        self.info["assets"].pop()
        self.assertIsNone(updates.release(self.info, "1.9.9"))

    def test_newer_windows_and_preview_releases_do_not_hide_decky_updates(self):
        windows = {**self.info, "tag_name": "v1.11.0", "html_url": updates.WEB + "/tag/v1.11.0",
                   "assets": []}
        feed = [windows, {**self.info, "prerelease": True}, self.info]
        with patch.object(updates, "fetch", return_value=json.dumps(feed)):
            self.assertEqual(updates.prepare("1.0.0", False, self.folder)["status"], "available")

    def test_untrusted_or_ambiguous_release(self):
        for field in ({"draft": True}, {"prerelease": True}, {"tag_name": "1.10.3"},
                      {"html_url": "https://example.com"}, {"assets": self.info["assets"] * 2}):
            with self.assertRaises(updates.InvalidUpdate):
                updates.release({**self.info, **field}, "1.0.0")
        for field in ({"size": updates.MAX_ZIP + 1}, {"state": "open"},
                      {"browser_download_url": "https://example.com/a.zip"}, {"digest": ""}):
            info = metadata(self.data)
            info["assets"][1].update(field)
            with self.assertRaises(updates.InvalidUpdate):
                updates.release(info, "1.0.0")

    def test_untrusted_archive_and_root_plugin(self):
        link = ZipInfo("CHApoe Overlay/escape")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for data in (archive("0.1.0"), archive(flags=["root"]), archive(extra="CHApoe Overlay/../../outside"),
                     archive(extra="Other Plugin/main.py"), archive(extra=link)):
            # Even a correct GitHub digest does not bypass manifest/path checks.
            with self.assertRaises(updates.InvalidUpdate):
                updates.verify(data, "1.10.3", metadata(data)["assets"][1])

    def test_bad_digest_writes_nothing(self):
        with patch.object(updates, "fetch", side_effect=[json.dumps([self.info]), b"X" + self.data[1:]]):
            with self.assertRaises(updates.InvalidUpdate):
                updates.prepare("1.0.0", True, self.folder)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_verified_download_repeat_and_collision(self):
        for _ in range(2):
            with patch.object(updates, "fetch", side_effect=[json.dumps([self.info]), self.data]):
                result = updates.prepare("1.0.0", True, self.folder)
                self.assertEqual(result["status"], "ready")
                self.assertEqual(result["file"], self.path.name)
                self.assertEqual(self.path.read_bytes(), self.data)
        self.path.write_bytes(b"keep")
        with self.assertRaises(FileExistsError):
            updates.save(self.data, self.path)
        self.assertEqual(self.path.read_bytes(), b"keep")
        self.assertEqual(list(self.folder.iterdir()), [self.path])
        self.path.unlink()
        self.path.symlink_to(self.folder / "outside")
        with self.assertRaises(FileExistsError):
            updates.save(self.data, self.path)
        self.assertFalse((self.folder / "outside").exists())

    def test_cannot_inject_url_or_run_privileged(self):
        with patch.object(updates, "prepare") as prepare, patch.object(updates.os, "geteuid", return_value=0):
            self.assertEqual(updates.run("download")["status"], "error")
            prepare.assert_not_called()
        with patch.object(updates, "prepare") as prepare:
            self.assertEqual(updates.run("https://example.com")["status"], "error")
            prepare.assert_not_called()
