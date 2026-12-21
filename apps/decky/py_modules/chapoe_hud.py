"""Non-interactive price and craft panels for SteamOS Gaming Mode.

Cairo/Xlib live in a short-lived child. An X11 connection error must not kill
Decky's RPC process. The child owns no keyboard or mouse input and exits on EOF.
"""

import asyncio
import base64
import ctypes as C
import json
import os
import re
import sys
from pathlib import Path


def _clean(value):
    """Bound the wire format, including on malformed RPC calls."""
    def short(text, limit=128):
        return " ".join(str(text or "").replace("\0", "").split())[:limit]

    if not isinstance(value, dict):
        raise ValueError("Invalid HUD")
    def icon(key):
        return key if isinstance(key, str) and re.fullmatch("[a-z0-9-]{1,64}", key) else ""

    craft = value.get("tab") == "craft"

    def rows(name, limit):
        raw = value.get(name)
        return [
            [short(row.get("label")), short(row.get("value")), icon(row.get("icon")),
             not craft and row.get("factor") is True, row.get("iconLeft") is True]
            for row in (raw[:limit] if isinstance(raw, list) else []) if isinstance(row, dict)
        ]

    fields = ("title", "price", "badge", "subtitle", "footer", "amount", "unit", "offerLabel")
    panel = {key: short(value.get(key)) for key in fields}
    panel["message"] = short(value.get("message"), 180 if craft else 128)
    panel["tab"] = value.get("tab") if value.get("tab") in ("price", "craft") else ""
    key, verdict = value.get("tabBind"), value.get("verdict")
    panel["tabBind"] = key if key in ("L4", "L5", "R4", "R5") else ""
    panel["verdict"] = verdict if craft and verdict in ("go", "risk", "stop", "unknown") else ""
    panel["itemIcon"] = icon(value.get("itemIcon"))
    panel["priceIcon"] = icon(value.get("priceIcon"))
    panel["rows"] = sorted(rows("rows", 6), key=lambda row: row[3])
    panel["offers"] = [] if craft else rows("offers", 3)
    panel["more"] = not craft and isinstance(value.get("offers"), list) and len(value["offers"]) > 3
    score = value.get("score")
    panel["score"] = score if not craft and type(score) is int and 0 <= score <= 100 else None
    panel["left"] = value.get("left") is True
    panel["warning"] = value.get("warning") is True
    return panel


class Hud:
    def __init__(self, display=":0", icons=None):
        self._icons = icons
        self._loading = None
        self._display = display
        self._lock = asyncio.Lock()
        self._child = None

    async def show(self, data):
        async with self._lock:
            try:
                panel = _clean(data)
                child = self._child
                if child is None or child.returncode is not None:
                    # Decky itself can be frozen using PyInstaller. Do not pass
                    # its shared-library paths or invoke the loader as Python.
                    env = {k: os.environ[k] for k in (
                        "HOME", "LANG", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME",
                        "XDG_CACHE_HOME", "XDG_DATA_DIRS",
                    ) if k in os.environ}
                    env["DISPLAY"] = self._display
                    env["LANG"] = "C.UTF-8"
                    child = await asyncio.create_subprocess_exec(
                        "/usr/bin/python3", "-I", "-S", str(Path(__file__).resolve()),
                        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.DEVNULL, env=env,
                    )
                    self._child = child
                if self._loading:
                    self._loading.cancel()
                    self._loading = None
                keys = [panel["itemIcon"], panel["priceIcon"]] + [
                    row[2] for row in panel["rows"] + panel["offers"]
                ]
                keys = list(dict.fromkeys(filter(bool, keys)))
                # Only this backend supplies PNG bytes. Ignore any caller-supplied art.
                panel["images"] = {key: self._icons.cached(key) for key in keys} if self._icons else {}
                if await self._send(child, panel):
                    if self._icons and any(not png for png in panel["images"].values()):
                        self._loading = asyncio.create_task(self._fill(child, panel))
                    return True
            except (OSError, ValueError, RuntimeError, asyncio.TimeoutError):
                pass
            await self._stop()
            return False

    @staticmethod
    async def _send(child, panel):
        child.stdin.write(json.dumps(panel, ensure_ascii=False).encode() + b"\n")
        await asyncio.wait_for(child.stdin.drain(), 2)
        return await asyncio.wait_for(child.stdout.readline(), 3) == b"ok\n"

    async def _fill(self, child, panel):
        # The first frame always arrives immediately. Repaint only the active
        # child as images arrive, never reopen a closed or superseded result.
        images = panel["images"]
        tasks = {asyncio.create_task(self._icons.get(key)): key
                 for key, value in images.items() if not value}
        try:
            while tasks:
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                changed = False
                for task in done:
                    key = tasks.pop(task)
                    if png := task.result():
                        images[key] = png
                        changed = True
                if changed:
                    async with self._lock:
                        if child is not self._child or self._loading is not asyncio.current_task():
                            return
                        if not await self._send(child, panel):
                            return
        except (OSError, ValueError, RuntimeError, asyncio.TimeoutError):
            pass
        finally:
            for task in tasks:
                task.cancel()

    async def hide(self):
        async with self._lock:
            await self._stop()

    async def _stop(self):
        if self._loading:
            self._loading.cancel()
            self._loading = None
        child, self._child = self._child, None
        if child is None:
            return
        child.stdin.close()
        try:
            await asyncio.wait_for(child.wait(), 0.4)
        except asyncio.TimeoutError:
            try:
                child.kill()
            except ProcessLookupError:
                pass
            await child.wait()


