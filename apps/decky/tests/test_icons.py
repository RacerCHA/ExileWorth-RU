"""GGG asset cache. All network and file locations are isolated in tests."""

import asyncio
import base64
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py_modules"))
import chapoe_icons as art

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
PATH = "/gen/image/ABC-123/abcd/Orb.png"


class Icons(unittest.IsolatedAsyncioTestCase):
    def test_strict_catalogue(self):
        url = "https://web.poecdn.com" + PATH
        entries = {"valid": url, "url": "https://example.com" + PATH, "../file": url,
                   "redirect": url + "?x=y", "file": "file:///tmp/x.png", "path": url + "/../Bad.png"}
        with patch.object(Path, "read_text", return_value=json.dumps(entries)):
            self.assertEqual(art._catalogue(), {"valid": PATH})

    def test_reject_redirects_invalid_png_and_excess_bytes(self):
        with patch("http.client.HTTPSConnection") as connect:
            response = connect.return_value.getresponse.return_value
            response.status = 302
            self.assertIsNone(art._download(PATH))
            response.read.assert_not_called()
            response.status = 200
            for raw in [b"oops", PNG * 5000, PNG[:16] + b"\x7f" * 8 + PNG[24:], PNG[:-1]]:
                response.read.return_value = raw
                self.assertIsNone(art._download(PATH))
            response.read.return_value = PNG
            self.assertEqual(art._download(PATH), PNG)
            response.read.assert_called_with(art.MAX_BYTES + 1)

    async def test_cache_by_content_address_and_offline(self):
        with tempfile.TemporaryDirectory() as d, patch.object(art, "_catalogue", return_value={
            "divine": PATH, "alias": PATH
        }), patch.object(art, "_download", return_value=PNG) as get:
            store = art.IconStore(Path(d))
            for invalid in ["../x", PATH, "https://web.poecdn.com" + PATH, "unknown", {}]:
                self.assertIsNone(await store.get(invalid))
            get.assert_not_called()
            first, same = await asyncio.gather(store.get("divine"), store.get("alias"))
            self.assertEqual(base64.b64decode(first), PNG)
            self.assertEqual(same, first)
            self.assertEqual(store.cached("divine"), first)
            self.assertEqual(await art.IconStore(Path(d)).get("divine"), first)
            get.assert_called_once_with(PATH)
            # If GGG changes the artwork for this exact id, never show stale art.
            get.side_effect = OSError("offline")
            changed = art.IconStore(Path(d))
            changed._paths = {"divine": PATH.replace("abcd", "cdef")}
            self.assertIsNone(await changed.get("divine"))
            self.assertIsNone(await changed.get("divine"))
            self.assertEqual(get.call_count, 2)
            store.close()
            changed.close()


if __name__ == "__main__":
    unittest.main()
