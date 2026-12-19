import Cocoa

/// The main (and for Milestone 1, only) window: hosts the React Native
/// settings/onboarding/logs UI.
final class SettingsWindowController: NSWindowController, NSWindowDelegate {
  init(reactHost: ReactHost, initialRoute: String) {
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1000, height: 560),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "ExileWorth"
    window.minSize = NSSize(width: 860, height: 520)
    // Match the overlay: content runs under a transparent titlebar so the
    // blur reaches the top edge instead of stopping at a grey bar.
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.styleMask.insert(.fullSizeContentView)
    window.isMovableByWindowBackground = true
    window.appearance = NSAppearance(named: .darkAqua)
    window.hasShadow = true
    window.isReleasedWhenClosed = false
    window.center()
    window.setFrameAutosaveName("VaaluationSettingsWindow")

    let rootView = reactHost.makeRootView(
      moduleName: "ExileWorthSettings",
      initialProps: ["initialRoute": initialRoute]
    )
    rootView.wantsLayer = true
    rootView.layer?.backgroundColor = NSColor.clear.cgColor

    // The design's glass treatment needs a genuinely translucent window; on
    // macOS under-window vibrancy is the sanctioned substitute for the
    // backdrop blur the mock uses.
    window.backgroundColor = .clear
    window.isOpaque = false

    let effect = NSVisualEffectView(frame: window.contentLayoutRect)
    effect.material = .hudWindow
    effect.blendingMode = .behindWindow
    effect.state = .active
    effect.autoresizingMask = [.width, .height]
    rootView.frame = effect.bounds
    rootView.autoresizingMask = [.width, .height]
    effect.addSubview(rootView)
    window.contentView = effect

    super.init(window: window)
    window.delegate = self
    installDesktopKeyMonitor()
  }

  private var desktopKeyMonitor: Any?

  private func installDesktopKeyMonitor() {
    desktopKeyMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) {
      [weak self] event in
      guard let window = self?.window, window.isKeyWindow, event.window === window else { return event }
      // Use the focused AppKit editor so selections, undo and React's change
      // callbacks behave just like a paste from the context menu.
      let modifiers = event.modifierFlags.intersection([.control, .command, .option, .shift, .function])
      if modifiers == .command, let key = event.charactersIgnoringModifiers,
         let route = ["0": "home", "1": "price-check", "2": "trade", "3": "currency", "4": "settings"][key] {
        if !event.isARepeat { VLEventsModule.emitNavigate(route: route) }
        return nil
      }
      if modifiers == .control,
         event.charactersIgnoringModifiers?.lowercased() == "v",
         let editor = window.firstResponder as? NSText, editor.isEditable {
        if !event.isARepeat { editor.paste(nil) }
        return nil
      }
      guard event.keyCode == 53 else { return event } // Escape
      window.orderOut(nil)
      return nil
    }
  }

  deinit {
    if let desktopKeyMonitor {
      NSEvent.removeMonitor(desktopKeyMonitor)
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  /// Path of Exile runs in Windowed Fullscreen, which is an ordinary window
  /// sized to the display. A normal-level window of ours ends up behind it,
  /// so price-check results float above and join whichever Space the game is
  /// on. Menu-driven opens use the normal level so the window behaves like
  /// any other while the game is not in front.
  func setFloatingAboveGame(_ floating: Bool) {
    guard let window else { return }
    window.level = floating ? .floating : .normal
    window.collectionBehavior =
      floating
      ? [.canJoinAllSpaces, .fullScreenAuxiliary]
      : [.fullScreenAuxiliary]
    window.hidesOnDeactivate = false
  }

  func restoreForGameLaunch() {
    guard let window else { return }
    if NSApp.isHidden { NSApp.unhideWithoutActivation() }
    if window.isMiniaturized { window.deminiaturize(nil) }
    if !window.isVisible { window.orderFront(nil) }
  }

  func show(route: String) {
    showWindow(nil)
    if window?.isMiniaturized == true { window?.deminiaturize(nil) }
    window?.makeKeyAndOrderFront(nil)
    // orderFrontRegardless still raises the window when our menu-bar app is
    // not the active application, which is the normal case while playing.
    window?.orderFrontRegardless()
    VLEventsModule.emitNavigate(route: route)
  }
}