P, I, U, L, D, S = C.c_void_p, C.c_int, C.c_uint, C.c_ulong, C.c_double, C.c_char_p


def _func(lib, name, result, *args):
    method = getattr(lib, name)
    method.argtypes, method.restype = args, result
    return method


class _Visual(C.Structure):
    _fields_ = [
        ("visual", P), ("id", L), ("screen", I), ("depth", I), ("kind", I),
        ("red", L), ("green", L), ("blue", L), ("size", I), ("bits", I),
    ]


class _Attributes(C.Structure):
    _fields_ = [
        ("bg_pixmap", L), ("bg", L), ("border_pixmap", L), ("border", L),
        ("gravity", I), ("window_gravity", I), ("backing", I), ("planes", L),
        ("pixel", L), ("save_under", I), ("events", C.c_long), ("no_events", C.c_long),
        ("override", I), ("colormap", L), ("cursor", L),
    ]


class _Screen:
    def __init__(self):
        x11, ext = C.CDLL("libX11.so.6"), C.CDLL("libXext.so.6")
        self.lib = C.CDLL("libcairo.so.2")
        display = _func(x11, "XOpenDisplay", P, S)(None)
        if not display:
            raise OSError("No X11 display")
        self.display = display
        self.x11 = x11
        screen = _func(x11, "XDefaultScreen", I, P)(display)
        root = _func(x11, "XRootWindow", L, P, I)(display, screen)
        self.width = _func(x11, "XDisplayWidth", I, P, I)(display, screen)
        self.height = _func(x11, "XDisplayHeight", I, P, I)(display, screen)
        visual = _Visual()
        if not _func(x11, "XMatchVisualInfo", I, P, I, I, I, P)(
            display, screen, 32, 4, C.byref(visual)
        ):
            raise OSError("No ARGB visual")
        cmap = _func(x11, "XCreateColormap", L, P, L, P, I)(
            display, root, visual.visual, 0
        )
        attrs = _Attributes(colormap=cmap, override=1)
        # Background, border, override_redirect and colormap. No decorations.
        mask = (1 << 1) | (1 << 3) | (1 << 9) | (1 << 13)
        window = _func(x11, "XCreateWindow", L, P, L, I, I, U, U, U, I, U, P, L, P)(
            display, root, 0, 0, self.width, self.height, 0, 32, 1, visual.visual,
            mask, C.byref(attrs),
        )
        _func(x11, "XStoreName", I, P, L, S)(display, window, b"CHApoe Overlay")
        atom = _func(x11, "XInternAtom", L, P, S, I)(display, b"GAMESCOPE_EXTERNAL_OVERLAY", 0)
        _func(x11, "XChangeProperty", I, P, L, L, L, I, I, P, I)(
            display, window, atom, 6, 32, 0, C.byref(L(1)), 1
        )
        # Require SHAPE 1.1. Without an empty input region a full-screen window
        # would intercept the game's touchpad and mouse events.
        major, minor = I(), I()
        if (not _func(ext, "XShapeQueryVersion", I, P, P, P)(display, C.byref(major), C.byref(minor))
                or (major.value, minor.value) < (1, 1)):
            raise OSError("No X11 input regions")
        _func(ext, "XShapeCombineRectangles", None, P, L, I, I, I, P, I, I, I)(
            display, window, 2, 0, 0, None, 0, 0, 0
        )
        self.surface = _func(self.lib, "cairo_xlib_surface_create", P, P, L, P, I, I)(
            display, window, visual.visual, self.width, self.height
        )
        _func(x11, "XMapWindow", I, P, L)(display, window)
        self.sync = _func(x11, "XSync", I, P, I)
        self.panel = _Panel(self.lib)

    def update(self, data):
        self.panel.icons = {key: base64.b64decode(value, validate=True)
                            for key, value in data.pop("images", {}).items() if value}
        self.panel.paint(self.surface, self.width, self.height, data)
        self.sync(self.display, 0)


