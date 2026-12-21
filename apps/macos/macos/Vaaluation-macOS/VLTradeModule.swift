import Foundation
import SwiftUI
import React

@objc(VLTrade)
final class VLTradeModule: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  // Explicit Home action only. No raw log contents cross the bridge.
  @objc(recentCharacters:resolver:rejecter:)
  func recentCharacters(_ game: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                        rejecter reject: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.main.async {
      guard ["poe1", "poe2"].contains(game),
            let path = GameLogWatcher.resolveLogPath(for: game) else {
        reject("log_not_found", "Журнал игры недоступен.", nil)
        return
      }
      DispatchQueue.global(qos: .utility).async {
        do {
          let file = try FileHandle(forReadingFrom: URL(fileURLWithPath: path))
          defer { try? file.close() }
          let length = try file.seekToEnd()
          let size = min(length, 8 * 1024 * 1024)
          try file.seek(toOffset: length - size)
          let data = try file.read(upToCount: Int(size)) ?? Data()
          resolve(HomeActivity.recentCharacters(data, skipFirst: length > size))
        } catch {
          reject("log_unreadable", "Не удалось прочитать журнал игры.", nil)
        }
      }
    }
  }

  /// Starts watching the client log. Raw lines are forwarded to JS, which
  /// keeps only recognized trade whispers.
  @objc(startWatching:rejecter:)
  func startWatching(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      GameLogWatcher.shared.onLines = { lines, game in
        VLEventsModule.emitLogLines(lines, game: game)
      }
      if GameLogWatcher.shared.start(game: SettingsStore.shared.game) {
        resolve(GameLogWatcher.shared.currentPath)
      } else {
        reject(
          "log_not_found",
          "Не удалось найти журнал Path of Exile. Запустите игру и повторите попытку.",
          nil
        )
      }
    }
  }

  @objc(stopWatching)
  func stopWatching() {
    DispatchQueue.main.async {
      GameLogWatcher.shared.stop()
    }
  }

  @objc(isWatching:rejecter:)
  func isWatching(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(GameLogWatcher.shared.isWatching)
    }
  }

  /// Trade history is stored locally so it survives a restart. It holds only
  /// recognized trade requests — never other chat — and is never uploaded.
  /// Each game keeps its own file; PoE 1 keeps the original one, so history
  /// recorded before PoE 2 support stays PoE 1 history.
  static func historyURL(game: String) -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let dir = base.appendingPathComponent("Vaaluation", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent(
      game == "poe2" ? "trade-history-poe2.json" : "trade-history.json")
  }

  @objc(loadHistory:resolver:rejecter:)
  func loadHistory(
    _ game: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    let url = Self.historyURL(game: game)
    DispatchQueue.global(qos: .utility).async {
      let text = (try? String(contentsOf: url, encoding: .utf8)) ?? nil
      DispatchQueue.main.async { resolve(text) }
    }
  }

  @objc(saveHistory:json:resolver:rejecter:)
  func saveHistory(
    _ game: String,
    json: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let url = Self.historyURL(game: game)
    DispatchQueue.global(qos: .utility).async {
      do {
        try json.write(to: url, atomically: true, encoding: .utf8)
        DispatchQueue.main.async { resolve(nil) }
      } catch {
        DispatchQueue.main.async {
          reject("write_failed", "Не удалось сохранить историю торговли. \(error.localizedDescription)", nil)
        }
      }
    }
  }

  /// Appends one completed request, keeping the newest first and ignoring a
  /// request already recorded. Done natively so concurrent writes from more
  /// than one window cannot clobber each other.
  @objc(appendHistory:json:resolver:rejecter:)
  func appendHistory(
    _ game: String,
    json: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let url = Self.historyURL(game: game)
    DispatchQueue.global(qos: .utility).async {
      guard
        let entryData = json.data(using: .utf8),
        let entry = try? JSONSerialization.jsonObject(with: entryData) as? [String: Any],
        let id = entry["id"] as? String
      else {
        DispatchQueue.main.async {
          reject("invalid_entry", "History entry was not a JSON object with an id", nil)
        }
        return
      }

      var entries: [[String: Any]] = []
      if let existing = try? Data(contentsOf: url),
        let parsed = try? JSONSerialization.jsonObject(with: existing) as? [[String: Any]]
      {
        entries = parsed
      }
      guard !entries.contains(where: { ($0["id"] as? String) == id }) else {
        DispatchQueue.main.async { resolve(nil) }
        return
      }

      entries.insert(entry, at: 0)
      if entries.count > 300 { entries = Array(entries.prefix(300)) }

      do {
        let data = try JSONSerialization.data(withJSONObject: entries)
        try data.write(to: url, options: .atomic)
        DispatchQueue.main.async { resolve(nil) }
      } catch {
        DispatchQueue.main.async {
          reject("write_failed", "Не удалось сохранить историю торговли", nil)
        }
      }
    }
  }

  @objc(clearHistory:resolver:rejecter:)
  func clearHistory(
    _ game: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    let url = Self.historyURL(game: game)
    DispatchQueue.global(qos: .utility).async {
      try? FileManager.default.removeItem(at: url)
      DispatchQueue.main.async { resolve(nil) }
    }
  }

  /// Log lines of one game that arrived before React was listening.
  @objc(drainPendingLines:resolver:rejecter:)
  func drainPendingLines(
    _ game: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(VLEventsModule.drainPendingLines(game: game))
    }
  }

  @objc(consumePendingShowTrades:rejecter:)
  func consumePendingShowTrades(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(VLEventsModule.consumePendingShowTrades())
    }
  }

  /// Sends exactly one chat command, in response to one user action.
  @objc(sendChatCommand:resolver:rejecter:)
  func sendChatCommand(
    _ command: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      switch ChatSender.send(command: command) {
      case .success:
        resolve(nil)
      case .failure(let error):
        reject(error.code, error.message, nil)
      }
    }
  }
}

