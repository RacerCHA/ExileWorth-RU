"""Price HUD smoke checks. X11 verification runs only on the CI virtual display."""
import ctypes as C
import ctypes.util
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "py_modules"))
from chapoe_hud import Hud, _Panel, _clean, _func, I, P, S

SAMPLE = {
    "title": "Кольцо с аметистом",
    "amount": "18",
    "price": "18 Сфера возвышения",
    "unit": "Сфера возвышения",
    "priceIcon": "exalted",
    "badge": "ТОРГОВЛЯ GGG",
    "subtitle": "По предложениям GGG",
    "score": 72,
    "rows": [
        {"label": "Локально", "value": "12–37 Сфера возвышения", "icon": "exalted"},
        {"label": "Подходит на 82%", "value": "Ледяной выстрел"},
        {"label": "Доля в лиге", "value": "4,64%"},
        {"label": "Билд в модели", "value": "+12% к цене"},
        {"label": "Сопротивление огню", "value": "+15 п.", "factor": True},
        {"label": "Здоровье", "value": "+12 п.", "factor": True},
    ],
    "offerLabel": "Объявления GGG · 7",
    "offers": [
        {"label": "Продавец 1", "value": "16 Сфера возвышения", "icon": "exalted"},
        {"label": "Продавец 2", "value": "18 Сфера возвышения", "icon": "exalted"},
        {"label": "Продавец 3", "value": "1 Божественная сфера", "icon": "divine"},
        {"label": "Продавец 4", "value": "1 Божественная сфера", "icon": "divine"},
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
            self.assertIn("divine", panel.icons)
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