_ReadPNG = C.CFUNCTYPE(I, P, P, U)


class _Panel:
    """Same drawing path for the real X11 surface and an offscreen smoke test."""
    def __init__(self, cairo):
        signatures = {
            "save": (None, P), "restore": (None, P),
            "image_surface_create_from_png_stream": (P, _ReadPNG, P),
            "image_surface_get_width": (I, P), "image_surface_get_height": (I, P),
            "set_source_surface": (None, P, P, D, D),
            "surface_status": (I, P), "surface_destroy": (None, P),
            "create": (P, P), "destroy": (None, P), "surface_flush": (None, P),
            "set_operator": (None, P, I), "paint": (None, P),
            "set_source_rgba": (None, P, D, D, D, D), "fill": (None, P),
            "arc": (None, P, D, D, D, D, D), "close_path": (None, P), "new_path": (None, P),
            "move_to": (None, P, D, D), "translate": (None, P, D, D),
            "scale": (None, P, D, D), "select_font_face": (None, P, S, I, I),
            "set_font_size": (None, P, D), "text_extents": (None, P, S, P),
            "show_text": (None, P, S), "status": (I, P),
        }
        self.c = {key: _func(cairo, "cairo_" + key, *spec) for key, spec in signatures.items()}

        self.icons = {}

    def _icon(self, ctx, key, x, y, size):
        png = self.icons.get(key)
        if not png:
            return 0
        offset = 0

        @_ReadPNG
        def read(_, target, length):
            nonlocal offset
            end = offset + length
            if end > len(png):
                return 10  # CAIRO_STATUS_READ_ERROR
            C.memmove(target, png[offset:end], length)
            offset = end
            return 0

        c = self.c
        icon = c["image_surface_create_from_png_stream"](read, None)
        try:
            if c["surface_status"](icon):
                return 0
            c["save"](ctx)
            width, height = c["image_surface_get_width"](icon), c["image_surface_get_height"](icon)
            scale = size / max(width, height)
            c["translate"](ctx, x + (size - width * scale) / 2, y + (size - height * scale) / 2)
            c["scale"](ctx, scale, scale)
            c["set_source_surface"](ctx, icon, 0, 0)
            c["paint"](ctx)
            c["restore"](ctx)
            return size + 5
        finally:
            c["surface_destroy"](icon)

    def paint(self, surface, width, height, data):
        ctx = self.c["create"](surface)
        try:
            self._draw(ctx, width, height, data)
            if self.c["status"](ctx):
                raise OSError("Cairo drawing error")
        finally:
            self.c["destroy"](ctx)
        self.c["surface_flush"](surface)

    def _draw(self, ctx, width, height, data):
        c = self.c
        c["set_operator"](ctx, 0)
        c["paint"](ctx)
        c["set_operator"](ctx, 2)
        score, rows = data["score"], data["rows"]
        offers = data["offers"]
        craft = data["tab"] == "craft"
        card_w = 398
        zoom = min(height / 760, width / 1080)
        c["scale"](ctx, zoom, zoom)

        def ink(color, alpha=1):
            c["set_source_rgba"](ctx, ((color >> 16) & 255) / 255,
                                 ((color >> 8) & 255) / 255, (color & 255) / 255, alpha)

        def rect(x0, y0, w, h, r, color, alpha=1):
            c["new_path"](ctx)
            ink(color, alpha)
            for i, (cx, cy) in enumerate(((x0 + w - r, y0 + r), (x0 + w - r, y0 + h - r),
                                          (x0 + r, y0 + h - r), (x0 + r, y0 + r))):
                c["arc"](ctx, cx, cy, r, (i - 1) * 1.570796327, i * 1.570796327)
            c["close_path"](ctx)
            c["fill"](ctx)

        def font(size, bold):
            c["select_font_face"](ctx, b"DejaVu Sans", 0, int(bold))
            c["set_font_size"](ctx, size)

        extents = (D * 6)()

        def extent(s):
            c["text_extents"](ctx, s.encode(), extents)
            return extents[4]

        def wrap(value, limit):
            if not value:
                return []
            if limit == 1:
                return [value]
            font(14, False)
            lines = [""]
            for word in value.split():
                candidate = (lines[-1] + " " + word).lstrip()
                if lines[-1] and len(lines) < limit and extent(candidate) > 360:
                    lines.append(word)
                else:
                    lines[-1] = candidate
            return lines

        def text(value, x0, base, size, color, space, bold=False, right=False):
            ink(color)
            font(size, bold)
            if extent(value) > space:
                lo, hi = 0, len(value)
                while lo < hi:
                    mid = (lo + hi + 1) // 2
                    if extent(value[:mid] + "…") <= space:
                        lo = mid
                    else:
                        hi = mid - 1
                value = value[:lo] + "…"
            used = extent(value)
            c["move_to"](ctx, x0 - (used if right else 0), base)
            c["show_text"](ctx, value.encode())
            return used

        white, blue, dim, muted = 0xF5FAFF, 0x78C7FF, 0xB7C7DC, 0x90A9C6
        accent = 0xFFCA7D if data["warning"] else blue
        if craft:
            accent = {"go": 0x81E9C2, "risk": 0xFFCA7D, "unknown": 0xFFCA7D,
                      "stop": 0xFFAAA2}.get(data["verdict"], accent)
        subtitle = wrap(data["subtitle"], 2 if craft else 1)
        message = wrap(data["message"], 6 if craft else 1)
        step = craft and data["unit"]
        tabs = 44 if data["tab"] else 0
        card_h = 104 + tabs + 19 * len(subtitle) + (72 if step else 0) + 36
        card_h += 29 * len(rows) + (52 if score is not None else 0)
        if any(row[3] for row in rows):
            card_h += 30
        if offers:
            card_h += 34 + 29 * len(offers)
        if message:
            card_h += 11 + 19 * len(message)
        x = 20 if data["left"] else width / zoom - card_w - 20
        # The tab strip stays put when a shorter result arrives or the user
        # switches views. Leave room below for the longest price panel.
        top = (height / zoom - max(card_h, 620 if tabs else 0)) / 2
        c["translate"](ctx, x, top)
        end = card_w - 19
        rect(0, 0, card_w, card_h, 18, 0x477699, 0.85)
        rect(1, 1, card_w - 2, card_h - 2, 17, 0x091627, 0.98)
        rect(18, 16, 5, 15, 2, blue)
        text("CHApoe", 30, 29, 15, blue, 95, True)
        text(data["badge"], end, 29, 13, blue if craft else accent, 246, True, True)
        if tabs:
            rect(18, 40, 178, 32, 9, 0x1A314C)
            rect(107 if craft else 18, 40, 89, 32, 9, blue)
            text("Цена", 40, 61, 15, dim if craft else 0x091627, 62, True)
            text("Крафт", 124, 61, 15, 0x091627 if craft else dim, 66, True)
            if data["tabBind"]:
                rect(216, 43, 36, 26, 6, 0xD5EAFF)
                text(data["tabBind"], 223, 61, 15, 0x091627, 27, True)
                text("Сменить вкладку", end, 61, 13, dim, 122, False, True)
            else:
                text("Через Decky", end, 61, 14, dim, 163, False, True)
        indent = self._icon(ctx, data["itemIcon"], 18, 37 + tabs, 27)
        text(data["title"], 18 + indent, 59 + tabs, 20, white, 360 - indent, True)
        if not craft and data["amount"] and data["unit"]:
            amount = data["amount"]
            start = 25 + text(amount, 18, 92 + tabs, 24 if len(amount) <= 8 else 18, accent, 172, True)
            start += self._icon(ctx, data["priceIcon"], start, 69 + tabs, 28)
            text(data["unit"], start, 90 + tabs, 15, accent, end - start, True)
        else:
            text(data["price"], 18, 92 + tabs, 24 if craft else 26, accent, 360, True)
        y = 104 + tabs
        for value in subtitle:
            text(value, 19, y + 11, 14, dim, 360)
            y += 19
        if step:
            rect(18, y + 2, 362, 61, 9, 0x173654)
            indent = self._icon(ctx, data["priceIcon"], 28, y + 13, 39)
            label = "В расчёте" if data["verdict"] == "unknown" else "Следующий шаг"
            text(label + " · 1 шт.", 30 + indent, y + 24, 14, blue, 340 - indent)
            text(step, 30 + indent, y + 48, 17, white, 340 - indent, True)
            y += 72
        if score is not None:
            text("Ценность предмета", 19, y + 20, 15, white, 260, True)
            text(str(score) + "%", end, y + 20, 17, blue, 86, True, True)
            rect(19, y + 30, 360, 6, 3, 0x293F59)
            if score:
                rect(19, y + 30, max(6, 3.6 * score), 6, 3, 0x399CF6)
            y += 52
        def line(row, y0):
            label, amount, icon, _, left = row
            indent = self._icon(ctx, icon, 18, y0 + 1, 21) if left else 0
            tail = 25 if icon in self.icons and not left else 0
            used = text(amount, end, y0 + 18, 14, white, 290 - tail, True, True)
            if tail:
                self._icon(ctx, icon, end - used - tail, y0 + 1, 21)
            text(label, 19 + indent, y0 + 18, 14, dim, 350 - used - tail - indent)

        factors = False
        for row in rows:
            if row[3] and not factors:
                text("Вклад в ценность", 19, y + 18, 14, blue, 360, True)
                factors = True
                y += 30
            line(row, y)
            y += 29
        if offers:
            rect(17, y, 364, 2, 1, 0x293F59)
            text(data["offerLabel"], 19, y + 23, 14, blue, 245 if data["more"] else 360, True)
            if data["more"]:
                text("Ещё в Decky", end, y + 23, 13, muted, 105, False, True)
            y += 34
            for row in offers:
                line(row, y)
                y += 29
        if message and craft:
            rect(17, y + 3, 364, 2, 1, 0x293F59)
        for value in message:
            text(value, 19, y + (24 if craft else 19), 14, dim if craft else accent, 360)
            y += 19
        text(data["footer"], 19, card_h - 13, 13, muted, 360)


def _render():
    screen = _Screen()
    for line in sys.stdin.buffer:
        screen.update(json.loads(line))
        print("ok", flush=True)


if __name__ == "__main__":
    _render()