extension VLTradeModule {
  @objc(homeActivity:resolver:rejecter:)
  func homeActivity(_ game: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                    rejecter _: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.main.async {
      HomeActivity.shared.tick()
      resolve(HomeActivity.shared.dashboard(game))
    }
  }

  @objc(recordDesktopCheck:)
  func recordDesktopCheck(_ game: String) {
    DispatchQueue.main.async { HomeActivity.shared.checked(game) }
  }
}

// The trade site's share link contains base64url-encoded gzip JSON.
// Bound both the compressed input and inflated output before parsing.
import zlib

enum TradeLinkDecoder {
  static func decode(_ token: String) -> String? {
    guard token.utf8.count <= 16384 else { return nil }
    var encoded = token.replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
    guard let data = Data(base64Encoded: encoded), data.count >= 18 else { return nil }
    var input = [UInt8](data)
    var output = [UInt8](repeating: 0, count: 65536)
    var stream = z_stream()
    guard inflateInit2_(&stream, 31, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK
    else { return nil }
    defer { inflateEnd(&stream) }
    let result = input.withUnsafeMutableBufferPointer { src in
      output.withUnsafeMutableBufferPointer { dst in
        stream.next_in = src.baseAddress
        stream.avail_in = UInt32(src.count)
        stream.next_out = dst.baseAddress
        stream.avail_out = UInt32(dst.count)
        return inflate(&stream, Z_FINISH)
      }
    }
    guard result == Z_STREAM_END, stream.avail_in == 0 else { return nil }
    return String(bytes: output.prefix(Int(stream.total_out)), encoding: .utf8)
  }
}

extension VLTradeModule {
  @objc(decodeSearch:resolver:rejecter:)
  func decodeSearch(_ token: String, resolver resolve: @escaping RCTPromiseResolveBlock,
                    rejecter reject: @escaping RCTPromiseRejectBlock) {
    guard let json = TradeLinkDecoder.decode(token) else {
      reject("invalid_search", "Ссылка на поиск неполная. Скопируйте адрес целиком.", nil)
      return
    }
    resolve(json)
  }
}

import UserNotifications

extension VLTradeModule {
  @objc(watchNotifications:resolver:rejecter:)
  func watchNotifications(_ request: Bool, resolver resolve: @escaping RCTPromiseResolveBlock,
                          rejecter _: @escaping RCTPromiseRejectBlock) {
    let center = UNUserNotificationCenter.current()
    if request {
      center.requestAuthorization(options: [.alert, .sound]) { allowed, _ in resolve(allowed) }
    } else {
      center.getNotificationSettings { settings in
        resolve(settings.authorizationStatus == .authorized)
      }
    }
  }

  @objc(notifyWatch:resolver:rejecter:)
  func notifyWatch(_ alert: NSDictionary, resolver resolve: @escaping RCTPromiseResolveBlock,
                   rejecter _: @escaping RCTPromiseRejectBlock) {
    DispatchQueue.main.async {
      guard let quote = WatchQuote(alert) else { resolve(false); return }
      WatchPopups.shared.enqueue(quote)
      resolve(true)
    }
  }
}


private struct WatchQuote {
  let name, league, ask, target, seller: String
  let link: URL
  let icon: URL?
  let sound: Bool

