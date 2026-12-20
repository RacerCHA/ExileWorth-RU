import Cocoa
import os
import CryptoKit
import CoreML
import ScreenCaptureKit
import Vision
import UserNotifications

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var reactHost: ReactHost?
  private var statusItemController: StatusItemController?
  private var settingsWindowController: SettingsWindowController?
  private var overlayController: OverlayWindowController?
  private var tradeLauncher: NSPanel?
  private var priceGeneration = 0
  private var pendingPrice: (point: NSPoint, action: String, started: TimeInterval)?
  private var activationObserver: NSObjectProtocol?
  private var gameLaunchObserver: NSObjectProtocol?

  func applicationDidFinishLaunching(_ notification: Notification) {
    UNUserNotificationCenter.current().delegate = self
    let mainMenu = NSMenu()
    let appMenuItem = NSMenuItem()
    let appMenu = NSMenu(title: "ExileWorth")
    appMenu.addItem(
      withTitle: "Quit ExileWorth",
      action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q"
    )
    appMenuItem.submenu = appMenu
    mainMenu.addItem(appMenuItem)
    let edit = NSMenu(title: "Edit")
    edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(.separator())
    edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    let editMenuItem = NSMenuItem()
    editMenuItem.submenu = edit
    mainMenu.addItem(editMenuItem)
    NSApp.mainMenu = mainMenu

    let host = ReactHost()
    reactHost = host
    statusItemController = StatusItemController(actions: self)

    LogStore.shared.append(level: "info", scope: "app", message: "ExileWorth launched")
    // Recorded at every launch: without it, diagnosing a failed chat command
    // means guessing whether macOS actually trusts this build.
    LogStore.shared.append(
      level: "info",
      scope: "permissions",
      message: "Accessibility: \(PermissionService.accessibilityStatus().rawValue)"
    )

    // Global shortcuts come straight from persisted settings so they work
    // before (and without) any React window existing.
    HotkeyCenter.shared.onHotkey = { [weak self] action in
      self?.handleHotkey(action: action)
    }
    // A launch is distinct from an activation. Closing the window during a
    // session must stick when the player switches back to the same game.
    gameLaunchObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
        GameLocator.isGame(app) else { return }
      self?.settingsWindowController?.restoreForGameLaunch()
    }
    // Shift+Space is easy to press during normal typing. Register shortcuts
    // only while the game is frontmost; ignoring callbacks alone would still
    // swallow the user's keystrokes in other apps.
    activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      self?.syncShortcutContext()
      HomeActivity.shared.tick()
      self?.syncTradeLauncher()
      if let app = NSWorkspace.shared.frontmostApplication, GameLocator.isGame(app) {
        AppDelegate.followGame(app)
      }
    }
    syncShortcutContext()
    syncTradeLauncher()
    let hotkeyErrors = HotkeyCenter.shared.applyFromSettings()
    for (action, error) in hotkeyErrors {
      LogStore.shared.append(
        level: "warn",
        scope: "hotkeys",
        message: "Could not register \(action): \(error.message)"
      )
    }

    // The log watcher belongs to the app, not to a React view. Driving it
    // from component lifecycle meant either window unmounting stopped it for
    // both, so whispers silently went unwatched.
    GameLogWatcher.shared.onLines = { [weak self] lines, game in
      HomeActivity.shared.receive(lines, game: game)
      VLEventsModule.emitLogLines(lines, game: game)
      guard game == SettingsStore.shared.game else { return }
      let league = SettingsStore.shared.tradeLeague
      guard lines.contains(where: { GameLogWatcher.looksLikeTradeWhisper($0, league: league) }) else { return }
      LogStore.shared.append(
        level: "info",
        scope: "trade",
        message: "Trade whisper detected in the client log"
      )
      // Surfacing the overlay is what makes the feature visible at all: with
      // no window open there is no React root, so nothing would render and
      // the buffered line would sit unread.
      if SettingsStore.shared.showOverlayOnTradeWhisper { self?.showTradeOverlay() }
    }
    if let app = NSWorkspace.shared.frontmostApplication, GameLocator.isGame(app) {
      AppDelegate.followGame(app)
    } else {
      AppDelegate.syncLogWatcher()
    }

    UpdateController.shared.onChange = { [weak self] in
      VLEventsModule.emitUpdateStatus(UpdateController.shared.status)
      self?.statusItemController?.showUpdate(version: UpdateController.shared.availableVersion)
    }
    HomeActivity.shared.start()
    UpdateController.shared.start()
    UsageCounter.shared.start()

    let route = SettingsStore.shared.onboardingCompleted ? "home" : "onboarding"
    showSettingsWindow(route: route)
  }

  /// Reopen the desktop window when the user clicks the Dock icon.
  func applicationShouldHandleReopen(
    _ sender: NSApplication,
    hasVisibleWindows flag: Bool
  ) -> Bool {
    showSettingsWindow(route: SettingsStore.shared.onboardingCompleted ? "home" : "onboarding")
    return true
  }

  func applicationDidBecomeActive(_ notification: Notification) {
    // Permission grants happen in System Settings; re-check whenever the user
    // comes back to us and let the React side update its UI.
    let status = PermissionService.accessibilityStatus()
    if status != lastLoggedAccessibility {
      lastLoggedAccessibility = status
      LogStore.shared.append(
        level: "info",
        scope: "permissions",
        message: "Accessibility changed to: \(status.rawValue)"
      )
    }
    VLEventsModule.emitPermissions(PermissionService.statusDictionary())
  }

  private var lastLoggedAccessibility: PermissionService.Status?

  private func syncShortcutContext() {
    HotkeyCenter.shared.setShortcutsEnabled(
      HotkeyCenter.shouldEnableShortcuts(
        frontmostPID: NSWorkspace.shared.frontmostApplication?.processIdentifier,
        gamePID: GameLocator.runningGame()?.processIdentifier
      )
    )
  }

  private func handleHotkey(action: String) {
    // Re-check at dispatch time in case focus changed after Carbon queued it.
    syncShortcutContext()
    guard HotkeyCenter.shared.shortcutsEnabled else { return }
    VLEventsModule.emitHotkey(action: action)
    switch action {
    case "priceCheck", "priceCheckPersistent":
      let point = NSEvent.mouseLocation
      let now = ProcessInfo.processInfo.systemUptime
      // Repeated presses on the same item used to cancel every pending result.
      if let pending = pendingPrice, pending.action == action, now - pending.started < 0.15,
        hypot(point.x - pending.point.x, point.y - pending.point.y) < 5 { return }
      pendingPrice = (point, action, now)
      overlayController?.stopRewardScrolling()
      // Uncover the inventory before asking the game for its hovered item.
      let keepPin = overlayController?.isPinned == true
      if overlayController?.isVisible == true { overlayController?.hide(forCapture: true) }
      priceGeneration += 1
      let generation = priceGeneration
      let persistent = action == "priceCheckPersistent"
      ClipboardService.shared.triggerGameCopy(timeoutMs: 1000) { result in
        guard generation == self.priceGeneration else { return }
        self.pendingPrice = nil
        switch result {
        case .success(let copied):
          LogStore.shared.append(
            level: "info",
            scope: "price-check",
            message: "Item copied from \(copied.game) (\(copied.text.count) chars)"
          )
          // Copying is asynchronous: do not raise a result over an app the
          // user switched to while we waited for the game's clipboard update.
          self.syncShortcutContext()
          guard HotkeyCenter.shared.shortcutsEnabled else { return }
          // The item came from one game's client, so price it on that game's
          // trade site: follow the client the user is playing, and tell every
          // window before the item arrives.
          var switched = false
          if let json = SettingsStore.shared.setGame(copied.game) {
            switched = true
            LogStore.shared.append(
              level: "info",
              scope: "price-check",
              message: "Switched to \(copied.game) to match the game client"
            )
            AppDelegate.syncLogWatcher()
            VLEventsModule.emitSettings(json: json)
          }
          if SettingsStore.shared.debugLogging {
            LogStore.shared.append(level: "debug", scope: "price-check", message: copied.text)
          }
          self.overlayController?.rewardPages = RewardPages()
          HomeActivity.shared.checked(copied.game)
          VLEventsModule.emitItemCopied(
            text: copied.text, persistent: persistent, game: copied.game, switched: switched)
          self.showOverlay(pinned: persistent || keepPin)
        case .failure(let error):
          LogStore.shared.append(
            level: "warn",
            scope: "price-check",
            message: error.message
          )
          // Clear a prior quote even when the game has no copyable item under the cursor.
          switch error {
          case .timeout, .notAnItem:
            self.syncShortcutContext()
            guard HotkeyCenter.shared.shortcutsEnabled else { return }
            guard let app = GameLocator.runningGame(), app.isActive else { return }
            let game = GameLocator.game(of: app)
            Task { @MainActor in
              let (rewards, issue) = game == "poe2" ? await RuneshapeCapture.read(app) : ([], "")
              guard generation == self.priceGeneration else { return }
              guard app.isActive else { return }
              var switched = false
              if !rewards.isEmpty, let json = SettingsStore.shared.setGame(game) {
                switched = true
                AppDelegate.syncLogWatcher()
                VLEventsModule.emitSettings(json: json)
              }
              let combined = self.overlay().rewardPages.add(
                rewards, pinned: keepPin && game == "poe2" && !switched,
                league: SettingsStore.shared.tradeLeague, process: app.processIdentifier)
              VLEventsModule.emitItemCopied(
                text: "", persistent: persistent, game: game, switched: switched, rewards: combined, scanIssue: issue,
                needsScreenAccess: game == "poe2" && !CGPreflightScreenCaptureAccess())
              self.showOverlay(pinned: persistent || keepPin)
            }
          default: break
          }
        }
      }
    case "toggleOverlay":
      overlay().toggle(pinned: false)
    default:
      break
    }
  }

  // Follow on activation only. Returning to the desktop leaves the selector
  // free for browsing either game, even when both clients are running.
  private static func followGame(_ app: NSRunningApplication) {
    let json = SettingsStore.shared.setGame(GameLocator.game(of: app))
    syncLogWatcher()
    if let json { VLEventsModule.emitSettings(json: json) }
  }

  /// Starts or stops log watching to match the persisted settings, on the
  /// chosen game's log. Safe to call repeatedly; starting an already-running
  /// watcher on the same log is a no-op, and a game switch moves logs.
  static func syncLogWatcher() {
    if SettingsStore.shared.tradeWhispersEnabled {
      GameLogWatcher.shared.start(game: SettingsStore.shared.game)
    } else {
      GameLogWatcher.shared.stop()
      HomeActivity.shared.resetArea()
    }
  }

  private func overlay() -> OverlayWindowController {
    if overlayController == nil, let host = reactHost {
      overlayController = OverlayWindowController(reactHost: host)
      overlayController?.onVisibilityChange = { [weak self] in self?.syncTradeLauncher() }
    }
    return overlayController!
  }

  private func showOverlay(pinned: Bool) {
    overlay().show(pinned: pinned)
  }

  /// Keep a manual entry to Trades even when watching the chat log is disabled.
  /// The React overlay is created only when the player actually opens it.
  private func syncTradeLauncher() {
    guard let app = NSWorkspace.shared.frontmostApplication, GameLocator.isGame(app),
      overlayController?.isVisible != true,
      let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main
    else {
      tradeLauncher?.orderOut(nil)
      return
    }
    if tradeLauncher == nil {
      let panel = NSPanel(
        contentRect: NSRect(x: 0, y: 0, width: 30, height: 30),
        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false
      )
      panel.acceptsMouseMovedEvents = true
      panel.hidesOnDeactivate = false
      panel.isOpaque = false
      panel.backgroundColor = .clear
      panel.level = .floating
      panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
      let button = TradeLauncherButton(title: "Trades", target: self, action: #selector(showTradeOverlay))
      button.setAccessibilityLabel("Open Trades")
      button.isBordered = false
      button.attributedTitle = NSAttributedString(string: "Trades", attributes: [
        .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
        .foregroundColor: NSColor(srgbRed: 1, green: 235/255, blue: 225/255, alpha: 1),
      ])
      button.addTrackingArea(NSTrackingArea(rect: .zero,
        options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: button))
      button.wantsLayer = true
      panel.contentView = button
      tradeLauncher = panel
    }
    guard let panel = tradeLauncher else { return }
    (panel.contentView as? TradeLauncherButton)?.restore(on: screen)
    panel.orderFrontRegardless()
  }

  /// Raises the overlay on its Trades tab when a buy request arrives.
  /// Pinned, because a trade needs several deliberate clicks and a panel
  /// that vanished on the first stray click would be worse than useless.
  @objc private func showTradeOverlay() {
    let controller = overlay()
    controller.show(pinned: true, anchor: .trades)
    VLEventsModule.emitShowTrades()
  }

  func applicationWillTerminate(_ notification: Notification) {
    HomeActivity.shared.tick()
    if let gameLaunchObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(gameLaunchObserver)
    }
    if let activationObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(activationObserver)
    }
    HotkeyCenter.shared.unregisterAll()
    LogStore.shared.append(level: "info", scope: "app", message: "ExileWorth terminating")
  }

  /// - Parameter aboveGame: when true the window floats over Path of Exile
  ///   (including Windowed Fullscreen) instead of behaving like an ordinary
  ///   window that the game can cover.
  private func showSettingsWindow(route: String, aboveGame: Bool = false) {
    guard let host = reactHost else { return }
    if settingsWindowController == nil {
      settingsWindowController = SettingsWindowController(reactHost: host, initialRoute: route)
    }
    settingsWindowController?.setFloatingAboveGame(aboveGame)
    settingsWindowController?.show(route: route)
    NSApp.activate(ignoringOtherApps: true)
  }
}

