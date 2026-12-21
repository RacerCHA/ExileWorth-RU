"""Read-only back grips and B on the Steam Deck's built-in gamepad.

Button offsets follow Linux drivers/hid/hid-steam.c (ID_CONTROLLER_DECK_STATE).
The Deck's USB mouse and keyboard share the same vendor/product ID. Require the
vendor-defined 64-byte gamepad collection *before* opening any hidraw node.
"""

import asyncio
import os
from pathlib import Path
import re
import stat


_ID = "HID_ID=0003:000028DE:00001205"
_CONTROLLER = bytes.fromhex("06 ff ff 09 01 a1 01 09 02 09 03 15 00 26 ff 00 75 08 95 40 81 02")


def candidates(root=Path("/sys/class/hidraw")):
    for node in sorted(root.glob("hidraw*")):
        if not re.fullmatch("hidraw[0-9]+", node.name):
            continue
        try:
            device = node / "device"
            if _ID not in (device / "uevent").read_text().upper().splitlines():
                continue
            if not (device / "report_descriptor").read_bytes().startswith(_CONTROLLER):
                continue
            major, minor = map(int, (node / "dev").read_text().split(":"))
            yield "/dev/" + node.name, os.makedev(major, minor)
        except (OSError, ValueError):
            continue


def open_controller():
    if os.geteuid() == 0:
        return None
    for path, number in candidates():
        fd = None
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
            info = os.fstat(fd)
            if stat.S_ISCHR(info.st_mode) and info.st_rdev == number:
                return fd
        except OSError:
            pass
        if fd is not None:
            os.close(fd)
    return None


def buttons(report):
    if len(report) != 64 or report[2] != 9:
        return None
    return {"r4": bool(report[13] & 4), "l4": bool(report[13] & 2),
            "r5": bool(report[10] & 1), "l5": bool(report[9] & 128),
            "b": bool(report[8] & 32)}


class Pad:
    def __init__(self):
        self._task = None
        self._lease = None

    def _renew(self):
        # The frontend refreshes while PoE 2 is running. Stop on its own if
        # the game/Steam UI crashes before sending the normal stop event.
        if self._lease:
            self._lease.cancel()
        self._lease = asyncio.get_running_loop().call_later(60, self._task.cancel)

    @property
    def active(self):
        return self._task is not None and not self._task.done()

    async def start(self, emit):
        if self.active:
            self._renew()
            return True
        fd = open_controller()
        if fd is None:
            return False
        ready = asyncio.get_running_loop().create_future()
        self._task = asyncio.create_task(self._listen(fd, emit, ready))
        self._renew()
        try:
            return await asyncio.wait_for(ready, .7)
        except asyncio.TimeoutError:
            await self.stop()
            return False

    async def stop(self):
        if self._lease:
            self._lease.cancel()
            self._lease = None
        if self._task:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            self._task = None

    @staticmethod
    async def _listen(fd, emit, ready):
        loop = asyncio.get_running_loop()
        changed = asyncio.Event()
        try:
            loop.add_reader(fd, changed.set)
            previous = None
            while True:
                await changed.wait()
                changed.clear()
                for _ in range(32):
                    try:
                        packet = os.read(fd, 64)
                    except BlockingIOError:
                        break
                    if not packet:
                        return
                    state = buttons(packet)
                    if state is None or state == previous:
                        continue
                    # A trigger held while launching the game is not a new press.
                    if previous is not None:
                        await emit(state)
                    elif not ready.done():
                        ready.set_result(True)
                    previous = state
        except (OSError, RuntimeError):
            pass
        finally:
            loop.remove_reader(fd)
            os.close(fd)
            if not ready.done():
                ready.set_result(False)
