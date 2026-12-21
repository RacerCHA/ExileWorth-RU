"""Read one explicitly requested PoE 2 description in Gamescope.

Runs in a short-lived, unprivileged process. X11 is used on the game XWayland
server, not necessarily on Steam's server. No clipboard monitor or permanent
input hooks. No file, network, process memory, or arbitrary keystroke RPC.
"""

import ctypes as C
from contextlib import ExitStack
import json
import os
import re
import select
import subprocess
import sys
import time

POE2 = 2694490
MAX_BYTES = 32768
SELECTION_NOTIFY = 31
# X11 uses unsigned long on the client for XIDs, atoms and property format 32.
UL, INT, UINT, PTR = C.c_ulong, C.c_int, C.c_uint, C.c_void_p
EVENT = UL * 24  # XEvent union
DISPLAY = re.compile(r":([0-9]{1,3})(?:\.0)?\Z")


class Selection(C.Structure):
    _fields_ = [
        ("type", INT), ("serial", UL), ("send_event", INT), ("display", PTR),
        ("requestor", UL), ("selection", UL), ("target", UL), ("property", UL),
        ("time", UL),
    ]


class OwnerChange(C.Structure):
    _fields_ = [
        ("type", INT), ("serial", UL), ("send_event", INT), ("display", PTR),
        ("window", UL), ("subtype", INT), ("owner", UL), ("selection", UL),
        ("timestamp", UL), ("selection_timestamp", UL),
    ]


def failure(code, message):
    return {"ok": False, "code": code, "message": message}


def item_result(raw, source):
    """Only propagate complete item descriptions. Never echo other clipboard text."""
    invalid = failure("item", "В буфере нет описания предмета на русском или английском.")
    if not raw or len(raw) > MAX_BYTES or b"\0" in raw:
        return invalid
    try:
        text = raw.decode("utf-8-sig").strip().replace("\r\n", "\n").replace("\r", "\n")
    except UnicodeError:
        return invalid
    lines = text.split("\n")
    first = int(bool(re.fullmatch(r"(?:Item Class|Класс предмета|Класс предметов):\s*\S.*", lines[0])))
    if len(lines) < first + 3 or not re.fullmatch(r"(?:Rarity|Редкость):\s*\S.*", lines[first]):
        return invalid
    if not lines[first + 1].strip() or not any(re.fullmatch("-{6,}", s) for s in lines[first + 2:first + 5]):
        return invalid
    return {"ok": True, "code": "item", "message": "Предмет скопирован.", "source": source, "text": text}


def display_name(value):
    # Gamescope sets the display string as a CARDINAL array (format 32).
    # Decode just the string, never interpret or export trailing words.
    if isinstance(value, tuple):
        packed = b"".join((v & 0xFFFFFFFF).to_bytes(4, sys.byteorder) for v in value[:2])
        value = packed.partition(b"\0")[0]
    if isinstance(value, bytes):
        value = value.partition(b"\0")[0].decode("ascii", "replace")
    match = DISPLAY.fullmatch(value or "")
    return ":" + match.group(1) if match else None


def bind(lib, name, result, *args):
    f = getattr(lib, name)
    f.restype, f.argtypes = result, args
    return f


