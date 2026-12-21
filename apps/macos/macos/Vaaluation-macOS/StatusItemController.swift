import Cocoa

protocol StatusItemActions: AnyObject {
  func openSettings()
  func openLogs()
  func openAbout()
  func checkForUpdates()
  func quit()
}

final class StatusItemController: NSObject {
  private let statusItem: NSStatusItem
  private weak var actions: StatusItemActions?
  private var updateItem: NSMenuItem?

  init(actions: StatusItemActions) {
    self.statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    self.actions = actions
    super.init()

    if let button = statusItem.button {
      let image = NSImage(
        systemSymbolName: "scalemass.fill",
        accessibilityDescription: "ExileWorth"
      )
      image?.isTemplate = true
      button.image = image
      button.toolTip = "ExileWorth RU — проверка цен в Path of Exile"
    }

    statusItem.menu = buildMenu()
  }

  private func buildMenu() -> NSMenu {
    let menu = NSMenu()

    let settingsItem = NSMenuItem(
      title: "Настройки…",
      action: #selector(openSettings),
      keyEquivalent: ","
    )
    settingsItem.target = self
    menu.addItem(settingsItem)

    let logsItem = NSMenuItem(
      title: "Журнал…",
      action: #selector(openLogs),
      keyEquivalent: ""
    )
    logsItem.target = self
    menu.addItem(logsItem)

    menu.addItem(.separator())

    let aboutItem = NSMenuItem(
      title: "Об ExileWorth",
      action: #selector(openAbout),
      keyEquivalent: ""
    )
    aboutItem.target = self
    menu.addItem(aboutItem)

    let updateItem = NSMenuItem(
      title: "Проверить обновления…",
      action: #selector(checkForUpdates),
      keyEquivalent: ""
    )
    updateItem.target = self
    updateItem.isEnabled = UpdateController.isConfigured
    menu.addItem(updateItem)
    self.updateItem = updateItem

    menu.addItem(.separator())

    let quitItem = NSMenuItem(
      title: "Завершить ExileWorth",
      action: #selector(quit),
      keyEquivalent: "q"
    )
    quitItem.target = self
    menu.addItem(quitItem)

    return menu
  }

  @objc private func openSettings() { actions?.openSettings() }
  @objc private func openLogs() { actions?.openLogs() }
  @objc private func openAbout() { actions?.openAbout() }
  @objc private func checkForUpdates() { actions?.checkForUpdates() }
  @objc private func quit() { actions?.quit() }

  /// Names a found update in the menu and badges the menu-bar icon.
  func showUpdate(version: String?) {
    updateItem?.title = version.map { "Обновить ExileWorth до \($0)…" } ?? "Проверить обновления…"
    guard let button = statusItem.button else { return }
    let symbol = version == nil ? "scalemass.fill" : "arrow.down.circle.fill"
    let image = NSImage(systemSymbolName: symbol, accessibilityDescription: "ExileWorth")
    image?.isTemplate = true
    button.image = image
    button.toolTip = version.map { "ExileWorth — доступна версия \($0)" }
      ?? "ExileWorth RU — проверка цен в Path of Exile"
  }
}