// MARK: - StatusItemActions

extension AppDelegate: StatusItemActions {
  func openSettings() {
    showSettingsWindow(route: "settings")
  }

  func openLogs() {
    showSettingsWindow(route: "logs")
  }

  func openAbout() {
    showSettingsWindow(route: "about")
  }

  /// Shows Settings so the answer (or the update banner) is in view, then checks.
  func checkForUpdates() {
    if UpdateController.shared.availableVersion == nil { showSettingsWindow(route: "settings") }
    UpdateController.shared.checkForUpdates()
  }

  func quit() {
    NSApp.terminate(nil)
  }
}

/// The compact logo shares its position with the expanded Trades panel.
private final class TradeLauncherButton: NSButton {
  private var press: (pointer: NSPoint, origin: NSPoint)? { didSet { needsDisplay = true } }
  private var dragging = false
  private var logoOrigin = NSPoint.zero
  private var area = NSRect.zero

  private var growLeft = true
  override var isFlipped: Bool { true }

  override func draw(_ dirtyRect: NSRect) {
    let expanded = bounds.width > TradePosition.side
    let tile = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: 8, yRadius: 8)
    let top = press != nil ? Self.rgb(45, 16, 22)
      : (expanded ? Self.rgb(79, 28, 36) : Self.rgb(48, 25, 32))
    NSGradient(starting: top, ending: Self.rgb(14, 10, 14))?.draw(in: tile, angle: 90)
    (expanded ? Self.rgb(245, 103, 99) : Self.rgb(163, 61, 66)).setStroke()
    tile.stroke()

