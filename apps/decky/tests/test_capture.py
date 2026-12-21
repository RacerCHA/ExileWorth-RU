"""Pure checks run anywhere. The X11 check needs an isolated xvfb-run session."""

import asyncio
import ctypes as C
import importlib.util
import os
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py_modules"))
import chapoe_capture as capture

loader = importlib.util.spec_from_file_location("chapoe_fixture_main", ROOT / "main.py")
backend = importlib.util.module_from_spec(loader)
loader.loader.exec_module(backend)
ITEM = "Класс предмета: Кольца\nРедкость: Редкий\nКольцо бурь\nКольцо с аметистом\n--------\nУровень предмета: 82"


class FakeDisplay:
    root = 1
    name = ":1"

    def __init__(self):
        self.props = {"GAMESCOPE_FOCUSED_APP": capture.POE2, "GAMESCOPE_FOCUSED_WINDOW": 11,
                      "GAMESCOPE_KEYBOARD_FOCUS_DISPLAY": (12602, 0, 72)}
        self.window = 11

    def prop(self, window, name):
        return self.props.get(name)

    def number(self, name, window=None):
        return self.props.get(name)

    def focus(self):
        return self.window


class CaptureTests(unittest.TestCase):
    def test_gamescope_display_cardinal_and_local_names(self):
        self.assertEqual(capture.display_name((12346, 0, 72)), ":0")
        self.assertEqual(capture.display_name((12602, 0, 72)), ":1")
        self.assertEqual(capture.display_name(b":99.0"), ":99")
        for value in (None, b"example:0", ":0; echo", "/tmp/file", ":12.1"):
            self.assertIsNone(capture.display_name(value))

    def test_require_the_focused_game_and_correct_display(self):
        device = FakeDisplay()
        self.assertEqual(capture.target(device, device), 11)
        device.name = ":0"
        self.assertIsNone(capture.target(device, device))
        device.name = ":1"
        device.window = 12
        self.assertIsNone(capture.target(device, device))
        device.props["STEAM_GAME"] = capture.POE2
        self.assertEqual(capture.target(device, device), 12)
        device.props["GAMESCOPE_FOCUSED_APP"] = 769
        self.assertIsNone(capture.target(device, device))
        device.props["GAMESCOPE_FOCUSED_APP"] = capture.POE2
        device.props["_NET_ACTIVE_WINDOW"] = 11
        self.assertIsNone(capture.target(device, device))
        device.props.clear()
        device.props["WM_CLASS"] = b"PathOfExileSteam.exe\0"
        self.assertIsNone(capture.target(device, device))

    def test_only_item_clipboard_text_returned(self):
        item = capture.item_result(ITEM.replace("\n", "\r\n").encode("utf-8-sig"), "x11")
        self.assertEqual(item["text"], ITEM)
        en = b"Item Class: Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 1/20"
        self.assertTrue(capture.item_result(en, "x11")["ok"])
        self.assertTrue(capture.item_result(b"Rarity: Rare\nWind Call\nRing\n--------", "x11")["ok"])
        for raw in (None, b"", b"a private message", b"Rarity: Other\nname", b"\xff",
                    b"password\n" + en, en + b"\x00", en + b"x" * 32768):
            response = capture.item_result(raw, "x11")
            self.assertFalse(response["ok"])
            self.assertNotIn("text", response)
            self.assertNotIn("private message", response["message"])

    def test_one_chord_releases_both_keys_on_failure(self):
        for failure in (None, 2, 3):
            events = []

            def send(display, key, down, delay):
                events.append((key, down))
                if len(events) == failure:
                    raise RuntimeError("XTest")
                return True

            if failure is None:
                self.assertTrue(capture.copy_chord(send, 0, 37, 54))
            else:
                with self.assertRaises(RuntimeError):
                    capture.copy_chord(send, 0, 37, 54)
            self.assertEqual(events, [(37, 1), (54, 1), (54, 0), (37, 0)])

    def test_disallow_root_and_unrecognized_mode(self):
        with patch.object(capture.os, "geteuid", return_value=0), patch.object(capture, "Libraries") as libs:
            self.assertFalse(capture.run("capture")["ok"])
            self.assertFalse(capture.run("other")["ok"])
            libs.assert_not_called()


class RpcTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_repeat_on_concurrent_requests(self):
        plugin = backend.Plugin()
        started, done = asyncio.Event(), asyncio.Event()

        async def hold(mode):
            started.set()
            await done.wait()
            return {"ok": False, "code": "stale", "message": "no item"}

        with patch.object(backend, "_request", side_effect=hold) as request:
            pending = asyncio.create_task(plugin.capture_item())
            await started.wait()
            self.assertEqual((await plugin.capture_item())["code"], "busy")
            done.set()
            self.assertEqual((await pending)["code"], "stale")
            request.assert_awaited_once_with("capture")
        await plugin._unload()


@unittest.skipUnless(os.getenv("CHAPOE_TEST_X11") == "1", "requires isolated xvfb-run")
class VirtualDesktopTests(unittest.IsolatedAsyncioTestCase):
    async def test_real_xfixes_clipboard_no_stale_reads_and_no_stuck_control(self):
        # Never perform test input on a SteamOS session. Xvfb-run starts at :99.
        name = os.environ.get("DISPLAY", "")
        self.assertTrue(capture.display_name(name) and int(capture.display_name(name)[1:]) >= 90)
        import tkinter as tk

        libs = capture.Libraries()
        d = libs.x.XOpenDisplay(name.encode("ascii"))
        self.assertTrue(d)
        self.addCleanup(libs.x.XCloseDisplay, d)
        screen = capture.Screen(libs, d, name)
        self.assertIsNone(screen.number("GAMESCOPE_FOCUSED_APP"))
        app = tk.Tk()
        self.addCleanup(app.destroy)
        app.title("CHApoe Xvfb fixture")
        app.update()
        app.focus_force()
        app.update()
        window = screen.focus()
        self.assertNotIn(window, (0, 1, screen.root))
        change = capture.bind(libs.x, "XChangeProperty", capture.INT, capture.PTR, capture.UL,
                              capture.UL, capture.UL, capture.INT, capture.INT, capture.PTR, capture.INT)

        def set_value(key, number):
            change(d, screen.root, screen.atom(key), screen.atom("CARDINAL"), 32, 0,
                   C.byref(capture.UL(number)), 1)
            libs.x.XSync(d, 0)

        events = []
        copying = True

        def on_copy(event):
            events.append("copy")
            if copying:
                app.clipboard_clear()
                app.clipboard_append(ITEM)
            return "break"

        app.bind("<Control-KeyPress-c>", on_copy)

        async def pump(action):
            task = asyncio.create_task(action())
            start = time.monotonic()
            while not task.done():
                self.assertLess(time.monotonic() - start, 5)
                app.update()
                await asyncio.sleep(.003)
            return await task

        plugin = backend.Plugin()
        status = await pump(plugin.capture_status)
        self.assertTrue(status["ok"], status)
        set_value("GAMESCOPE_FOCUSED_WINDOW", window)
        set_value("GAMESCOPE_FOCUSED_APP", 769)
        self.assertEqual((await pump(plugin.capture_item))["code"], "focus")
        self.assertEqual(events, [])
        set_value("GAMESCOPE_FOCUSED_APP", capture.POE2)
        copied = await pump(plugin.capture_item)
        self.assertEqual(copied.get("text"), ITEM, copied)
        self.assertEqual(events, ["copy"])
        self.assertEqual((await pump(plugin.clipboard_item)).get("text"), ITEM)
        copying = False
        stale = await pump(plugin.capture_item)
        self.assertEqual(stale["code"], "stale", stale)
        self.assertNotIn("text", stale)
        self.assertEqual(events, ["copy", "copy"])
        keys = (C.c_ubyte * 32)()
        libs.x.XQueryKeymap(d, keys)
        for sym in (0xFFE3, 0x63):
            key = libs.x.XKeysymToKeycode(d, sym)
            self.assertFalse(keys[key // 8] & (1 << (key % 8)))
        app.clipboard_clear()
        app.clipboard_append("unrelated private clipboard")
        self.assertNotIn("text", await pump(plugin.clipboard_item))
        await plugin._unload()


if __name__ == "__main__":
    unittest.main()
