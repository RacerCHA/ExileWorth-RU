"""Check the actual Unicode strings in both solid LZMA NSIS executables.

Read only the PE stub and the compressed header. No installer window, archive
extraction, source file or locale-dependent decoding is involved.
"""
from pathlib import Path
import json
import lzma
import struct
import sys


def header(path, uninstall):
    with path.open("rb") as installer:
        data = installer.read(1024 * 1024)
    marker = data.find(b"\xef\xbe\xad\xdeNullsoftInst")
    if marker < 4:
        raise ValueError(f"{path.name}: NSIS header missing")
    offset = marker - 4
    flags, _, _, _, _, size, _ = struct.unpack_from("<7I", data, offset)
    if bool(flags & 1) != uninstall or not 1 <= size <= 1024 * 1024:
        raise ValueError(f"{path.name}: unexpected NSIS header")
    # SetCompressor /SOLID lzma stores the five LZMA properties immediately
    # after firstheader. The first decompressed record is the string header.
    prop, dictionary = struct.unpack_from("<BI", data, offset + 28)
    if not 4096 <= dictionary <= 64 * 1024 * 1024:
        raise ValueError("Unexpected NSIS dictionary size")
    decoder = lzma.LZMADecompressor(format=lzma.FORMAT_RAW, filters=[{
        "id": lzma.FILTER_LZMA1, "dict_size": dictionary,
        "lc": prop % 9, "lp": prop // 9 % 5, "pb": prop // 45,
    }])
    payload = decoder.decompress(data[offset + 33:], max_length=size + 4)
    if len(payload) != size + 4 or payload[:4] != struct.pack("<I", size):
        raise ValueError(f"{path.name}: truncated NSIS header")
    if not uninstall and "Установка CHApoe Overlay для Windows x64\0".encode("utf-16le") not in data[:offset]:
        raise ValueError(f"{path.name}: invalid Russian file description")
    # Search for full NUL-delimited entries, not individual Cyrillic glyphs.
    # The stock Russian localization can survive even if custom text is broken.
    return payload[4:].decode("utf-16le", errors="replace").split("\0")


def check(setup, uninstaller):
    install = header(setup, False)
    remove = header(uninstaller, True)

    def label(prefix, strings=install):
        for text in strings:
            if text.startswith(prefix) and not any(bad in text for bad in ("Ð", "Ñ", "Ã", "\ufffd", "??")):
                return text
        raise ValueError("Russian NSIS string missing or damaged: " + ascii(prefix))

    label("Оставьте предложенный путь")
    label("Ярлык в меню «Пуск»")
    label("Ярлык на рабочем столе")
    label("Запустить CHApoe Overlay")
    label("Закройте CHApoe Overlay")
    label("Удалить CHApoe Overlay и ярлыки", remove)
    label("Программа удалена. Ваши настройки сохранены.", remove)
    return {
        "welcomeTitle": label("Установка\r\nCHApoe Overlay"),
        "welcomeBody": label("Оценка предметов и крафт"),
        "finishTitle": label("CHApoe Overlay\r\nустановлен"),
        "finishBody": label("Выберите лигу в приложении."),
    }


if __name__ == "__main__":
    print(json.dumps(check(Path(sys.argv[1]), Path(sys.argv[2]))))
