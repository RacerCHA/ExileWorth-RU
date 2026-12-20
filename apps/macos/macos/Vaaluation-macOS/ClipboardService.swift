import AppKit
import Foundation

/// Clipboard integration around the game's item-copy behavior.
///
/// Compliance invariants:
/// - `triggerGameCopyAndRead` posts exactly ONE synthetic copy keystroke, and
///   only in direct response to the user's hotkey press.
/// - Only text that validates as a Path of Exile item is ever returned;
///   anything else is discarded immediately and never logged or stored.
/// - The user's previous clipboard is restored when we changed it.
final class ClipboardService {
  static let shared = ClipboardService()

  enum ClipboardError: Error {
    case permissionDenied
    case gameNotRunning
    case timeout
    case notAnItem

    var code: String {
      switch self {
      case .permissionDenied: return "permission_denied"
      case .gameNotRunning: return "game_not_running"
      case .timeout: return "timeout"
      case .notAnItem: return "not_an_item"
      }
    }

    var message: String {
      switch self {
      case .permissionDenied:
        return "Accessibility permission is required to send the copy keystroke."
      case .gameNotRunning:
        return "Path of Exile is not running."
      case .timeout:
        return "The game did not place anything on the clipboard. Hover an item and try again."
      case .notAnItem:
        return "The copied text is not a Path of Exile item."
      }
    }
  }

  private init() {}

  // The overlay and desktop both call this service on the main queue. A
  // superseded poll must never consume or restore the next check's item.
  private var copyGeneration = 0

  /// Modifier flags for the copy keystroke. Players can rebind the game's
  /// Highlight key, so this is read from settings and falls back to
  /// Ctrl+Option (the game's default) when unset.
  static var copyModifierFlags: CGEventFlags {
    switch SettingsStore.shared.copyModifiers {
    case "control":
      return [.maskControl]
    case "control-shift":
      return [.maskControl, .maskShift]
    case "command":
      return [.maskCommand]
    default:
      return [.maskControl, .maskAlternate]
    }
  }

  func readText() -> String? {
    NSPasteboard.general.string(forType: .string)
  }

