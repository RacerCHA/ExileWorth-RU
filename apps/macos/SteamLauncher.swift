import Foundation

// Steam on macOS expects an application bundle as its launch target.
// Keep the helper alive for the lifetime of the game, independent of ExileWorth.
let args = Array(CommandLine.arguments.dropFirst())
guard let game = args.first, game.hasSuffix("/PathOfExileClient.app"),
  args.dropFirst().contains("--steam")
else { exit(64) }

let contents = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
let process = Process()
process.executableURL = URL(fileURLWithPath: "/bin/sh")
process.arguments = [contents.appendingPathComponent("Resources/steam-launch.sh").path] + args
process.currentDirectoryURL = URL(fileURLWithPath: game).deletingLastPathComponent()
do {
  try process.run()
  process.waitUntilExit()
  exit(process.terminationStatus)
} catch {
  NSLog("Steam launch failed: %@", error.localizedDescription)
  exit(1)
}
