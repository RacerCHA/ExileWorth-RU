import Cocoa
import Sparkle

/// Keeps ExileWorth up to date with Sparkle, the standard updater for Mac
/// apps distributed outside the App Store.
///
/// Sparkle reads the appcast on the website (`SUFeedURL` in Info.plist). Each
/// entry points at the notarized ZIP on GitHub releases and carries an EdDSA
/// signature that `scripts/release.sh` makes with the key in the maintainer's
/// Keychain. Sparkle refuses any download whose signature does not match the
/// public key built into the app (`SUPublicEDKey`), then replaces the app in
/// place and relaunches it.
///
/// Sparkle clamps its scheduler to one hour. Supplement it with a quiet
/// information check every 15 minutes. Neither interrupts the game:
/// a found update is shown as a banner in the ExileWorth window and in the
/// menu-bar menu ("gentle reminders"), and Sparkle's own window appears only
/// when the user asks to update or checks by hand.
final class UpdateController: NSObject {
  static let shared = UpdateController()

  /// Fired on the main thread whenever `status` may have changed.
  var onChange: (() -> Void)?

  private var controller: SPUStandardUpdaterController?
  private var quietTimer: Timer?
  static let quietInterval: TimeInterval = 15 * 60
  private var latest: SUAppcastItem?
  private var checking = false
  private var problem: String?
  /// Set by "Update now": open Sparkle's window only once a fresh check has
  /// confirmed the update is still there, so a dead feed never ends in
  /// Sparkle's generic error alert.
  private var installAfterCheck = false

  private var updater: SPUUpdater? { controller?.updater }

  /// A local appcast for testing an update end to end before anything is
  /// published: `defaults write com.vaaluation.app VLUpdateFeedURL
  /// http://127.0.0.1:8765/appcast.xml`. Only a loopback address is accepted,
  /// and downloads are still checked against the public key.
  static var localFeedOverride: String? {
    guard let feed = UserDefaults.standard.string(forKey: "VLUpdateFeedURL"),
          feed.hasPrefix("http://127.0.0.1:") else { return nil }
    return feed
  }

  /// The public key that verifies downloads. Development builds without one
  /// can't update, and say so in Settings.
  static var isConfigured: Bool {
    let key = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String ?? ""
    let feed = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String ?? ""
    return key.count == 44 && (feed.hasPrefix("https://") || localFeedOverride != nil)
  }

