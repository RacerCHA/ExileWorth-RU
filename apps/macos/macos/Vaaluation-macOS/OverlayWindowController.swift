import Cocoa

struct RewardPages {
  private var saved: [String] = []
  private var league: String?
  private var process: Int32 = 0
  private var expires: TimeInterval = 0
  private(set) var scans = 0

  private static func key(_ row: String) -> String {
    row.lowercased().replacingOccurrences(of: "’", with: "'").replacingOccurrences(of: "×", with: "x")
      .replacingOccurrences(of: #"^[il]x\s"#, with: "1x ", options: .regularExpression)
  }

  // Vision can return a column of labels without a visible-row hint.
  private static func isList(_ page: [String]) -> Bool {
    let labels = page.filter { !$0.hasPrefix("#") && !$0.isEmpty }
    return labels.count >= 3 || (labels.count >= 2 && page.contains {
      $0.hasPrefix("#visible=") && (Int($0.dropFirst(9)) ?? 0) >= 3
    })
  }

  var hasList: Bool { Self.isList(saved) }

  func canContinue(league: String?, process: Int32,
                   now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> Bool {
    self.league == league && self.process == process && now < expires && hasList
  }

  mutating func appendScroll(_ page: [String], league: String?, process: Int32,
                             now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> [String]? {
    guard canContinue(league: league, process: process, now: now), Self.isList(page) else { return nil }
    let known = Set(saved.map(Self.key))
    guard page.contains(where: { !$0.hasPrefix("#") && !$0.isEmpty && !known.contains(Self.key($0)) }) else { return nil }
    return add(page, pinned: true, league: league, process: process, now: now)
  }

  mutating func add(_ page: [String], pinned: Bool, league: String?, process: Int32,
                    now: TimeInterval = ProcessInfo.processInfo.systemUptime) -> [String] {
    if !pinned || league != self.league || process != self.process || now >= expires {
      self = RewardPages()
    }
    if page.isEmpty {
      return saved.isEmpty ? [] : ["#retry"] + saved
    }
    self.league = league
    self.process = process
    expires = now + 300
    scans += 1
    // Overlapping pages cannot safely be summed. Keep the largest visible count as a floor.
    let all = saved + page
    let visible = all.filter { $0.hasPrefix("#visible=") }.compactMap { Int($0.dropFirst(9)) }.max() ?? 0
    var seen = Set<String>()
    saved = ["#visible=\(visible)"] + all.filter { !$0.hasPrefix("#visible=") && seen.insert(Self.key($0)).inserted }
    return scans > 1 ? ["#scans=\(scans)"] + saved : saved
  }
}

/// Hosts the compact React Native overlay inside a blurred glass panel.
final class OverlayWindowController: NSWindowController, NSWindowDelegate {
  private static let defaultSize = NSSize(width: 380, height: 320)
  private static let cornerRadius: CGFloat = 15

  /// Where a newly shown panel is placed.
  enum Anchor {
    /// Beside the pointer — right for a price check, where the user is
    /// already looking at the item they hovered.
    case cursor
    /// Expand from the saved launcher position, including for automatic whispers.
    case trades
  }

  private var anchor: Anchor = .cursor

  private var clickOutsideMonitor: Any?
  private var escapeMonitor: Any?
  private var appSwitchObserver: NSObjectProtocol?
  var onVisibilityChange: (() -> Void)?
  private(set) var isPinned = false
  /// True while a pinned panel is put away because another app is in front.
  /// It comes back, unchanged, when the game (or ExileWorth) is in front again.
  private var awayFromGame = false

  /// Whether the overlay belongs on screen with this app in front: the game,
  /// or ExileWorth itself (dragging the panel, typing a reply).
  private static func belongs(with app: NSRunningApplication?) -> Bool {
    guard let app else { return true }
    return GameLocator.isGame(app) || app.processIdentifier == ProcessInfo.processInfo.processIdentifier
  }

  init(reactHost: ReactHost) {
    let panel = OverlayPanel(
      contentRect: NSRect(origin: .zero, size: Self.defaultSize)
    )

    // Background blur is what makes the panel read as glass rather than a
    // flat dark rectangle over the game.
    // Background blur, with the design's gradient laid over it at high
    // opacity: the panel reads as glass while the game stays dim enough that
    // it never competes with the numbers.
    let effect = NSVisualEffectView(
      frame: NSRect(origin: .zero, size: Self.defaultSize)
    )
    effect.material = .hudWindow
    effect.blendingMode = .behindWindow
    effect.state = .active
    effect.autoresizingMask = [.width, .height]
    effect.wantsLayer = true

    let gradient = CAGradientLayer()
    gradient.frame = effect.bounds
    // Kept faint: React paints the panel tint, so this only deepens the
    // bottom edge the way the design's vertical gradient does.
    gradient.colors = [
      NSColor(calibratedRed: 0.075, green: 0.055, blue: 0.066, alpha: 0.25).cgColor,
      NSColor(calibratedRed: 0.039, green: 0.031, blue: 0.035, alpha: 0.45).cgColor,
    ]
    gradient.startPoint = CGPoint(x: 0.5, y: 1)
    gradient.endPoint = CGPoint(x: 0.5, y: 0)
    gradient.autoresizingMask = [.layerWidthSizable, .layerHeightSizable]
    effect.layer?.addSublayer(gradient)

    effect.layer?.cornerRadius = Self.cornerRadius
    effect.layer?.masksToBounds = true
    effect.layer?.borderWidth = 1
    effect.layer?.borderColor = NSColor(
      calibratedRed: 1, green: 1, blue: 1, alpha: 0.13
    ).cgColor

    let rootView = reactHost.makeRootView(
      moduleName: "ExileWorthOverlay",
      initialProps: [:]
    )
    rootView.frame = effect.bounds
    rootView.autoresizingMask = [.width, .height]
    // Let the blur show through the React content.
    rootView.wantsLayer = true
    rootView.layer?.backgroundColor = NSColor.clear.cgColor
    if let rctRootView = rootView as? NSView & CALayerDelegate {
      rctRootView.setValue(NSColor.clear, forKey: "backgroundColor")
    }
    effect.addSubview(rootView)

    panel.contentView = effect
    super.init(window: panel)
    panel.delegate = self
    VLOverlayModule.controller = self

    // The overlay is part of the game: switching to another app puts it
    // away, and switching back brings a pinned panel (such as Trades) back
    // where it was.
    appSwitchObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { [weak self] note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      self?.followFrontApp(app)
    }
  }

  private func followFrontApp(_ app: NSRunningApplication?) {
    guard let panel = window else { return }
    if isPinned, let id = app?.bundleIdentifier, ["com.apple.screencaptureui", "com.apple.Screenshot"].contains(id) { return }
    if Self.belongs(with: app) {
      guard awayFromGame else { return }
      awayFromGame = false
      panel.orderFrontRegardless()
      syncRewardScrolling()
    } else if panel.isVisible {
      stopRewardScrolling()
      if isPinned {
        awayFromGame = true
        panel.orderOut(nil)
      } else {
        hide()
      }
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  /// Opens the overlay at the position for the requested tab.
  func show(pinned: Bool, anchor: Anchor = .cursor) {
    guard let panel = window as? OverlayPanel else { return }
    defer { onVisibilityChange?() }
    isPinned = pinned
    position(for: anchor, opening: true)
    installMonitors()
    VLEventsModule.emitOverlayState(visible: true, pinned: pinned)
    // A trade request that arrives while another app is in front waits for
    // the game instead of appearing over that app.
    if pinned && !Self.belongs(with: NSWorkspace.shared.frontmostApplication) {
      awayFromGame = true
      return
    }
    awayFromGame = false
    panel.orderFrontRegardless()
    syncRewardScrolling()
    // A nonactivating panel can still take keyboard focus from the game.
    // Let a click focus price fields instead of stealing the next copy shortcut.
    if anchor == .trades { panel.makeKey() }
  }

  var rewardPages = RewardPages()

  private var scrollMonitor: Any?
  private var scrollDelay: Task<Void, Never>?
  private var scrollRevision = 0
  private var readingScroll = false
  private var scrollReady = false

  func stopRewardScrolling() {
    if let scrollMonitor { NSEvent.removeMonitor(scrollMonitor) }
    scrollMonitor = nil
    scrollRevision &+= 1
    scrollDelay?.cancel()
    scrollDelay = nil
    scrollReady = false
  }

  private func syncRewardScrolling() {
    stopRewardScrolling()
    guard isPinned, anchor == .cursor, rewardPages.hasList, !awayFromGame else { return }
    // Observe wheel and trackpad motion delivered to the game. Never send input.
    scrollMonitor = NSEvent.addGlobalMonitorForEvents(matching: .scrollWheel) { [weak self] event in
      guard let self, event.scrollingDeltaY != 0, self.scrollGame() != nil else { return }
      self.scrollReady = false
      self.scrollDelay?.cancel()
      self.scrollDelay = Task { @MainActor [weak self] in
        do { try await Task.sleep(nanoseconds: 420_000_000) } catch { return }
        guard !Task.isCancelled else { return }
        self?.scrollReady = true
        self?.readNextPage()
      }
    }
  }

  private func scrollGame() -> NSRunningApplication? {
    guard isPinned, anchor == .cursor, !awayFromGame, let panel = window, panel.isVisible,
          !panel.frame.contains(NSEvent.mouseLocation),
          let app = NSWorkspace.shared.frontmostApplication, GameLocator.isGame(app),
          GameLocator.game(of: app) == "poe2", SettingsStore.shared.game == "poe2",
          rewardPages.canContinue(league: SettingsStore.shared.tradeLeague, process: app.processIdentifier)
    else { return nil }
    return app
  }

  private func readNextPage() {
    // A pause during Vision queues just the latest page behind the current read.
    guard scrollReady, !readingScroll else { return }
    scrollReady = false
    guard let app = scrollGame() else { return }
    readingScroll = true
    let revision = scrollRevision
    Task { @MainActor in
      defer {
        readingScroll = false
        readNextPage()
      }
      let (page, _) = await RuneshapeCapture.read(app)
      guard revision == scrollRevision, scrollGame()?.processIdentifier == app.processIdentifier,
            let combined = rewardPages.appendScroll(page, league: SettingsStore.shared.tradeLeague,
                                                    process: app.processIdentifier) else { return }
      VLEventsModule.emitItemCopied(text: "", persistent: true, game: "poe2", switched: false, rewards: combined)
    }
  }

  func hide(forCapture: Bool = false) {
    stopRewardScrolling()
    if !forCapture { rewardPages = RewardPages() }
    isPinned = false
    let wasAway = awayFromGame
    awayFromGame = false
    guard let panel = window, panel.isVisible || wasAway else { return }
    panel.orderOut(nil)
    removeMonitors()
    onVisibilityChange?()
    VLEventsModule.emitOverlayState(visible: false, pinned: isPinned)
  }

  func toggle(pinned: Bool) {
    if window?.isVisible == true || awayFromGame {
      hide()
    } else {
      show(pinned: pinned, anchor: anchor)
    }
  }

  func setPinned(_ pinned: Bool) {
    if !pinned { rewardPages = RewardPages() }
    isPinned = pinned
    syncRewardScrolling()
    VLEventsModule.emitOverlayState(visible: isVisible, pinned: pinned)
  }

  var isVisible: Bool { window?.isVisible == true || awayFromGame }

  private func positionNearCursor(_ panel: NSWindow) {
    let mouse = NSEvent.mouseLocation
    guard
      let screen = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) })
        ?? NSScreen.main
    else {
      return
    }

    let size = panel.frame.size
    let margin: CGFloat = 16
    // Prefer down-right of the cursor, flipping when that would clip.
    var origin = NSPoint(x: mouse.x + margin, y: mouse.y - size.height - margin)

    let visible = screen.visibleFrame
    if origin.x + size.width > visible.maxX {
      origin.x = mouse.x - size.width - margin
    }
    if origin.y < visible.minY {
      origin.y = mouse.y + margin
    }
    origin.x = min(max(origin.x, visible.minX), visible.maxX - size.width)
    origin.y = min(max(origin.y, visible.minY), visible.maxY - size.height)

    panel.setFrameOrigin(origin)
  }

  func position(for anchor: Anchor, opening: Bool = false) {
    self.anchor = anchor
    if !opening { syncRewardScrolling() }
    guard let panel = window else { return }
    switch anchor {
    case .cursor: positionNearCursor(panel)
    case .trades: positionTrades(panel)
    }
  }

  func beginDrag(with event: NSEvent) {
    guard let panel = window else { return }
    let start = panel.frame.origin
    let wasTrades = anchor == .trades
    panel.performDrag(with: event)
    let frame = panel.frame
    guard wasTrades, anchor == .trades, frame.origin != start else { return }
    TradePosition.save(NSPoint(x: frame.minX, y: frame.maxY - TradePosition.side))
  }

  private func positionTrades(_ panel: NSWindow) {
    guard let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) })
      ?? NSScreen.main else { return }
    let location = TradePosition.resolve(fallback: screen)
    panel.setFrameOrigin(TradePosition.panelOrigin(logo: location.origin, size: panel.frame.size,
                                                    area: location.screen.visibleFrame))
  }

  // Use a draggable AppKit scrollbar even when the system hides overlay
  // indicators. Leave nested listing tables and text editors alone.
  private func configureScrollbars(in view: NSView) {
    if let scroll = view as? NSScrollView {
      guard scroll.hasVerticalScroller, !(scroll.documentView is NSTextView) else { return }
      guard !(scroll.verticalScroller is OverlayScroller) else { return }
      scroll.hasHorizontalScroller = false
      scroll.verticalScroller = OverlayScroller(frame: NSRect(x: 0, y: 0, width: 10, height: 100))
      scroll.scrollerStyle = .legacy
      scroll.autohidesScrollers = true
      scroll.verticalScroller?.controlSize = .small
      return
    }
    for child in view.subviews { configureScrollbars(in: child) }
  }

  /// Grows or shrinks to fit the content, anchored at the top edge so the
  /// panel never appears to jump when its contents change.
  func resizeToContentHeight(_ height: CGFloat) {
    guard let panel = window, panel.isVisible else { return }
    if let content = panel.contentView { configureScrollbars(in: content) }
    let clamped = max(panel.minSize.height, min(height, panel.maxSize.height))
    var frame = panel.frame
    guard abs(frame.height - clamped) > 1 else { return }
    frame.origin.y += frame.height - clamped
    frame.size.height = clamped
    if anchor == .trades, let screen = panel.screen {
      let location = TradePosition.resolve(fallback: screen)
      frame.origin = TradePosition.panelOrigin(logo: location.origin, size: frame.size,
                                               area: location.screen.visibleFrame)
    }
    panel.setFrame(frame, display: true, animate: false)
  }

  private func installMonitors() {
    removeMonitors()

    escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) {
      [weak self] event in
      guard event.keyCode == 53, self?.isPinned == false, self?.window?.isVisible == true else { return event }
      self?.hide()
      return nil
    }

    // Clicking anywhere outside dismisses the overlay unless it is pinned.
    clickOutsideMonitor = NSEvent.addGlobalMonitorForEvents(
      matching: [.leftMouseDown, .rightMouseDown]
    ) { [weak self] _ in
      guard let self, !self.isPinned else { return }
      self.hide()
    }
  }

  private func removeMonitors() {
    if let clickOutsideMonitor {
      NSEvent.removeMonitor(clickOutsideMonitor)
      self.clickOutsideMonitor = nil
    }
    if let escapeMonitor {
      NSEvent.removeMonitor(escapeMonitor)
      self.escapeMonitor = nil
    }
  }

  deinit {
    stopRewardScrolling()
    removeMonitors()
    if let appSwitchObserver {
      NSWorkspace.shared.notificationCenter.removeObserver(appSwitchObserver)
    }
  }
}

