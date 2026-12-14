import AppKit
import React

@objc(VLPermissions)
final class VLPermissionsModule: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc(getStatus:rejecter:)
  func getStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(PermissionService.statusDictionary())
    }
  }

  @objc(requestAccessibility:rejecter:)
  func requestAccessibility(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      PermissionService.requestAccessibility()
      resolve(PermissionService.statusDictionary())
    }
  }

  @objc(resetAccessibility:rejecter:)
  func resetAccessibility(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter _: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.global(qos: .userInitiated).async {
      PermissionService.resetAccessibility()
      DispatchQueue.main.async { resolve(PermissionService.statusDictionary()) }
    }
  }

  private static var restarting = false

  @objc(restartApp:rejecter:)
  func restartApp(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      guard !Self.restarting else { resolve(nil); return }
      Self.restarting = true
      // Reopen this exact copy, even when another build is installed in Applications.
      let configuration = NSWorkspace.OpenConfiguration()
      configuration.createsNewApplicationInstance = true
      NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: configuration) { app, error in
        DispatchQueue.main.async {
          guard let app, app.processIdentifier != getpid(), !app.isTerminated else {
            Self.restarting = false
            reject("restart_failed", "Could not reopen ExileWorth.", error)
            return
          }
          resolve(nil)
          NSApp.terminate(nil)
        }
      }
    }
  }

  @objc(openSystemSettings:)
  func openSystemSettings(_ pane: String) {
    DispatchQueue.main.async {
      PermissionService.openSystemSettings(pane: pane)
    }
  }
}