    // Keep the mark anchored while the label expands on either side.
    let side = TradePosition.side
    let x = growLeft ? bounds.width - side : 0
    Self.drawMark(at: NSPoint(x: x + 3, y: 3), side: side - 6)
    if expanded {
      let label = attributedTitle
      let center = (growLeft ? 0 : side) + (bounds.width - side) / 2
      label.draw(at: NSPoint(x: center - label.size().width / 2, y: bounds.midY - label.size().height / 2))
    }
  }

  private static func rgb(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) -> NSColor {
    NSColor(srgbRed: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
  }

  // Same 64-unit silhouette as assets/app-icon.svg, without the icon's outer tile.
  private static func drawMark(at origin: NSPoint, side: CGFloat) {
    func point(_ x: CGFloat, _ y: CGFloat) -> NSPoint {
      NSPoint(x: origin.x + x * side / 64, y: origin.y + y * side / 64)
    }
    let body = NSBezierPath()
    body.move(to: point(32, 5))
    body.curve(to: point(55, 26), controlPoint1: point(46, 5), controlPoint2: point(55, 13))
    body.curve(to: point(40, 55), controlPoint1: point(55, 39), controlPoint2: point(47, 49))
    body.curve(to: point(32, 61), controlPoint1: point(36, 58.5), controlPoint2: point(33.5, 61))
    body.curve(to: point(24, 55), controlPoint1: point(30.5, 61), controlPoint2: point(28, 58.5))
    body.curve(to: point(9, 26), controlPoint1: point(17, 49), controlPoint2: point(9, 39))
    body.curve(to: point(32, 5), controlPoint1: point(9, 13), controlPoint2: point(18, 5))
    body.close()
    NSGradient(colorsAndLocations: (rgb(255, 111, 95), 0), (rgb(238, 42, 57), 0.58),
               (rgb(158, 11, 37), 1))?.draw(in: body, angle: 56)
    rgb(24, 9, 15).set()
    let eyes = NSBezierPath()
    for sign: CGFloat in [-1, 1] {
      eyes.move(to: point(32 + sign * 16.5, 21.5))
      eyes.line(to: point(32 + sign * 2.5, 26))
      eyes.line(to: point(32 + sign * 6, 36))
      eyes.line(to: point(32 + sign * 18.5, 30.5))
      eyes.close()
    }
    eyes.fill()
    let mouth = NSBezierPath()
    mouth.move(to: point(25, 42))
    mouth.line(to: point(32, 53))
    mouth.line(to: point(39, 42))
    mouth.lineWidth = 6.5 * side / 64
    mouth.stroke()
  }

  func restore(on screen: NSScreen) {
    press = nil
    dragging = false
    let location = TradePosition.resolve(fallback: screen)
    place(location.origin, on: location.screen)
  }

  private func place(_ point: NSPoint, on screen: NSScreen) {
    area = screen.visibleFrame
    logoOrigin = NSPoint(x: min(max(point.x, area.minX), area.maxX - 30),
                         y: min(max(point.y, area.minY), area.maxY - 30))
    setExpanded(false)
  }

  override func mouseDown(with event: NSEvent) {
    press = (NSEvent.mouseLocation, logoOrigin)
    dragging = false
  }

  override func mouseDragged(with event: NSEvent) {
    guard let press else { return }
    let pointer = NSEvent.mouseLocation
    let dx = pointer.x - press.pointer.x, dy = pointer.y - press.pointer.y
    guard dragging || hypot(dx, dy) >= 4,
      let screen = NSScreen.screens.first(where: { $0.frame.contains(pointer) }) else { return }
    dragging = true
    place(NSPoint(x: press.origin.x + dx, y: press.origin.y + dy), on: screen)
  }

  override func mouseUp(with event: NSEvent) {
    guard press != nil else { return }
    press = nil
    let inside = bounds.contains(convert(event.locationInWindow, from: nil))
    if dragging {
      dragging = false
      TradePosition.save(logoOrigin)
      setExpanded(inside)
    } else if inside {
      sendAction(action, to: target)
    } else {
      setExpanded(false)
    }
  }

  override func mouseEntered(with event: NSEvent) {
    super.mouseEntered(with: event)
    if press == nil { setExpanded(true) }
  }

  override func mouseExited(with event: NSEvent) {
    super.mouseExited(with: event)
    if press == nil { setExpanded(false) }
  }

  private func setExpanded(_ expanded: Bool) {
    guard let panel = window else { return }
    growLeft = logoOrigin.x - 58 >= area.minX
    let frame = NSRect(x: logoOrigin.x - (expanded && growLeft ? 58 : 0),
                       y: logoOrigin.y, width: expanded ? 88 : 30, height: 30)
    needsDisplay = true
    if panel.frame != frame { panel.setFrame(frame, display: true) }
  }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    if #available(macOS 11, *) {
      completionHandler([.banner, .sound])
    } else {
      completionHandler([.alert, .sound])
    }
  }
}