class Libraries:
    def __init__(self):
        x = self.x = C.CDLL("libX11.so.6")
        bind(x, "XOpenDisplay", PTR, C.c_char_p)
        bind(x, "XCloseDisplay", INT, PTR)
        bind(x, "XDefaultRootWindow", UL, PTR)
        bind(x, "XInternAtom", UL, PTR, C.c_char_p, INT)
        bind(x, "XGetInputFocus", INT, PTR, PTR, PTR)
        bind(x, "XGetWindowProperty", INT, PTR, UL, UL, C.c_long, C.c_long, INT,
             UL, PTR, PTR, PTR, PTR, PTR)
        bind(x, "XFree", INT, PTR)
        bind(x, "XCreateSimpleWindow", UL, PTR, UL, INT, INT, UINT, UINT, UINT, UL, UL)
        bind(x, "XGetSelectionOwner", UL, PTR, UL)
        bind(x, "XConvertSelection", INT, PTR, UL, UL, UL, UL, UL)
        bind(x, "XKeysymToKeycode", C.c_ubyte, PTR, UL)
        bind(x, "XQueryKeymap", INT, PTR, PTR)
        bind(x, "XSync", INT, PTR, INT)
        bind(x, "XFlush", INT, PTR)
        bind(x, "XPending", INT, PTR)
        bind(x, "XNextEvent", INT, PTR, PTR)
        bind(x, "XConnectionNumber", INT, PTR)

    def input_extensions(self, display):
        test = C.CDLL("libXtst.so.6")
        fixes = C.CDLL("libXfixes.so.3")
        query = bind(test, "XTestQueryExtension", INT, PTR, PTR, PTR, PTR, PTR)
        extra = bind(fixes, "XFixesQueryExtension", INT, PTR, PTR, PTR)
        base, err, major, minor = INT(), INT(), INT(), INT()
        if not query(display, C.byref(base), C.byref(err), C.byref(major), C.byref(minor)):
            return None
        if not extra(display, C.byref(base), C.byref(err)):
            return None
        self.key = bind(test, "XTestFakeKeyEvent", INT, PTR, UINT, INT, UL)
        self.watch = bind(fixes, "XFixesSelectSelectionInput", None, PTR, UL, UL, UL)
        return base.value


