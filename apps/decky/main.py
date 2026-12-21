"""CHApoe Overlay. Decky Loader backend, API v1, no root flag."""

import asyncio
import json
import os
from pathlib import Path
import sys

from chapoe_hud import Hud
from chapoe_icons import IconStore
from chapoe_pad import Pad


_CAPTURE = Path(__file__).resolve().parent / "py_modules" / "chapoe_capture.py"
_UPDATE = _CAPTURE.with_name("chapoe_update.py")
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
    result = await _child(_CAPTURE, mode, 3.0)
    if result and isinstance(result.get("ok"), bool):
        return result
    return _failure("unavailable", "Не удалось связаться с XWayland. Вставьте описание вручную.")


async def _child(helper, mode, timeout):
    env = {k: os.environ[k] for k in ("HOME", "DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY",
                                     "XDG_RUNTIME_DIR") if k in os.environ}
    env["LANG"] = "C.UTF-8"
    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            _PYTHON, "-I", "-S", "-B", str(helper), mode,
            stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, env=env,
        )
        output, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        if proc.returncode == 0 and len(output) <= 65536:
            result = json.loads(output)
            if isinstance(result, dict):
                return result
    except asyncio.TimeoutError:
        if helper == _CAPTURE:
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
    return None


class Plugin:
    def __init__(self):
        self._icons = IconStore()
        self._hud = Hud(icons=self._icons)
        self._pad = Pad()
        self._lock = asyncio.Lock()
        self._busy = False
        self._updating = False

    async def plugin_update(self, download: bool):
        if self._updating:
            return {"status": "error", "message": "Дождитесь завершения проверки."}
        if type(download) is not bool or os.geteuid() == 0:
            return {"status": "error", "message": "Проверка обновлений недоступна."}
        self._updating = True
        try:
            result = await _child(_UPDATE, "download" if download else "check", 35 if download else 15)
            if result and result.get("status") in ("error", "current", "available", "ready"):
                return result
            return {"status": "error", "message": "Не удалось проверить версию. Повторите позже."}
        finally:
            self._updating = False

    async def _main(self):
        pass

    async def _unload(self):
        await self.stop_pad()
        await self._hud.hide()
        self._icons.close()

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

    async def item_icon(self, key: str):
        return await self._icons.get(key)

    async def show_hud(self, data: dict) -> bool:
        return await self._hud.show(data)

    async def hide_hud(self):
        await self._hud.hide()