// Read one game-window crop only. Never persist pixels or send OCR text to a pricing service.
enum RuneshapeCapture {
  @MainActor static func read(_ app: NSRunningApplication) async -> ([String], String) {
    guard CGPreflightScreenCaptureAccess() else { return ([], "") }
    guard let point = CGEvent(source: nil)?.location else { return ([], "Move the pointer over the reward list and try again.") }
    do {
      let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
      guard app.isActive, let window = content.windows.filter({
        $0.owningApplication?.processID == app.processIdentifier && $0.frame.contains(point)
          && $0.frame.width >= 320 && $0.frame.height >= 240
      }).max(by: { $0.frame.width * $0.frame.height < $1.frame.width * $1.frame.height })
      else { return ([], "Move the pointer inside the PoE 2 game window and scan again.") }
      // The combinations panel is anchored to the left of the game, independent
      // of the pointer. Capture the game window without its shadow, excluding overlays.
      let filter = SCContentFilter(desktopIndependentWindow: window)
      let config = SCStreamConfiguration()
      config.showsCursor = false
      config.ignoreShadowsSingleWindow = true
      config.width = Int(window.frame.width * CGFloat(filter.pointPixelScale))
      config.height = Int(window.frame.height * CGFloat(filter.pointPixelScale))
      let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
      do {
        let rows = try await Task.detached { try await recognize(image) }.value
        return (rows, "")
      } catch {
        return ([], "The game window was captured, but text recognition failed. Try again.")
      }
    } catch { return ([], "Could not capture PoE 2. Check Screen Recording for this build and reopen ExileWorth.") }
  }