class Screen:
    def __init__(self, libs, display, name):
        self.libs, self.x, self.d, self.name = libs, libs.x, display, name
        self.root = self.x.XDefaultRootWindow(display)
        self.atoms = {}
        self.window = None  # create only for a clipboard action

    def atom(self, name):
        if name not in self.atoms:
            self.atoms[name] = self.x.XInternAtom(self.d, name.encode("ascii"), 0)
        return self.atoms[name]

    def prop(self, window, name, limit=256):
        kind, fmt, count, after, data = UL(), INT(), UL(), UL(), PTR()
        code = self.x.XGetWindowProperty(
            self.d, window, self.atom(name), 0, (limit + 3) // 4, 0, 0, C.byref(kind),
            C.byref(fmt), C.byref(count), C.byref(after), C.byref(data),
        )
        try:
            if code or not data.value or not count.value or after.value:
                return None
            if fmt.value == 8 and count.value <= limit:
                return C.string_at(data, count.value)
            if fmt.value == 32 and count.value <= limit // 4:
                return tuple(C.cast(data, C.POINTER(UL))[:count.value])
            return None
        finally:
            if data.value:
                self.x.XFree(data)

    def number(self, name, window=None):
        value = self.prop(window or self.root, name)
        return value[0] if isinstance(value, tuple) and len(value) == 1 else None

    def focus(self):
        focus, revert = UL(), INT()
        self.x.XGetInputFocus(self.d, C.byref(focus), C.byref(revert))
        return focus.value

    def reader(self):
        if self.window is None:
            self.window = self.x.XCreateSimpleWindow(self.d, self.root, 0, 0, 1, 1, 0, 0, 0)
        return self.window

    def events(self, until):
        event = EVENT()
        fd = self.x.XConnectionNumber(self.d)
        self.x.XFlush(self.d)
        while time.monotonic() < until:
            if self.x.XPending(self.d):
                self.x.XNextEvent(self.d, event)
                yield event
            else:
                select.select([fd], [], [], max(0, until - time.monotonic()))

    def read(self, until):
        clip, target = self.atom("CLIPBOARD"), self.atom("UTF8_STRING")
        prop = self.atom("_CHAPOE_ITEM")
        if not self.x.XGetSelectionOwner(self.d, clip):
            return None
        self.x.XConvertSelection(self.d, clip, target, prop, self.reader(), 0)
        for event in self.events(until):
            response = Selection.from_buffer(event)
            if (response.type == SELECTION_NOTIFY and response.selection == clip
                    and response.target == target and response.requestor == self.window):
                if response.property == prop:
                    raw = self.prop(self.window, "_CHAPOE_ITEM", MAX_BYTES)
                    return raw if isinstance(raw, bytes) else None
                return None
        return None

    def copy(self, focused):
        base = self.libs.input_extensions(self.d)
        if base is None:
            return missing_input()
        ctrl, c = [self.x.XKeysymToKeycode(self.d, sym) for sym in (0xFFE3, 0x63)]
        if not ctrl or not c or ctrl == c:
            return missing_input()
        clip = self.atom("CLIPBOARD")
        self.libs.watch(self.d, self.reader(), clip, 1)  # SetSelectionOwnerNotifyMask
        keys = (C.c_ubyte * 32)()
        self.x.XQueryKeymap(self.d, keys)
        # Never release the player's physical key or send Ctrl+Alt+C.
        for sym in (0x63, 0xFFE1, 0xFFE2, 0xFFE3, 0xFFE4, 0xFFE9, 0xFFEA,
                    0xFFEB, 0xFFEC, 0xFE03):
            key = self.x.XKeysymToKeycode(self.d, sym)
            if key and (keys[key // 8] >> (key % 8)) & 1:
                return failure("held", "Отпустите C и клавиши-модификаторы, затем повторите.")
        if not focused():
            return no_focus()
        self.x.XSync(self.d, 1)  # discard events from before this particular request
        if not copy_chord(self.libs.key, self.d, ctrl, c):
            return missing_input()
        until = time.monotonic() + 1.15
        for event in self.events(until):
            change = OwnerChange.from_buffer(event)
            if (change.type != base or change.selection != clip or change.subtype != 0
                    or change.window != self.window or not change.owner):
                continue
            # XFixes reports a new ownership timestamp even on the same item
            # with identical text. A stale but valid clipboard must never win.
            if not focused():
                return no_focus()
            raw = self.read(until)
            if raw:
                return item_result(raw, "x11")
        return failure("stale", "Нового описания нет. Наведите курсор на предмет или выберите «Из буфера».")


def copy_chord(key, display, ctrl, c):
    # Queue both releases on this connection before flushing. Each release is
    # attempted even if the previous XTest call failed. No gameplay action.
    if not key(display, ctrl, 1, 0):
        return False
    try:
        try:
            pressed = key(display, c, 1, 6)
        finally:
            released = key(display, c, 0, 23)
    finally:
        released_ctrl = key(display, ctrl, 0, 0)
    return bool(pressed and released and released_ctrl)


def no_focus():
    return failure("focus", "Вернитесь в окно PoE 2 и закройте меню Steam.")


def missing_input():
    return failure("input", "XTest или XFixes недоступны. Скопируйте предмет вручную.")


def target(root, screen):
    """Require both the Gamescope application and actual X keyboard focus."""
    app = root.number("GAMESCOPE_FOCUSED_APP")
    if app is not None and app != POE2:
        return None
    desired = display_name(root.prop(root.root, "GAMESCOPE_KEYBOARD_FOCUS_DISPLAY"))
    if desired and desired != screen.name:
        return None
    window = screen.focus()
    if window in (0, 1, screen.root):
        return None
    owner = screen.number("STEAM_GAME", window)
    if owner is not None and owner != POE2:
        return None
    active = screen.number("_NET_ACTIVE_WINDOW")
    if active and active != window:
        return None
    if app == POE2 and window == root.number("GAMESCOPE_FOCUSED_WINDOW"):
        return window
    # Older Gamescope / a child X11 game window. Don't trust a title alone.
    if owner == POE2:
        return window
    if app == POE2:
        wm_class = screen.prop(window, "WM_CLASS")
        if isinstance(wm_class, bytes) and any(
            part.lower() in (b"pathofexilesteam.exe", b"pathofexile.exe", b"steam_app_2694490")
            for part in wm_class.split(b"\0")
        ):
            return window
    return None


def manual_wayland():
    # Optional on non-Deck distributions. Gaming Mode normally uses XWayland.
    if not os.environ.get("WAYLAND_DISPLAY") or not os.access("/usr/bin/wl-paste", os.X_OK):
        return failure("display", "Нет XWayland. Вставьте описание предмета в поле ввода.")
    with subprocess.Popen(["/usr/bin/wl-paste", "--no-newline", "--type", "text"],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as reader:
        try:
            if select.select([reader.stdout], [], [], 0.6)[0]:
                os.set_blocking(reader.stdout.fileno(), False)
                raw = bytearray()
                deadline = time.monotonic() + 0.4
                while time.monotonic() < deadline and len(raw) <= MAX_BYTES:
                    chunk = reader.stdout.read(MAX_BYTES + 1)
                    if chunk == b"":
                        return item_result(bytes(raw), "wayland")
                    if chunk:
                        raw.extend(chunk)
                    else:
                        time.sleep(0.01)
        finally:
            if reader.poll() is None:
                reader.kill()
    return failure("item", "Не удалось прочитать описание предмета.")


def run(mode):
    if mode not in ("capture", "clipboard", "status", "running") or os.geteuid() == 0:
        return failure("user", "Запустите плагин в сеансе пользователя Steam.")
    try:
        libs = Libraries()
    except OSError:
        if mode == "clipboard":
            return manual_wayland()
        return failure("display", "Для копирования нужен XWayland. Вставьте описание вручную.")
    with ExitStack() as stack:
        screens = {}

        def connect(name):
            if name not in screens:
                d = libs.x.XOpenDisplay(name.encode("ascii"))
                if not d:
                    screens[name] = None
                else:
                    stack.callback(libs.x.XCloseDisplay, d)
                    screens[name] = Screen(libs, d, name)
            return screens[name]

        # A non-Gamescope display (including an isolated Xvfb) must never be
        # redirected to another user's session. SteamOS runs Steam on :0.
        primary = display_name(os.environ.get("DISPLAY", ""))
        names = [":0", ":1"] if primary in (None, ":0", ":1") else [primary]
        displays = [screen for name in names if (screen := connect(name))]
        if not displays:
            if mode == "clipboard":
                return manual_wayland()
            return failure("display", "Нет XWayland. Вставьте описание вручную.")
        root = displays[0]
        if mode == "running":
            apps = root.prop(root.root, "GAMESCOPE_FOCUSABLE_APPS", 4096)
            if root.number("GAMESCOPE_FOCUSED_APP") == POE2 or (isinstance(apps, tuple) and POE2 in apps):
                return {"ok": True, "code": "running", "message": "PoE 2 запущена."}
            return no_focus()
        if mode == "clipboard":
            # Use only the current clipboard, not an earlier selection from
            # another application or display. Gamescope bridges both X servers.
            name = display_name(root.prop(root.root, "GAMESCOPE_FOCUS_DISPLAY"))
            screen = screens.get(name) or screens.get(primary) or root
            return item_result(screen.read(time.monotonic() + 0.65), "x11")
        try:
            if mode == "status":
                if libs.input_extensions(root.d) is None:
                    return missing_input()
                return {"ok": True, "code": "ready", "source": "x11",
                        "message": "XWayland готов. Для оценки вернитесь в PoE 2."}
            # Give Steam a short bounded interval to close Quick Access.
            deadline = time.monotonic() + 0.55
            while True:
                for screen in displays:
                    window = target(root, screen)
                    if window:
                        return screen.copy(lambda: target(root, screen) == window)
                if time.monotonic() >= deadline:
                    return no_focus()
                time.sleep(0.025)
        except (OSError, AttributeError):
            return missing_input()


if __name__ == "__main__":
    print(json.dumps(run(sys.argv[1] if len(sys.argv) == 2 else ""), ensure_ascii=False))