  init?(_ data: NSDictionary) {
    guard let name = data["name"] as? String, let league = data["league"] as? String,
          let ask = data["ask"] as? String, let target = data["target"] as? String,
          let raw = data["url"] as? String, let link = URL(string: raw),
          link.scheme == "https", link.user == nil, link.port == nil,
          ["www.pathofexile.com", "pathofexile2.com"].contains(link.host ?? ""),
          link.path.hasPrefix("/trade/search/") || link.path.hasPrefix("/trade2/search/poe2/")
    else { return nil }
    self.name = name
    self.league = league
    self.ask = ask
    self.target = target
    self.link = link
    self.seller = data["seller"] as? String ?? ""
    self.sound = data["sound"] as? Bool ?? false
    let image = URL(string: data["icon"] as? String ?? "")
    self.icon = image?.scheme == "https" && ["web.poecdn.com", "web2.poecdn.com", "web3.poecdn.com"].contains(image?.host ?? "") ? image : nil
  }
}

private struct WatchCard: View {
  let quote: WatchQuote
  let dismiss: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack {
        Label("Цена достигнута", systemImage: "bell.fill").foregroundStyle(.mint).bold()
        Text(quote.league).foregroundStyle(.secondary)
        Spacer()
        Button(action: dismiss) { Image(systemName: "xmark").padding(4) }
          .buttonStyle(.plain).accessibilityLabel("Закрыть")
      }
      HStack(spacing: 12) {
        AsyncImage(url: quote.icon) { phase in
          if let image = phase.image { image.resizable().scaledToFit() }
          else { Image(systemName: "diamond").foregroundStyle(.secondary) }
        }.frame(width: 48, height: 48).background(.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 7))
        VStack(alignment: .leading, spacing: 3) {
          Text(quote.name).font(.headline)
          Text(quote.seller.isEmpty ? "Продавец неизвестен" : quote.seller).foregroundStyle(.secondary)
        }
        Spacer()
        Text(quote.ask).font(.title3.bold()).foregroundStyle(.yellow).fixedSize()
      }
      HStack {
        Text("Цель " + quote.target).foregroundStyle(.secondary)
        Spacer()
        Button {
          NSWorkspace.shared.open(quote.link)
          dismiss()
        } label: {
          Label("К торговле ↗", systemImage: "house.fill").bold()
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Color(red: 0.73, green: 0.09, blue: 0.16), in: RoundedRectangle(cornerRadius: 7))
        }.buttonStyle(.plain)
      }
    }
    .lineLimit(1).padding(14).frame(width: 380)
    .background(Color(red: 0.13, green: 0.09, blue: 0.11), in: RoundedRectangle(cornerRadius: 13))
    .overlay(RoundedRectangle(cornerRadius: 13).stroke(.white.opacity(0.17)))
    .environment(\.colorScheme, .dark)
  }
}

private final class WatchHostingView: NSHostingView<WatchCard> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// One non-activating panel at a time. An older timer must never close a newer alert.
@MainActor private final class WatchPopups {
  static let shared = WatchPopups()
  private var panel: NSPanel?
  private var queue: [WatchQuote] = []

  func enqueue(_ quote: WatchQuote) {
    queue.append(quote)
    presentNext()
  }

  private func presentNext() {
    guard panel == nil, !queue.isEmpty else { return }
    let quote = queue.removeFirst()
    let window = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel],
                         backing: .buffered, defer: false)
    panel = window
    window.isReleasedWhenClosed = false
    window.level = .floating
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    window.hidesOnDeactivate = false
    window.backgroundColor = .clear
    window.isOpaque = false
    window.hasShadow = true
    let dismiss = { [weak window, weak self] in
      guard let self, let window, self.panel === window else { return }
      window.close()
      self.panel = nil
      self.presentNext()
    }
    let content = WatchHostingView(rootView: WatchCard(quote: quote, dismiss: dismiss))
    let size = content.fittingSize
    window.contentView = content
    window.setContentSize(size)
    let screen = NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
    if let area = screen?.visibleFrame {
      window.setFrameOrigin(NSPoint(x: area.maxX - size.width - 18, y: area.maxY - size.height - 18))
    }
    window.orderFrontRegardless()
    if quote.sound { NSSound(named: "Glass")?.play() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { dismiss() }
  }
}
