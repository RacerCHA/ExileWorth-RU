#!/bin/bash
# Exercise the exact Foundation gates without launching the app, posting keys,
# reading the clipboard, or touching the live game log.
set -euo pipefail
cd "$(dirname "$0")/../macos/Vaaluation-macOS"
{
  echo 'import Foundation'
  echo 'enum Gate {'
  sed -n '/^  static func looksLikeItemText(/,/^  }/p' ClipboardService.swift
  sed -n '/^  static func looksLikeTradeWhisper(/,/^  }/p' GameLogWatcher.swift
  cat <<'SWIFT'
}
for header in ["Item Class: Belts", "Rarity: Normal", "Класс предмета: Ремни", "Класс предметов: Ремни", "Редкость: Обычный", "\u{feff}Редкость: Обычный"] {
  precondition(Gate.looksLikeItemText(header + "\r\nТяжёлый ремень"))
}
for other in ["Личный текст", "Текст\nРедкость: Редкий", "Редкость: ", "Класс предмета:\nЛичный текст"] {
  precondition(!Gate.looksLikeItemText(other))
}
let line = "2026/12/11 10:00:00 1 2 [INFO Client 3] "
let offer = "Здравствуйте, хочу купить у вас Тяжёлый ремень за 1 chaos в лиге Стандарт (секция \"ТЦ\"; позиция: 11 столбец, 5 ряд)."
for marker in ["@От кого", "@От", "@Кому", "@From", "@To"] {
  let prefix = line + marker + " Player: "
  precondition(Gate.looksLikeTradeWhisper(prefix + offer, league: "Standard"))
  precondition(!Gate.looksLikeTradeWhisper(prefix + offer, league: "Hardcore"))
  precondition(!Gate.looksLikeTradeWhisper(prefix + "Спасибо!", league: nil))
  precondition(Gate.looksLikeTradeWhisper(prefix + "Hi, I would like to buy your Orb in Hardcore", league: "Одна жизнь"))
}
print("Russian and English clipboard and whisper gates passed")
SWIFT
} | swift -
