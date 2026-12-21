"""Price HUD smoke checks. X11 verification runs only on the CI virtual display."""
import asyncio
import base64
import ctypes as C
import json
import ctypes.util
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py_modules"))
from chapoe_hud import Hud, _Panel, _clean, _func, I, P, S

# A 1 x 1 PNG used only to exercise Cairo, never a shipped fallback.
PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="

SAMPLE = {
    "title": "Кольцо с аметистом",
    "amount": "18",
    "price": "18 сфер возвышения",
    "unit": "сфер возвышения",
    "priceIcon": "exalted",
    "badge": "ТОРГОВЛЯ GGG",
    "subtitle": "По предложениям GGG",
    "score": 72,
    "rows": [
        {"label": "Локально", "value": "12–37 сфер возвышения", "icon": "exalted"},
        {"label": "Подходит на 82%", "value": "Ледяной выстрел"},
        {"label": "Доля в лиге", "value": "4,64%"},
        {"label": "Билд в модели", "value": "+12% к цене"},
        {"label": "Сопротивление огню", "value": "+15 п.", "factor": True},
        {"label": "Здоровье", "value": "+12 п.", "factor": True},
    ],
    "offerLabel": "Объявления GGG · 7",
    "offers": [
        {"label": "Продавец 1", "value": "16 сфер возвышения", "icon": "exalted"},
        {"label": "Продавец 2", "value": "18 сфер возвышения", "icon": "exalted"},
        {"label": "Продавец 3", "value": "1 божественная сфера", "icon": "divine"},
        {"label": "Продавец 4", "value": "1 божественная сфера", "icon": "divine"},
    ],
    "footer": "R4 · скрыть · 10 с",
}


class HUD(unittest.IsolatedAsyncioTestCase):
    def test_sanitized_and_bounded(self):
        sanitized = _clean({"title": "x\0\ny", "score": 1000, "rows": SAMPLE["rows"] * 8})
        self.assertEqual(sanitized["title"], "x y")
        self.assertIsNone(sanitized["score"])
        self.assertEqual(len(sanitized["rows"]), 6)
        self.assertEqual(_clean({"score": 0})["score"], 0)
        sample = _clean({**SAMPLE, "offers": SAMPLE["offers"] * 8, "itemIcon": "../foo"})
        self.assertEqual(len(sample["offers"]), 3)
        self.assertTrue(sample["more"])
        self.assertEqual(sample["offers"][2][2], "divine")
        self.assertEqual(sample["itemIcon"], "")
        self.assertTrue(sample["rows"][-1][3])

    async def test_updates_only_the_current_result(self):
        ready = asyncio.Event()
        async def wait(key):
            await ready.wait()
            return PIXEL
        icons = Mock(cached=Mock(return_value=None), get=AsyncMock(side_effect=wait))
        hud = Hud(icons=icons)
        child = Mock(returncode=None)
        child.wait = AsyncMock(return_value=0)
        child.stdin.drain = AsyncMock()
        child.stdout.readline = AsyncMock(return_value=b"ok\n")
        hud._child = child
        try:
            self.assertTrue(await hud.show({**SAMPLE, "images": {"divine": "do not trust"}}))
            self.assertIsNone(json.loads(child.stdin.write.call_args.args[0])["images"]["divine"])
            self.assertEqual(child.stdin.write.call_count, 1)
            other = {"title": "Другая вещь", "itemIcon": "exalted"}
            await hud.show(other)
            ready.set()
            await asyncio.wait_for(hud._loading, 1)
            updated = json.loads(child.stdin.write.call_args.args[0])
            self.assertEqual(updated["title"], other["title"])
            self.assertEqual(updated["images"], {"exalted": PIXEL})
            self.assertEqual(child.stdin.write.call_count, 3)
            ready.clear()
            await hud.show(SAMPLE)
            await hud.hide()
            ready.set()
            await asyncio.sleep(0)
            self.assertEqual(child.stdin.write.call_count, 4)
        finally:
            await hud.hide()

    @unittest.skipUnless(ctypes.util.find_library("cairo"), "No system Cairo")
    def test_transparent_panel(self):
        lib = C.CDLL(ctypes.util.find_library("cairo"))
        panel = _Panel(lib)
        w, h = 1280, 800
        surface = _func(lib, "cairo_image_surface_create", P, I, I, I)(0, w, h)
        ptr = _func(lib, "cairo_image_surface_get_data", P, P)(surface)

        def alpha(x, y):
            return C.c_uint32.from_address(ptr + (y * w + x) * 4).value >> 24

        try:
            self.assertEqual(panel.icons, {})
            panel.icons = {"divine": base64.b64decode(PIXEL), "exalted": base64.b64decode(PIXEL)}
            panel.paint(surface, w, h, _clean(SAMPLE))
            self.assertGreater(alpha(1160, 410), 245)
            self.assertEqual(alpha(640, 410), 0)
            if os.environ.get("CHAPOE_TEST_HUD_RENDER"):
                filename = os.fsencode(os.environ["CHAPOE_TEST_HUD_RENDER"])
                self.assertEqual(_func(lib, "cairo_surface_write_to_png", I, P, S)(surface, filename), 0)
            with_icons = C.string_at(ptr, w * h * 4)
            panel.icons.clear()
            panel.paint(surface, w, h, _clean(SAMPLE))
            self.assertNotEqual(with_icons, C.string_at(ptr, w * h * 4))
            panel.paint(surface, w, h, _clean({"left": True, "title": "Я" * 255}))
            self.assertGreater(alpha(60, 410), 245)
            self.assertEqual(alpha(1160, 410), 0)
        finally:
            _func(lib, "cairo_surface_destroy", None, P)(surface)

    @unittest.skipUnless(os.environ.get("CHAPOE_TEST_X11") == "1", "Requires private Xvfb")
    async def test_native_overlay(self):
        hud = Hud(os.environ["DISPLAY"])
        try:
            self.assertTrue(await hud.show(SAMPLE))
            child = hud._child
            self.assertTrue(await hud.show(dict(SAMPLE, amount="21")))
            self.assertIs(child, hud._child)
        finally:
            await hud.hide()
        self.assertEqual(child.returncode, 0)
        self.assertIsNone(hud._child)
        await hud.hide()


if __name__ == "__main__":
    unittest.main()
