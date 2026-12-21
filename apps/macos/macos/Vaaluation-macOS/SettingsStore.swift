import Foundation

/// Persists the settings blob for the TypeScript side, which owns the schema.
/// Native code only stores the JSON payload and reads the few fields it needs.
final class SettingsStore {
  static let shared = SettingsStore()

  private let defaults = UserDefaults.standard
  private let key = "vaaluation.settings.v1"
  private let queue = DispatchQueue(label: "com.vaaluation.settings")

  private init() {}

  var settingsJSON: String? {
    get { queue.sync { defaults.string(forKey: key) } }
    set {
      queue.sync {
        if let value = newValue {
          defaults.set(value, forKey: key)
        } else {
          defaults.removeObject(forKey: key)
        }
      }
    }
  }

  /// Which modifiers accompany C when asking the game to copy an item.
  /// Defaults to the game's own default (Ctrl + Highlight, i.e. Ctrl+Option).
  var copyModifiers: String {
    stringField("copyModifiers") ?? "control-option"
  }

  private var settingsObject: [String: Any]? {
    guard
      let json = settingsJSON,
      let data = json.data(using: .utf8),
      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return nil
    }
    return object
  }

  private func stringField(_ key: String) -> String? {
    settingsObject?[key] as? String
  }

  /// New installations start in PoE 2. A settings object that predates
  /// game selection belongs to PoE 1, just like in settingsFromJSON.
  var game: String {
    guard let settings = settingsObject else { return "poe2" }
    return settings["game"] as? String == "poe2" ? "poe2" : "poe1"
  }

  var tradeLeague: String? {
    stringField(game == "poe2" ? "poe2LeagueId" : "leagueId")
  }

  /// Records which game price checks are for, keeping every other setting.
  /// Returns the saved JSON so the React windows can be told, or nil when
  /// nothing changed (or there is no settings object to change yet: the
  /// first launch writes the defaults before any hotkey can fire).
  func setGame(_ game: String) -> String? {
    guard game == "poe1" || game == "poe2", self.game != game,
      var object = settingsObject
    else {
      return nil
    }
    object["game"] = game
    guard let updated = try? JSONSerialization.data(withJSONObject: object),
      let text = String(data: updated, encoding: .utf8)
    else {
      return nil
    }
    settingsJSON = text
    return text
  }

  /// Whether the user has opted into watching the client log.
  var tradeWhispersEnabled: Bool {
    boolField("tradeWhispersEnabled")
  }

  var debugLogging: Bool { boolField("debugLogging") }

  private func boolField(_ key: String) -> Bool {
    settingsObject?[key] as? Bool ?? false
  }

  /// Whether a sent or received trade request should raise the overlay. Defaults to
  /// true when unset, since a trade panel nobody sees has no purpose.
  var showOverlayOnTradeWhisper: Bool {
    settingsObject?["showOverlayOnTradeWhisper"] as? Bool ?? true
  }

  var onboardingCompleted: Bool {
    boolField("onboardingCompleted")
  }
}