  // All brightness checks on the same panel share a single rendering.
  // Release it before starting the next Vision request.
  private static func strips(_ image: CGImage, locatingPanel: Bool = false) -> [CGRect] {
    let w = image.width, h = image.height
    guard let ctx = CGContext(data:nil, width:w, height:h, bitsPerComponent:8, bytesPerRow:w*4, space:CGColorSpaceCreateDeviceRGB(), bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else { return [] }
    ctx.draw(image, in:CGRect(x:0,y:0,width:w,height:h))
    return withExtendedLifetime(ctx) {
      let bytes = ctx.data!.assumingMemoryBound(to:UInt8.self)
      func bands(_ row: UInt8, _ bright: UInt8) -> [CGRect] {
        strips(bytes, width: w, height: h, rowLimit: row, brightLimit: bright)
      }
      if locatingPanel {
        let bright = bands(190, 175)
        return bright.count >= 3 ? bright : bands(165, 150)
      }
      var boxes = bands(202, 213)
      if boxes.count < 4 {
        let dim = bands(185, 190)
        if dim.count >= 4 { boxes = dim }
      }
      let shaded = bands(190, 175)
      return shaded.count > boxes.count && shaded.count >= 3 ? shaded : boxes
    }
  }

  private static func strips(_ bytes: UnsafePointer<UInt8>, width w: Int, height h: Int,
                             rowLimit: UInt8, brightLimit: UInt8) -> [CGRect] {
    let half = max(12, Int((Double(min(w,h))/32).rounded()))
    guard w > half*2, h >= 40 else { return [] }
    typealias Band = (start:Int, end:Int)
    var best:[Band] = [], center = 0, size = 0, score = 0.0
    // Match the repeated parchment gutters, including double-height Saga rows.
    let required = Int(ceil(Double(half) * 0.56))
    for x in stride(from:half,to:w-half,by:half) {
      var runs:[Band] = [], top = -1
      for y in 0...h {
        var hits = 0
        if y < h {
          // Sampling every other pixel gives exactly `half` samples.
          // Stop once the remaining samples cannot affect the decision.
          var misses = 0
          for i in stride(from:x-half,to:x+half,by:2) {
            if bytes[(y*w+i)*4+1] >= rowLimit {
              hits += 1
              if hits >= required { break }
            } else {
              misses += 1
              if misses > half - required { break }
            }
          }
        }
        if hits >= required {
          if top < 0 { top = y }
        } else if top >= 0 {
          if let last = runs.last, top-last.end <= 3 { runs[runs.count-1].end = y }
          else { runs.append((top,y)) }
          top = -1
        }
      }
      for length in Set(runs.map { $0.end-$0.start }).sorted() where length >= 14 && length*100 <= h*13 {
        var group:[Band] = [], value = 0.0
        for band in runs {
          let n = band.end-band.start
          if n*100 < length*76 || n*100 > length*223 { continue }
          if let prev = group.last, (band.start-prev.end)*100 > length*62 { group = []; value = 0 }
          group.append(band)
          // Prefer whole rows over bright fragments above and below the text.
          value += Double(min(n, length)) * (abs(n-length)*100 < length*14 ? 1.5 : 1)
          if group.count >= 3 && group.count <= 32 && value > score {
            best = group; score = value; size = length; center = x
          }
        }
      }
    }
    let step = max(4,Int((Double(size)/5).rounded()))
    return best.compactMap { band in
      func bright(_ x:Int) -> Bool {
        var n = 0, hits = 0
        for y in stride(from:band.start,to:band.end,by:2) {
          for i in stride(from:x,to:min(w,x+step),by:2) {
            if bytes[(y*w+i)*4+1] > brightLimit { hits += 1 }
            n += 1
          }
        }
        return hits*5 > n*2
      }
      var left = center, right = center
      while right < w && bright(right) { right += step }
      while left > step && bright(left-step) { left -= step }
      guard (right-left)*10 >= size*28 else { return nil }
      let y = (band.end-band.start)*100 > size*148 ? band.end-size : band.start
      left = max(0,left-size)
      return CGRect(x:left,y:y,width:min(w,right+step)-left,height:band.end-y)
    }
  }

  private static func retry(_ crop:CGImage) -> CGImage? {
    let w = crop.width*2, h = crop.height*2
    guard let ctx = CGContext(data:nil,width:w,height:h,bitsPerComponent:8,bytesPerRow:w,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:0) else { return nil }
    ctx.interpolationQuality = .high
    ctx.draw(crop,in:CGRect(x:0,y:0,width:w,height:h))
    let bytes = ctx.data!.assumingMemoryBound(to:UInt8.self)
    for i in 0..<(w*h) { bytes[i] = UInt8(clamping:(Int(bytes[i])-157)*4) }
    return ctx.makeImage()
  }

  // Normalize the parchment's text column to a consistent character height.
  // This pass excludes the glyphs and does not rely on finding bright gutters.
  private static func rewardColumn(_ image: CGImage) -> [String] {
    let h = image.height
    let rect = CGRect(x: h*17/100, y: h/9, width: h*34/100, height: h*8/10)
    guard let column = image.cropping(to: rect),
          let ctx = CGContext(data: nil, width: 850, height: 2000, bitsPerComponent: 8,
            bytesPerRow: 850, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0) else { return [] }
    ctx.interpolationQuality = .high
    ctx.draw(column, in: CGRect(x: 0, y: 0, width: 850, height: 2000))
    let pixels = ctx.data!.assumingMemoryBound(to: UInt8.self)
    for i in 0..<850*2000 { pixels[i] = UInt8(clamping: (Int(pixels[i])-100)*5) }
    guard let sample = ctx.makeImage() else { return [] }
    return (try? scan(sample, fast: true, columnOnly: true)) ?? []
  }

  // Cache only text and a digest of a complete strip. Never retain a game image.
  private final class StripCache: @unchecked Sendable {
    let entries = NSCache<NSString, NSArray>()
    init() { entries.countLimit = 192 }
  }
  private static let stripCache = StripCache()
  private static func fingerprint(_ image: CGImage) -> String? {
    let w = image.width, h = image.height
    if let ctx = CGContext(data:nil, width:w, height:h, bitsPerComponent:8, bytesPerRow:w*4,
      space:CGColorSpaceCreateDeviceRGB(), bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) {
      ctx.draw(image, in:CGRect(x:0,y:0,width:w,height:h))
      let bytes = UnsafeRawBufferPointer(start:ctx.data!, count:w*h*4)
      var hash = SHA256()
      hash.update(bufferPointer: bytes)
      let digest = hash.finalize()
      return "\(w)-\(h)-\(digest)"
    }
    return nil
  }

  private static func imageKey(_ image: CGImage, mode: String, digest: String? = nil) -> NSString? {
    (digest ?? fingerprint(image)).map { "\(mode)-\($0)" as NSString }
  }

  private static func stripText(_ image: CGImage, mode: String, request: VNRecognizeTextRequest) -> [String] {
    let key = imageKey(image, mode:mode)
    if let key, let words = stripCache.entries.object(forKey:key) as? [String] { return words }
    do { try VNImageRequestHandler(cgImage:image).perform([request]) } catch { return [] }
    var observations = request.results ?? []
    if mode != "gem" { observations.sort { $0.boundingBox.minX < $1.boundingBox.minX } }
    let words = observations.compactMap { $0.topCandidates(1).first?.string }
    if let key, !words.isEmpty { stripCache.entries.setObject(words as NSArray, forKey:key) }
    return words
  }

  // The last gutter may fade, so retain the full height of the final label.
  private static func gemLabels(_ image: CGImage, bands: [CGRect]) -> [String] {
    let heights = bands.map { $0.height }.sorted()
    let typical = heights[heights.count / 4]
    return bands.compactMap { band in
      let h = max(typical, band.height)
      let width = min(band.maxX, 10*h)
      let rect = CGRect(x: band.maxX-width, y: band.minY-2, width: width, height: h+6)
      guard let crop = image.cropping(to: rect) else { return nil }
      let request = VNRecognizeTextRequest()
      request.recognitionLevel = .fast
      request.usesLanguageCorrection = false
      for text in stripText(crop, mode:"gem", request:request) {
        let label = text.replacingOccurrences(of: #"^(Skill(?: Level \d{1,2})?|Support)[.:=;\-]+\s*"#,
          with: "$1: ", options: .regularExpression)
        if label == "Verisium Pile" || label.hasPrefix("Skill: ") || label.hasPrefix("Skill Level ") || label.hasPrefix("Support: ") { return label }
      }
      return nil
    }
  }

  private static func stackKey(_ line: String) -> String {
    line.lowercased().replacingOccurrences(of: "×", with: "x")
      .replacingOccurrences(of: " ", with: "")
      .replacingOccurrences(of: "^[il]x", with: "1x", options: .regularExpression)
  }

  // A longer alternate read can still drop a complete tier or its quantity.
  private static func preservesOrbStacks(_ rows: [String], in alternate: [String]) -> Bool {
    let keys = Set(alternate.map(stackKey))
    return rows.map(stackKey).allSatisfy {
      $0.range(of: #"^[1-9]\d{0,3}x(?:perfect|greater|lesser)(?:[a-z]+orb|orbof[a-z]+)$"#,
               options: .regularExpression) == nil || keys.contains($0)
    }
  }

  // Check the source crop and target dimensions before enlarging the
  // text. Identical crops can reuse labels without rebuilding the mask.
  private static func contrastLabels(_ image: CGImage, scale: CGFloat, digest: String? = nil) -> [String]? {
    let w = Int(CGFloat(image.width) * scale), h = Int(CGFloat(image.height) * scale)
    let key = imageKey(image, mode: "contrast-\(w)-\(h)", digest: digest)
    if let key, let labels = stripCache.entries.object(forKey: key) as? [String] { return labels }
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
      bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0) else { return nil }
    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    let bytes = ctx.data!.assumingMemoryBound(to: UInt8.self)
    for i in 0..<w*h { bytes[i] = UInt8(clamping: (Int(bytes[i]) - 100) * 5) }
    guard let mask = ctx.makeImage(),
          let labels = try? readPanel(mask, fast: true, columnOnly: true) else { return nil }
    if let key, labels.count >= 2 { stripCache.entries.setObject(labels as NSArray, forKey: key) }
    return labels
  }