/// Persist the compact square's lower-left corner. Fitting a larger window
/// against a screen edge must never overwrite the player's chosen spot.
enum TradePosition {
  static let side: CGFloat = 30
  private static let key = "vaaluation.overlay.tradeLauncherPosition"

  static func save(_ point: NSPoint) {
    UserDefaults.standard.set(NSStringFromPoint(point), forKey: key)
  }

  static func resolve(fallback: NSScreen) -> (origin: NSPoint, screen: NSScreen) {
    if let saved = UserDefaults.standard.string(forKey: key) {
      let point = NSPointFromString(saved)
      if let screen = NSScreen.screens.first(where: { $0.frame.contains(point) }) {
        return (point, screen)
      }
    }
    let area = fallback.visibleFrame
    return (NSPoint(x: area.maxX - side - 20, y: area.maxY - side - 20), fallback)
  }

  static func panelOrigin(logo: NSPoint, size: NSSize, area: NSRect) -> NSPoint {
    let x = logo.x + size.width <= area.maxX ? logo.x : logo.x + side - size.width
    let y = logo.y + side - size.height
    return NSPoint(x: max(area.minX, min(x, area.maxX - size.width)),
                   y: max(area.minY, min(y, area.maxY - size.height)))
  }
}

// Let AppKit handle dragging, paging and accessibility, including in a
// non-activating panel. Keep the grip visible over the dark overlay.
private final class OverlayScroller: NSScroller {
  override func draw(_ dirtyRect: NSRect) {
    let grip = rect(for: .knob)
    guard grip.height > 0 else { return }
    let bar = NSRect(x: bounds.midX - 2.5, y: grip.minY + 1, width: 5, height: max(0, grip.height - 2))
    NSColor(white: 0.78, alpha: 0.78).setFill()
    NSBezierPath(roundedRect: bar, xRadius: 2.5, yRadius: 2.5).fill()
  }
}
