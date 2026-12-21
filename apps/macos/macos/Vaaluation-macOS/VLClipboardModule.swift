import AppKit
import Foundation
import React

@objc(VLClipboard)
final class VLClipboardModule: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc(readText:rejecter:)
  func readText(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(ClipboardService.shared.readText())
    }
  }

  @objc(copySteamLaunchOption:rejecter:)
  func copySteamLaunchOption(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      let path = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/ExileWorthSteam.app").path
      guard FileManager.default.isExecutableFile(atPath: path + "/Contents/MacOS/ExileWorthSteam"),
        Bundle.main.path(forResource: "steam-launch", ofType: "sh") != nil,
        path.rangeOfCharacter(from: CharacterSet(charactersIn: "\"%\r\n")) == nil
      else {
        reject("steam_path", "Move ExileWorth to Applications and try again.", nil)
        return
      }
      let option = "\"\(path)\" %command%"
      let board = NSPasteboard.general
      board.clearContents()
      guard board.setString(option, forType: .string) else {
        reject("clipboard", "Не удалось скопировать параметр запуска Steam.", nil)
        return
      }
      resolve(true)
    }
  }

  @objc(writeText:)
  func writeText(_ text: String) {
    DispatchQueue.main.async {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType: .string)
    }
  }

  @objc(isGameRunning:rejecter:)
  func isGameRunning(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(GameLocator.isGameRunning)
    }
  }

  @objc(triggerGameCopyAndRead:resolver:rejecter:)
  func triggerGameCopyAndRead(
    _ timeoutMs: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      ClipboardService.shared.triggerGameCopyAndRead(timeoutMs: timeoutMs.intValue) {
        result in
        switch result {
        case .success(let text):
          resolve(text)
        case .failure(let error):
          reject(error.code, error.message, nil)
        }
      }
    }
  }
}