  private static func currencyRows(_ image: CGImage, bands: [CGRect], edge: Int) -> [String]? {
    guard bands.count >= 3, let first = bands.first, let last = bands.last else { return nil }
    let height = bands.map { $0.height }.sorted()[bands.count / 2]
    let left = max(0, CGFloat(edge) - 14 * height)
    // Faded gutters can hide the last few bands from the geometry pass.
    let rect = CGRect(x: left, y: first.minY - height, width: CGFloat(edge) - left,
      height: last.maxY - first.minY + height * 5)
    guard let column = image.cropping(to: rect) else { return nil }
    // At roughly 95 pixels per parchment row, Vision keeps the thin strokes
    // in Whetstone and Etcher. Bound the allocation for unusually long lists.
    let scale = min(95 / height, 4096 / CGFloat(column.height))
    guard let labels = contrastLabels(column, scale: scale),
          labels.count >= bands.count, Set(labels).count == labels.count else { return nil }
    // Only short-circuit on complete currency stacks. Keep the tooltip
    // and individual strip passes for mixed lists, gems and uncertain text.
    // Leave OCR spelling as read. The pricing layer checks the entire
    // name against the league catalogue and flags any repaired spelling.
    let quality = #"(?:Black[a-z]+s Wh[a-z]+|Arcan[a-z]+s E[a-z]+|Ar[a-z]+s Scrap|Glassblowers Bauble|Gemcutters Prism)"#
    let orb = #"(?:Greater |Perfect )?(?:(?:Chaos|Regal|Exalted) Orb|Orb of (?:Transmutation|Augmentation))"#
    let currency = #"^[1-9]\d{0,3}\s*[x×]\s*(?:"# + quality + "|" + orb + "|Divine Orb|Vaal Orb|Orb of (?:Chance|Alchemy|Annulment))$"
    guard labels.allSatisfy({ label in
      let text = label.replacingOccurrences(of: "['’]", with: "", options: .regularExpression)
      return text.range(of: currency, options: [.regularExpression, .caseInsensitive]) != nil
    }) else { return nil }
    return ["#visible=" + String(labels.count)] + labels
  }

  // A bare multiplication mark can resemble part of a digit. Check the
  // same row and full rune name, never a separate offer of that rune.
  private static func checkedRune(_ chosen: String, against missing: String) -> String {
    guard missing.hasPrefix("?x "), missing.localizedCaseInsensitiveContains("rune"),
          let split = chosen.firstIndex(where: { "xX×".contains($0) }),
          let count = Int(chosen[..<split].trimmingCharacters(in: .whitespaces)), count > 1,
          stackKey(chosen) == String(count) + stackKey(missing).dropFirst() else { return chosen }
    return missing
  }

  private static func checkedRuneCounts(_ chosen: [String], against other: [String]) -> [String] {
    guard other.contains(where: { $0.hasPrefix("?x ") }) else { return chosen }
    let offset = other.first?.hasPrefix("#visible=") == true ? 1 : 0
    guard chosen.count == other.count - offset else { return chosen }
    return chosen.enumerated().map { checkedRune($0.element, against: other[$0.offset + offset]) }
  }

