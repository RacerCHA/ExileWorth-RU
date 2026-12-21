"""CHApoe Overlay. Decky Loader backend, API v1, no root flag."""

import asyncio
import json
import os
from pathlib import Path
import sys

from chapoe_hud import Hud
from chapoe_pad import Pad


_CAPTURE = Path(__file__).resolve().parent / "py_modules" / "chapoe_capture.py"
_PYTHON = "/usr/bin/python3"


def _failure(code, message):
    return {"ok": False, "code": code, "message": message}


async def _request(mode):
    # A short-lived process isolates Xlib's fatal I/O errors on game shutdown.
    # Decky itself is frozen. Use SteamOS Python, not sys.executable (PluginLoader)
    # or the loader's bundled libpython/LD_LIBRARY_PATH.
    if mode not in ("capture", "clipboard", "status", "running"):
        return _failure("mode", "Неизвестный режим.")
    if sys.platform != "linux" or not os.access(_PYTHON, os.X_OK):
        return _failure("platform", "Нужны SteamOS и Python 3. Вставьте описание вручную.")
    if os.geteuid() == 0:
        return _failure("user", "Запустите плагин от пользователя Steam без флага root.")
    env = {k: os.environ[k] for k in ("HOME", "DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY",
                                     "XDG_RUNTIME_DIR") if k in os.environ}
    env["LANG"] = "C.UTF-8"
    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            _PYTHON, "-I", "-S", "-B", str(_CAPTURE), mode,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, env=env,
        )
        output, _ = await asyncio.wait_for(proc.communicate(), timeout=3.0)
        if proc.returncode == 0 and len(output) <= 65536:
            result = json.loads(output)
            if isinstance(result, dict) and isinstance(result.get("ok"), bool):
                return result
    except asyncio.TimeoutError:
        return _failure("timeout", "Время ожидания истекло. Попробуйте ручной импорт.")
    except (OSError, ValueError):
        pass
    finally:
        if proc and proc.returncode is None:
            try:
                proc.terminate()
            except ProcessLookupError:
                pass
            await proc.wait()
    return _failure("unavailable", "Не удалось связаться с XWayland. Вставьте описание вручную.")


class Plugin:
    def __init__(self):
        self._hud = Hud()
        self._pad = Pad()
        self._lock = asyncio.Lock()
        self._busy = False

    async def _main(self):
        pass

    async def _unload(self):
        await self.stop_pad()
        await self._hud.hide()

    async def _uninstall(self):
        await self._unload()

    async def start_pad(self) -> bool:
        async with self._lock:
            if not (await _request("running"))["ok"]:
                await self._pad.stop()
                return False
            import decky

            async def emit(state):
                await decky.emit("chapoe_pad", state)

            return await self._pad.start(emit)

    async def stop_pad(self):
        async with self._lock:
            await self._pad.stop()

    async def capture_status(self):
        return await _request("status")

    async def capture_item(self):
        # Don't queue rapid presses: a delayed Ctrl+C could target another item.
        if self._busy:
            return _failure("busy", "Уже копируем предмет.")
        self._busy = True
        try:
            return await _request("capture")
        finally:
            self._busy = False

    async def clipboard_item(self):
        return await _request("clipboard")

    async def show_hud(self, data: dict) -> bool:
        return await self._hud.show(data)

    async def hide_hud(self):
        await self._hud.hide()