  /// Quick shape check; full parsing happens in TypeScript.
  static func looksLikeItemText(_ text: String) -> Bool {
    text.range(of: #"^Rarity: .+"#, options: .regularExpression) != nil
      || text.range(of: #"^Item Class: .+"#, options: .regularExpression) != nil
  }

  /// Sends a single configured copy shortcut to the game process, waits for the pasteboard to
  /// change, validates the result, restores the previous clipboard where we
  /// replaced it, and completes with the item text.
  func triggerGameCopyAndRead(
    timeoutMs: Int,
    completion: @escaping (Result<String, ClipboardError>) -> Void
  ) {
    triggerGameCopy(timeoutMs: timeoutMs) { result in
      completion(result.map(\.text))
    }
  }

  /// An item copied from a game client, with which game it came from
  /// ("poe1" or "poe2"), so the price check asks that game's trade site.
  struct CopiedItem {
    let text: String
    let game: String
  }

  /// `triggerGameCopyAndRead`, also reporting the client the item came from.
  func triggerGameCopy(
    timeoutMs: Int,
    completion: @escaping (Result<CopiedItem, ClipboardError>) -> Void
  ) {
    guard PermissionService.accessibilityStatus() == .granted else {
      completion(.failure(.permissionDenied))
      return
    }
    guard let game = GameLocator.runningGame() else {
      completion(.failure(.gameNotRunning))
      return
    }
    let copiedFrom = GameLocator.game(of: game)
    // Which client answered, so a misdetected game can be diagnosed from the
    // Logs page (the PoE 2 Mac client's identity is not known in advance).
    LogStore.shared.append(
      level: "info",
      scope: "clipboard",
      message:
        "Copying from \(game.localizedName ?? "?") (\(game.bundleIdentifier ?? "no bundle id")) as \(copiedFrom)"
    )

    copyGeneration += 1
    let generation = copyGeneration
    let pasteboard = NSPasteboard.general
    let previousText = pasteboard.string(forType: .string)
    let startChangeCount = pasteboard.changeCount

    let started = ProcessInfo.processInfo.systemUptime
    // Use the physical Control press while it is still down. A delayed
    // callback must never redirect a copy to another foreground application.
    let startedInGame = game.isActive
    postCopyKeystroke(pid: game.processIdentifier, foreground: startedInGame) {
      generation == self.copyGeneration && !game.isTerminated && (!startedInGame || game.isActive)
        && pasteboard.changeCount == startChangeCount
    }
    let deadline = started + Double(timeoutMs) / 1000.0
    func poll() {
      guard generation == self.copyGeneration else {
        completion(.failure(.timeout))
        return
      }
      let now = ProcessInfo.processInfo.systemUptime
      let change = pasteboard.changeCount
      // A pasteboard clear can arrive before the game writes the string.
      // Never price stale text or overwrite unrelated clipboard changes.
      if change != startChangeCount, let text = pasteboard.string(forType: .string),
         Self.looksLikeItemText(text), pasteboard.changeCount == change {
        self.restore(previous: previousText, pasteboard: pasteboard)
        LogStore.shared.append(level: "debug", scope: "clipboard",
          message: "Item received after \(Int((now - started) * 1000)) ms")
        completion(.success(CopiedItem(text: text, game: copiedFrom)))
        return
      }
      if now >= deadline {
        completion(.failure(change == startChangeCount ? .timeout : .notAnItem))
        return
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.02, execute: poll)
    }
    poll()
  }

  /// One keystroke: the game's advanced-item-description copy combination,
  /// delivered as a single key-down + key-up pair to the game's process.
  ///
  /// Path of Exile copies the *advanced* item description — the only form that
  /// includes the "Item Class:" and "Rarity:" lines the parser needs — on
  /// Ctrl + <Highlight> + C. The Highlight key defaults to Alt, which is
  /// Option on macOS, giving Ctrl+Option+C. Plain Cmd+C and plain Ctrl+C copy
  /// nothing at all.
  private func postCopyKeystroke(pid: pid_t, foreground: Bool, stillCurrent: @escaping () -> Bool) {
    guard stillCurrent() else { return }
    let source = CGEventSource(stateID: .hidSystemState)
    let keyCVirtual: CGKeyCode = 8
    let flags = Self.copyModifierFlags
    // Preserve the left/right device bits alongside AppKit's aggregate flags.
    // Keyboard clients can use these to track individual modifier keys.
    let sides: [(CGEventFlags, UInt64, UInt64)] = [
      (.maskControl, 0x01, 0x2000), (.maskAlternate, 0x20, 0x40),
      (.maskShift, 0x02, 0x04), (.maskCommand, 0x08, 0x10)
    ]
    func keyboardFlags(_ state: CGEventFlags) -> CGEventFlags {
      let physical = CGEventSource.flagsState(.hidSystemState).rawValue
      var raw = state.rawValue
      for (flag, left, right) in sides where state.contains(flag) {
        let device = physical & (left | right)
        raw |= device == 0 ? left : device
      }
      return CGEventFlags(rawValue: raw)
    }

    let keyDown = CGEvent(keyboardEventSource: source, virtualKey: keyCVirtual, keyDown: true)
    let keyUp = CGEvent(keyboardEventSource: source, virtualKey: keyCVirtual, keyDown: false)

    guard let keyDown, let keyUp else { return }
    // Keep a single press down across game frames. Back-to-back events
    // can both arrive between two input polls. Always release on the
    // original client, even when focus or the active check has changed.
    // Some clients track Highlight through flagsChanged rather than the
    // flags on C. Send only missing modifiers, scoped to this client.
    let modifiers: [(CGEventFlags, CGKeyCode)] = [
      (.maskControl, 59), (.maskAlternate, 58), (.maskShift, 56), (.maskCommand, 55)
    ]
    let held = CGEventSource.flagsState(.hidSystemState)
    let added = modifiers.filter { flags.contains($0.0) && !held.contains($0.0) }
    func modifier(_ code: CGKeyCode, down: Bool, state: CGEventFlags) {
      let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
      event?.type = .flagsChanged
      event?.flags = keyboardFlags(state)
      event?.postToPid(pid)
    }
    var state = held.intersection(flags)
    for (flag, code) in added {
      state.insert(flag)
      modifier(code, down: true, state: state)
    }
    func releaseModifiers() {
      let physical = CGEventSource.flagsState(.hidSystemState)
      var remaining = physical.union(added.reduce(CGEventFlags()) { $0.union($1.0) })
      for (flag, code) in added.reversed() where !physical.contains(flag) {
        remaining.remove(flag)
        modifier(code, down: false, state: remaining)
      }
    }
    // Deliver the copy through the normal session keyboard path only while
    // the original game owns focus. Keep background requests PID-scoped.
    func inFront() -> Bool {
      foreground && NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(20)) {
      guard stillCurrent(), !foreground || inFront() else {
        releaseModifiers()
        return
      }
      keyDown.timestamp = DispatchTime.now().uptimeNanoseconds
      keyDown.flags = keyboardFlags(flags)
      if foreground { keyDown.post(tap: .cgSessionEventTap) } else { keyDown.postToPid(pid) }
      let ctrl = CGEventSource.flagsState(.hidSystemState).contains(.maskControl)
      LogStore.shared.append(level: "debug", scope: "clipboard",
        message: "Copy sent (foreground=\(foreground), controlHeld=\(ctrl))")
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(50)) {
        keyUp.timestamp = DispatchTime.now().uptimeNanoseconds
        keyUp.flags = keyboardFlags(flags)
        if inFront() { keyUp.post(tap: .cgSessionEventTap) } else { keyUp.postToPid(pid) }
        releaseModifiers()
      }
    }
  }

  private func restore(previous: String?, pasteboard: NSPasteboard) {
    pasteboard.clearContents()
    if let previous {
      pasteboard.setString(previous, forType: .string)
    }
  }
}