  // Contrast can erase a thin leading digit. Prefer the existing complete
  // read only if every name and every still-visible count agrees in order.
  private static func preferOriginalCounts(_ original: [String], over alternate: [String], bands: Int) -> Bool {
    guard alternate.count == bands, alternate.contains(where: { $0.hasPrefix("?x ") }) else { return false }
    let rows = original.filter { !$0.hasPrefix("#") }
    guard rows.count == bands else { return false }
    var seen = Set<String>()
    for (row, other) in zip(rows, alternate) {
      let full = stackKey(row), masked = stackKey(other)
      guard let prefix = full.range(of: #"^[1-9]\d{0,3}x"#, options: .regularExpression) else { return false }
      let name = String(full[prefix.upperBound...])
      guard !name.isEmpty, seen.insert(name).inserted,
            masked == full || masked == "?x" + name else { return false }
    }
    return true
  }

  // Fast Vision sometimes omits the entire count on short orb names. Try
  // one accurate column only for incomplete long lists. Model initialization
  // can take seconds, so bound the wait and allow only one outstanding retry.
  private static let columnSlot = DispatchSemaphore(value: 1)

  private static func completeCurrencyPage(_ panel: CGImage, digest: String?, bands: Int,
                                           rows: [String]) -> [String]? {
    let known = rows.filter { !$0.hasPrefix("#") }.map(stackKey)
    func currency(_ key: String) -> Bool {
      key.range(of: #"^[1-9]\d{0,3}x(?:(?:perfect|greater|lesser)?(?:[a-z]+orb|orbof[a-z]+)|mirrorofkalandra)$"#,
                options: .regularExpression) != nil
    }
    guard bands >= 7, known.count >= 2, known.count < bands, known.allSatisfy(currency),
          columnSlot.wait(timeout: .now()) == .success else { return nil }
    let done = DispatchSemaphore(value: 0)
    let result = OSAllocatedUnfairLock(initialState: [String]())
    DispatchQueue.global(qos: .userInitiated).async {
      defer { columnSlot.signal(); done.signal() }
      if let labels = try? scan(panel, fast: false, columnOnly: true, digest: digest) {
        result.withLock { $0 = labels }
      }
    }
    guard done.wait(timeout: .now() + .milliseconds(250)) == .success else { return nil }
    let labels = result.withLock { $0 }
    let keys = Set(labels.map(stackKey))
    guard labels.count == bands, keys.count == bands, keys.allSatisfy(currency),
          keys.isSuperset(of: known) else { return nil }
    return ["#visible=" + String(bands)] + labels
  }

  static func recognize(_ image: CGImage) async throws -> [String] {
    // The accurate Vision model can fail to initialize while the game is running.
    // Retry the list independently of tooltips and other text. Fast Vision
    // can miss a whole line even when it finds several valid names.
    // Find the list edge even in windowed mode and on cropped captures.
    // Keep image processing local to the parchment, away from overlay prices.
    let bands = strips(image, locatingPanel: true)
    let edges = bands.map { Int($0.maxX) }.sorted()
    let width = edges.count >= 3 ? edges[edges.count / 2] : Int(Double(image.height) * 0.54)
    // Drain temporary Vision and Core Graphics objects before full-panel OCR.
    let currency = autoreleasepool { currencyRows(image, bands: bands, edge: width) }
    if let currency { return currency }
    if image.width > width, (edges.count >= 3 || image.width > image.height),
       let panel = image.cropping(to: CGRect(x: 0, y: 0, width: width, height: image.height)) {
      // The two reads are independent. Keep the same priority and checks
      // regardless of which Vision request finishes first.
      let digest = fingerprint(panel)
      async let alternate = edges.count >= 3
        ? contrastLabels(panel, scale: width < 750 ? 1.5 : 1.0, digest: digest) : nil
      if let narrow = try? scan(panel, fast: true, digest: digest) {
        if edges.count >= 3 {
          if let complete = completeCurrencyPage(panel, digest: digest, bands: bands.count, rows: narrow) {
            return complete
          }
          if narrow.contains(where: { $0.hasPrefix("Skill") || $0.hasPrefix("Support") }) {
            let labels = gemLabels(image, bands: bands)
            if labels.count == bands.count { return ["#visible=" + String(labels.count)] + labels }
          }
          if let labels = await alternate, labels.count >= 2,
             preservesOrbStacks(narrow, in: labels),
             labels.count >= narrow.filter({ !$0.hasPrefix("#") }).count {
            if preferOriginalCounts(narrow, over: labels, bands: bands.count) {
              return narrow
            }
            return checkedRuneCounts(labels, against: narrow)
          }
        }
        let column = rewardColumn(panel)
        let count = narrow.filter { !$0.hasPrefix("#") }.count
        // Do not combine alternate OCR spellings as separate offers.
        if column.count >= 2 && column.count > count && preservesOrbStacks(narrow, in: column) { return column }
        if count >= 2 { return narrow }
      }
    }
    if let quick = try? scan(image, fast: true), quick.filter({ !$0.hasPrefix("#") }).count >= 2 {
      return quick
    }
    return try scan(image, fast: false)
  }

  private static func scan(_ image: CGImage, fast: Bool, columnOnly: Bool = false, digest: String? = nil) throws -> [String] {
    let key = imageKey(image, mode:"panel-\(fast)-\(columnOnly)", digest: digest)
    if let key, let rows = stripCache.entries.object(forKey:key) as? [String] { return rows }
    let rows = try autoreleasepool { try readPanel(image, fast:fast, columnOnly:columnOnly) }
    if let key, rows.filter({ !$0.hasPrefix("#") }).count >= 2 {
      stripCache.entries.setObject(rows as NSArray, forKey:key)
    }
    return rows
  }

  private static func readPanel(_ image: CGImage, fast: Bool, columnOnly: Bool) throws -> [String] {
    @Sendable func reader() -> VNRecognizeTextRequest {
      let request = VNRecognizeTextRequest()
      request.recognitionLanguages = ["en-US"]
      request.usesLanguageCorrection = false
      if fast {
        request.recognitionLevel = .fast
      } else if !columnOnly, let cpu = try? request.supportedComputeStageDevices[.main]?.first(where: {
        if case .cpu = $0 { return true }
        return false
      }) {
        request.setComputeDevice(cpu, for: .main)
      }
      return request
    }
    // Release the full-image Vision objects before reading individual
    // rows. Only the original text and positions are needed from here.
    let recognized: [(CGRect, String)] = try autoreleasepool {
      let request = reader()
      try VNImageRequestHandler(cgImage: image).perform([request])
      return (request.results ?? []).compactMap { obs in
        guard let text = obs.topCandidates(1).first?.string else { return nil }
        return (obs.boundingBox, text)
      }
    }
    let lines = recognized.map { $0.1 }
    let header = lines.contains { $0.localizedCaseInsensitiveContains("shape combinations") }
    func bareMark(_ line: String) -> Bool {
      line.first.map { "xX×".contains($0) } == true && line.dropFirst().first == " "
    }
    func reward(_ raw:String) -> String? {
      let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: #"(\))\s*['’]$"#, with: "$1", options: .regularExpression)
      if line == "Verisium Pile" || line.range(of: #"^(?:([1-9][0-9]{0,3}|[Il])\s*[xX×]\s*|(?:Skill(?: Level \d{1,2})?|Support):\s*)[A-Za-z][A-Za-z'’ :\-0-9()]{2,75}$"#, options: [.regularExpression, .caseInsensitive]) != nil {
        return line
      }
      // Vision sometimes separates the stack count from the name.
      // Never assume a quantity for these rows or standalone tooltip titles.
      if header || (bareMark(line) && line.localizedCaseInsensitiveContains("rune")), line != line.uppercased(),
         line.range(of: #"^(?:[xX×]\s*)?(?:(?:Greater |Perfect |Lesser )?[A-Za-z]+ Rune|Rune of (?:the )?[A-Za-z]+|Thane [A-Za-z]+['’]?s Rune of [A-Za-z]+|(?:Perfect |Greater |Lesser )?(?:Chaos Orb|Exalted Orb|Orb of (?:Augmentation|Transmutation))|[A-Za-z]+(?:['’]s| s)? Saga(?: [Il])?)$"#, options: .regularExpression) != nil {
        return "?x " + line.replacingOccurrences(of: #"^[xX×]\s+"#, with: "", options: .regularExpression)
      }
      return nil
    }
    if columnOnly { return Array(lines.compactMap(reward).prefix(48)) }
    let boxes = strips(image)
    // Classify each observation once, in Vision order. Multiple bands
    // can examine it, including the inset title check below.
    let observations: [(CGPoint, String, Bool)] = recognized.compactMap { b, text in
      guard let label = reward(text) else { return nil }
      return (CGPoint(x:b.midX*CGFloat(image.width), y:(1-b.midY)*CGFloat(image.height)),
              label, label.hasPrefix("?x ") && bareMark(text.trimmingCharacters(in: .whitespaces)))
    }
    var rows = observations.map { $0.1 }
    // These first reads are independent. Limit Vision to two small
    // strips at a time and merge in screen order before deciding on retries.
    let mode = fast ? "fast" : "accurate"
    let parallel = fast && boxes.count >= 3 && ProcessInfo.processInfo.activeProcessorCount > 1
    let wordsByRow = OSAllocatedUnfairLock(
      initialState: [[String]](repeating: [], count: parallel ? boxes.count : 0)
    )
    if parallel {
      DispatchQueue.concurrentPerform(iterations: 2) { lane in
        for i in stride(from: lane, to: boxes.count, by: 2) {
          autoreleasepool {
            guard let crop = image.cropping(to: boxes[i]) else { return }
            let words = stripText(crop, mode: mode, request: reader())
            wordsByRow.withLock { $0[i] = words }
          }
        }
      }
    }
    for (index, box) in boxes.enumerated() {
      guard let crop = image.cropping(to:box) else { continue }
      let observation = observations.firstIndex { box.contains($0.0) }
      for pass in 0...1 {
        guard let sample = pass == 0 ? crop : retry(crop) else { continue }
        let raw = parallel && pass == 0
          ? wordsByRow.withLock { $0[index] }
          : stripText(sample, mode: mode, request: reader())
        let words = raw.map { $0.trimmingCharacters(in:.whitespaces) }
        var options = words
        if let index = words.firstIndex(where: {
          $0.range(of: #"^(?:[1-9]\d{0,3}|[Il])\s*[xX×]?$"#, options:.regularExpression) != nil
        }) {
          options.insert(words[index...].joined(separator:" "),at:0)
        }
        let candidates = options.compactMap(reward)
        guard let candidate = candidates.first(where: { !$0.hasPrefix("?x ") }) ?? candidates.first else { continue }
        if let i = observation {
          let old = observations[i].1
          if candidate.hasPrefix("?x "), !old.hasPrefix("?x ") {
            if words.contains(where: bareMark) { rows[i] = checkedRune(old, against: candidate) }
          } else if old.hasPrefix("?x ") {
            let parts = candidate.components(separatedBy: CharacterSet(charactersIn:"xX×"))
            guard parts.count >= 2, !candidate.hasPrefix("?"),
                  candidate.dropFirst(parts[0].count+1).trimmingCharacters(in:.whitespaces).lowercased() ==
                  old.dropFirst(3).lowercased() else { continue }
            rows[i] = observations[i].2 ? checkedRune(candidate, against: old) : candidate
          } else if candidate.lowercased().hasPrefix(old.lowercased()) {
            // A narrow crop can append the vertical border to a complete name.
            if old.localizedCaseInsensitiveContains(" Thane "), candidate.dropFirst(old.count).first == " " { break }
            rows[i] = candidate
          }
        } else if !rows.contains(candidate) {
          if pass == 0 && candidate.hasPrefix("?x ") { continue }
          rows.append(candidate)
        }
        break
      }
    }
    guard rows.count >= 2 || header else { return [] }
    if boxes.count >= 3 {
      // The inset heading can look like a fifth band above four long offers.
      let insetTitle = boxes.count >= 4 && boxes[0].minX > boxes[1].minX + boxes[0].height &&
        rows.count == boxes.count - 1 && rows.allSatisfy { $0.localizedCaseInsensitiveContains(" Thane ") } &&
        !observations.contains { boxes[0].contains($0.0) }
      rows.insert("#visible=" + String(boxes.count - (insetTitle ? 1 : 0)), at:0)
    }
    var result = Array(rows.prefix(48))
    // Only pair a level with its own tooltip title. Never use the required character level.
    for (index, line) in lines.enumerated() where line == line.uppercased() && line.count >= 4 {
      let nearby = lines.dropFirst(index + 1).prefix(10)
      if let level = nearby.first(where: { $0.range(of: #"^LEVEL:\s*([1-9]|1[0-9]|20)$"#, options: .regularExpression) != nil }),
         let i = result.firstIndex(where: { $0.lowercased() == "skill: " + line.lowercased() }) {
        result[i] = "Skill Level " + level.filter(\.isNumber) + ": " + line
      }
      if nearby.first?.lowercased() == "support", rows.contains(where: { $0.hasPrefix("Support:") }) {
        result.append("Support: " + line)
      }
    }
    return result
  }
}
