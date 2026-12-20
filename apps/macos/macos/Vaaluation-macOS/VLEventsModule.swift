import Foundation
import React

/// Native → JS event channel. Milestone 1 only carries navigation requests
/// from menu-bar actions into the React window.
@objc(VLEvents)
final class VLEventsModule: RCTEventEmitter {
  private static weak var shared: VLEventsModule?
  private var hasListeners = false
  private static var priceRevision = 0
  private static var pendingRoute: String?
  /// Log lines seen before any React root attached. Bounded: this is a live
  /// tail, not a backlog to replay in full.
  private static var pendingLines: [(line: String, game: String)] = []
  private static let maxPendingLines = 200
  private static var pendingShowTrades = false

  override init() {
    super.init()
    VLEventsModule.shared = self
  }

  override static func requiresMainQueueSetup() -> Bool { false }

  override func supportedEvents() -> [String] {
    [
      "vl:navigate", "vl:hotkey", "vl:permissions", "vl:item-copied", "vl:overlay", "vl:log-lines",
      "vl:show-trades", "vl:update-status", "vl:settings",
    ]
  }

  override func startObserving() {
    hasListeners = true
    if let route = VLEventsModule.pendingRoute {
      VLEventsModule.pendingRoute = nil
      sendEvent(withName: "vl:navigate", body: ["route": route])
    }

  }

  override func stopObserving() {
    hasListeners = false
  }

  static func emitNavigate(route: String) {
    guard let instance = shared, instance.hasListeners else {
      pendingRoute = route
      return
    }
    instance.sendEvent(withName: "vl:navigate", body: ["route": route])
  }

  /// Fired when an update is found, installed state changes, or a check ends.
  static func emitUpdateStatus(_ status: [String: Any]) {
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:update-status", body: status)
  }

  /// Fired when a registered global hotkey is pressed.
  static func emitHotkey(action: String) {
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:hotkey", body: ["action": action])
  }

  /// Fired after a price-check hotkey successfully captured item text.
  /// `game` is the client it was copied from; `switched` is true when that
  /// moved price checks to the other game.
  static func emitItemCopied(text: String, persistent: Bool, game: String, switched: Bool, rewards: [String] = [], scanIssue: String = "", needsScreenAccess: Bool = false) {
    let payload: [String: Any] = [
      "text": text, "persistent": persistent, "game": game, "switched": switched,
      "rewards": rewards, "scanIssue": scanIssue, "needsScreenAccess": needsScreenAccess
    ]
    // The first shortcut can create the panel, or switch from Trades before Price mounts.
    // Bridge that mount gap for validated items as well as reward scans.
    // Consume once, expiring undelivered events without clearing newer ones.
    priceRevision += 1
    let revision = priceRevision
    VLOverlayModule.pendingScan = payload
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
      if priceRevision == revision { VLOverlayModule.pendingScan = nil }
    }
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:item-copied", body: payload)
  }

  /// Fired when the overlay is shown, hidden or pinned.
  static func emitOverlayState(visible: Bool, pinned: Bool) {
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:overlay", body: ["visible": visible, "pinned": pinned])
  }

  /// Raw client-log lines. JS keeps only recognized trade whispers and
  /// discards everything else, so ordinary chat never leaves native memory.
  /// Each batch carries its game ("poe1" or "poe2"); JS shows only the
  /// chosen game's trades.
  static func emitLogLines(_ lines: [String], game: String) {
    // Always retained, whether or not anyone is listening right now: a window
    // opened a moment later must still see what just arrived.
    pendingLines.append(contentsOf: lines.map { (line: $0, game: game) })
    if pendingLines.count > maxPendingLines {
      pendingLines.removeFirst(pendingLines.count - maxPendingLines)
    }
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:log-lines", body: ["lines": lines, "game": game])
  }

  /// Asks the overlay to bring its Trades tab forward. Also latched, so a
  /// freshly created overlay still lands on the right tab once it mounts.
  static func emitShowTrades() {
    pendingShowTrades = true
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:show-trades", body: [:])
  }

  /// Recent log lines, kept rather than consumed. Every React root gets the
  /// same view, so a window opened after a line arrived still catches up;
  /// duplicates are filtered by request identity on the JavaScript side.
  static func drainPendingLines(game: String) -> [String] {
    return pendingLines.filter { $0.game == game }.map(\.line)
  }

  static func consumePendingShowTrades() -> Bool {
    let value = pendingShowTrades
    pendingShowTrades = false
    return value
  }

  /// Fired after any window saved settings, so every React root (the desktop
  /// window and the overlay) follows a change made in the other one.
  static func emitSettings(json: String) {
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:settings", body: ["json": json])
  }

  /// Fired when permission state may have changed (app became active).
  static func emitPermissions(_ status: [String: String]) {
    guard let instance = shared, instance.hasListeners else { return }
    instance.sendEvent(withName: "vl:permissions", body: status)
  }
}