  static var currentVersion: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
  }

  func start() {
    guard controller == nil else { return }
    guard UpdateController.isConfigured else {
      LogStore.shared.append(
        level: "info", scope: "updates", message: "Обновления отключены в этой сборке")
      return
    }
    controller = SPUStandardUpdaterController(
      startingUpdater: true,
      updaterDelegate: self,
      userDriverDelegate: self
    )
    // Probe on launch even if a previous process recently checked the feed.
    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
      guard let self else { return }
      self.checkQuietly()
      let timer = Timer(timeInterval: Self.quietInterval, repeats: true) { [weak self] _ in
        guard let self else { return }
        // A manual or scheduled Sparkle session may have just refreshed the offer.
        if let date = self.updater?.lastUpdateCheckDate,
          (0..<60).contains(Date().timeIntervalSince(date)) { return }
        self.checkQuietly()
      }
      timer.fireDate = Date(timeIntervalSinceNow: Self.quietInterval)
      self.quietTimer = timer
      RunLoop.main.add(timer, forMode: .common)
    }
  }

  /// Asks the appcast without showing any Sparkle window.
  func checkQuietly() {
    guard let updater, updater.automaticallyChecksForUpdates, !updater.sessionInProgress else { return }
    checking = true
    notify()
    updater.checkForUpdateInformation()
  }

  /// "Check now" and the menu's "Check for Updates…". With an update already
  /// found, opens Sparkle's window to install it. Otherwise asks the appcast
  /// without any Sparkle window, and the answer (or why it failed) shows in
  /// the app: a missing or unreachable feed never raises Sparkle's error alert.
  func checkForUpdates() {
    guard UpdateController.isConfigured, let updater else { return }
    if availableVersion != nil {
      installUpdate()
      return
    }
    guard !updater.sessionInProgress else { return }
    checking = true
    problem = nil
    notify()
    updater.checkForUpdateInformation()
  }

  /// "Update now": checks the feed again quietly, then Sparkle shows what is
  /// new, downloads, verifies the signature and installs with one more click.
  /// If the check fails, the offer is withdrawn and the app explains why.
  func installUpdate() {
    guard UpdateController.isConfigured, let updater, !updater.sessionInProgress else { return }
    installAfterCheck = true
    checking = true
    problem = nil
    notify()
    updater.checkForUpdateInformation()
  }

  /// Sparkle starts a new session only after the quiet check's session has
  /// ended, so wait for that (briefly) before opening its window.
  private func openInstaller(attempt: Int = 0) {
    guard let controller, let updater else { return }
    if updater.sessionInProgress && attempt < 20 {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
        self?.openInstaller(attempt: attempt + 1)
      }
      return
    }
    LogStore.shared.append(level: "info", scope: "updates", message: "Opening the installer")
    NSApp.activate(ignoringOtherApps: true)
    controller.checkForUpdates(nil)
  }

  var automaticChecks: Bool {
    get { updater?.automaticallyChecksForUpdates ?? false }
    set {
      updater?.automaticallyChecksForUpdates = newValue
      if newValue { checkQuietly() }
      notify()
    }
  }

  var availableVersion: String? {
    guard let latest, latest.displayVersionString != UpdateController.currentVersion else { return nil }
    return latest.displayVersionString
  }

  var status: [String: Any] {
    var result: [String: Any] = [
      "configured": UpdateController.isConfigured,
      "currentVersion": UpdateController.currentVersion,
      "updateAvailable": availableVersion != nil,
      "checking": checking,
      "automatic": automaticChecks,
    ]
    result["latestVersion"] = availableVersion ?? NSNull()
    result["releaseNotesUrl"] = latest?.releaseNotesURL?.absoluteString
      ?? latest?.infoURL?.absoluteString ?? NSNull()
    if let date = updater?.lastUpdateCheckDate {
      result["lastChecked"] = date.timeIntervalSince1970 * 1000
    } else {
      result["lastChecked"] = NSNull()
    }
    result["problem"] = problem ?? NSNull()
    return result
  }

  private func notify() {
    DispatchQueue.main.async { [weak self] in self?.onChange?() }
  }
}

extension UpdateController: SPUUpdaterDelegate {
  func feedURLString(for updater: SPUUpdater) -> String? {
    UpdateController.localFeedOverride
  }

  func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
    latest = item
    checking = false
    problem = nil
    LogStore.shared.append(
      level: "info", scope: "updates", message: "Update available: \(item.displayVersionString)")
    notify()
    if installAfterCheck {
      // The quiet check behind "Update now" confirmed the update.
      installAfterCheck = false
      DispatchQueue.main.async { [weak self] in self?.openInstaller() }
    }
  }

  func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
    latest = nil
    checking = false
    problem = nil
    installAfterCheck = false
    notify()
  }

  func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: Error?) {
    checking = false
    installAfterCheck = false
    if let error = error as NSError?,
       error.domain == SUSparkleErrorDomain,
       error.code != Int(SUError.noUpdateError.rawValue),
       error.code != Int(SUError.installationCanceledError.rawValue) {
      // Offline, or the feed is missing: offer nothing that can't be
      // downloaded, and say why instead.
      latest = nil
      problem = "Не удалось связаться с сервером обновлений."
      LogStore.shared.append(
        level: "warn", scope: "updates", message: "Update check failed: \(error.localizedDescription)")
    }
    notify()
  }
}

extension UpdateController: SPUStandardUserDriverDelegate {
  var supportsGentleScheduledUpdateReminders: Bool { true }

  /// A scheduled check never interrupts: the banner and menu show the update
  /// instead, and Sparkle's window opens when the user chooses to update.
  func standardUserDriverShouldHandleShowingScheduledUpdate(
    _ update: SUAppcastItem,
    andInImmediateFocus immediateFocus: Bool
  ) -> Bool {
    false
  }

  func standardUserDriverWillHandleShowingUpdate(
    _ handleShowingUpdate: Bool,
    forUpdate update: SUAppcastItem,
    state: SPUUserUpdateState
  ) {
    latest = update
    notify()
  }
}
