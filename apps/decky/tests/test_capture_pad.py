"""Steam Deck packet fixtures. Do not open a real controller in tests."""

import asyncio
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py_modules"))
import chapoe_pad as pad

loader = importlib.util.spec_from_file_location("chapoe_fixture_main", ROOT / "main.py")
backend = importlib.util.module_from_spec(loader)
loader.loader.exec_module(backend)


def packet(offset=8, flags=0):
    data = bytearray(64)
    data[:4] = b"\x01\x00\x09\x38"
    data[offset] = flags
    return bytes(data)


class PadTests(unittest.TestCase):
    def test_only_controller_descriptor(self):
        with tempfile.TemporaryDirectory() as work:
            for index, desc in enumerate(("05 01 09 02", "05 01 09 06",
                                          "06 ff ff 09 01 a1 01 09 02 09 03 15 00 26 ff 00 75 08 95 40 81 02 09 06")):
                device = Path(work) / ("hidraw" + str(index)) / "device"
                device.mkdir(parents=True)
                (device / "uevent").write_text("HID_ID=0003:000028DE:00001205\n")
                (device / "report_descriptor").write_bytes(bytes.fromhex(desc))
                (device.parent / "dev").write_text(f"241:{index}\n")
            self.assertEqual(list(pad.candidates(Path(work))), [("/dev/hidraw2", os.makedev(241, 2))])
            (device / "uevent").write_text("HID_ID=0003:000028DE:00001201\n")
            self.assertEqual(list(pad.candidates(Path(work))), [])

    def test_only_five_buttons_and_valid_deck_reports(self):
        for name, byte, mask in (("l4", 13, 2), ("r4", 13, 4), ("l5", 9, 128),
                                 ("r5", 10, 1), ("b", 8, 32)):
            state = pad.buttons(packet(byte, mask))
            self.assertEqual(set(state), {"r4", "l4", "r5", "l5", "b"})
            self.assertEqual([k for k, v in state.items() if v], [name])
        self.assertIsNone(pad.buttons(packet(2, 1)))
        self.assertIsNone(pad.buttons(packet()[:20]))
        self.assertFalse(any(pad.buttons(packet(8, 128)).values()))


class ReaderTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_controller_without_game(self):
        plugin = backend.Plugin()
        with patch.object(backend, "_request", return_value={"ok": False}) as rpc, \
             patch.object(pad, "open_controller") as device:
            self.assertFalse(await plugin.start_pad())
            rpc.assert_awaited_once_with("running")
            device.assert_not_called()
        await plugin._unload()

    async def test_only_changes_and_cleanup(self):
        source, writer = os.pipe()
        os.set_blocking(source, False)
        self.addCleanup(os.close, writer)
        events = asyncio.Queue()
        reader = pad.Pad()
        self.addAsyncCleanup(reader.stop)
        os.write(writer, packet())
        with patch.object(pad, "open_controller", return_value=source) as device:
            self.assertTrue(await reader.start(events.put))
            self.assertTrue(await reader.start(events.put))
            device.assert_called_once()
            os.write(writer, packet(8, 128) + packet(13, 4) + packet(13, 4) + packet())
            self.assertTrue((await asyncio.wait_for(events.get(), 1))["r4"])
            self.assertFalse((await asyncio.wait_for(events.get(), 1))["r4"])
            await reader.stop()
            self.assertTrue(events.empty())
            self.assertFalse(reader.active)
            with self.assertRaises(OSError):
                os.fstat(source)


if __name__ == "__main__":
    unittest.main()
