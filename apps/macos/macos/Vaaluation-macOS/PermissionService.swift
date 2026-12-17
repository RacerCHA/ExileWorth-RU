import AppKit
import ApplicationServices
import Foundation

/// Reports macOS privacy-permission state. ExileWorth's design needs only
/// Accessibility (to post the single item-copy keystroke, Milestone 4).
/// Global hotkeys use Carbon and need no permission at all, so Input
/// Monitoring is reported as "notRequired" — the UI explains rather than asks.
enum PermissionService {
  enum Status: String {
    case granted
    case denied
    case notRequired
  }

  static func accessibilityStatus() -> Status {
    AXIsProcessTrusted() ? .granted : .denied
  }

  static func inputMonitoringStatus() -> Status {
    .notRequired
  }

  static func statusDictionary() -> [String: String] {
    [
      "accessibility": accessibilityStatus().rawValue,
      "inputMonitoring": inputMonitoringStatus().rawValue,
    ]
  }

  /// Shows the system Accessibility prompt (adds the app to the list) at most
  /// once per launch; afterwards we only deep-link to System Settings.
  private static var promptShown = false

  static func requestAccessibility() {
    guard accessibilityStatus() == .denied else { return }
    if !promptShown {
      promptShown = true
      let options =
        [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
      AXIsProcessTrustedWithOptions(options)
    } else {
      openSystemSettings(pane: "accessibility")
    }
  }

  /// Removes ExileWorth's Accessibility entry and asks again. An entry left
  /// by an older or differently signed copy stays switched on in System
  /// Settings but no longer applies to this copy; removing it lets macOS add
  /// this one. Only this app's own entry is touched.
  static func resetAccessibility() {
    guard accessibilityStatus() == .denied, let bundleID = Bundle.main.bundleIdentifier else { return }
    let reset = Process()
    reset.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
    reset.arguments = ["reset", "Accessibility", bundleID]
    do {
      try reset.run()
      reset.waitUntilExit()
      LogStore.shared.append(level: "info", scope: "permissions", message: "Reset the Accessibility entry (exit \(reset.terminationStatus))")
    } catch {
      LogStore.shared.append(level: "warn", scope: "permissions", message: "Could not reset the Accessibility entry: \(error.localizedDescription)")
    }
    let options =
      [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    AXIsProcessTrustedWithOptions(options)
    promptShown = true
  }

  static func openSystemSettings(pane: String) {
    let urlString: String
    switch pane {
    case "accessibility":
      urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
    case "notifications":
      let id = Bundle.main.bundleIdentifier ?? ""
      urlString = "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)"
    case "inputMonitoring":
      urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
    default:
      urlString = "x-apple.systempreferences:com.apple.preference.security"
    }
    if let url = URL(string: urlString) {
      NSWorkspace.shared.open(url)
    }
  }
}
