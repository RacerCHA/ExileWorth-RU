import Foundation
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
        reject("log_not_found", "Game log unavailable.", nil)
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
          reject("log_unreadable", "Could not read game log.", nil)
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
          "Could not find the Path of Exile client log. Launch the game once, then try again.",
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
          reject("write_failed", "Could not save trade history: \(error.localizedDescription)", nil)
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
          reject("write_failed", "Could not save trade history", nil)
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
      reject("invalid_search", "Incomplete trade link. Copy the full address again.", nil)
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

  @objc(notifyWatch:body:resolver:rejecter:)
  func notifyWatch(_ title: String, body: String, resolver resolve: @escaping RCTPromiseResolveBlock, rejecter _: @escaping RCTPromiseRejectBlock) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    UNUserNotificationCenter.current().add(
      UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
    ) { error in
      resolve(error == nil)
      if error != nil {
        LogStore.shared.append(level: "warn", scope: "watchlist", message: "Could not deliver price alert")
      }
    }
  }
}
