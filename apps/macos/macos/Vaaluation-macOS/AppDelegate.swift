import Cocoa
import UserNotifications

final class AppDelegate: NSObject, NSApplicationDelegate {
  private var reactHost: ReactHost?
  private var statusItemController: StatusItemController?
  private var settingsWindowController: SettingsWindowController?
  private var overlayController: OverlayWindowController?
  private var tradeLauncher: NSPanel?
  private var activationObserver: NSObjectProtocol?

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

    if CommandLine.arguments.contains("--with-game") && SettingsStore.shared.onboardingCompleted {
      return
    }
    let route = SettingsStore.shared.onboardingCompleted ? "home" : "onboarding"
    showSettingsWindow(route: route)
  }

  /// Reopen the desktop window when the user clicks the Dock icon.
  func applicationShouldHandleReopen(
    _ sender: NSApplication,
    hasVisibleWindows flag: Bool
  ) -> Bool {
    showSettingsWindow(route: "home")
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
      let persistent = action == "priceCheckPersistent"
      ClipboardService.shared.triggerGameCopy(timeoutMs: 600) { result in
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
          HomeActivity.shared.checked(copied.game)
          VLEventsModule.emitItemCopied(
            text: copied.text, persistent: persistent, game: copied.game, switched: switched)
          self.showOverlay(pinned: persistent)
        case .failure(let error):
          LogStore.shared.append(
            level: "warn",
            scope: "price-check",
            message: error.message
          )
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
