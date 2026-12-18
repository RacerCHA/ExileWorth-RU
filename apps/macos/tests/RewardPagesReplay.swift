// Run from repo root on macOS:
// sed -n '1p;/^struct RewardPages/,/^}/p' apps/macos/macos/Vaaluation-macOS/OverlayWindowController.swift > /tmp/RewardPages.swift
// swiftc /tmp/RewardPages.swift apps/macos/tests/RewardPagesReplay.swift -o /tmp/pages-test && /tmp/pages-test
import Foundation

@main
struct RewardPagesReplay {
  static func main() {
    var pages = RewardPages()
    func page(_ start: Int) -> [String] {
      (start..<(start + 9)).map { "1x Reward \($0)" }
    }
    func scroll(_ rows: [String]) -> [String]? {
      pages.appendScroll(rows, league: "L", process: 7, now: 2)
    }
    _ = pages.add(page(0), pinned: false, league: "L", process: 7, now: 1)
    precondition(!pages.canContinue(league: "L", process: 8, now: 2))
    precondition(!pages.canContinue(league: "Other", process: 7, now: 2))
    precondition(!pages.canContinue(league: "L", process: 7, now: 301))
    precondition(scroll([]) == nil && scroll(["1x Stray"]) == nil)
    precondition(scroll(page(4))?.first == "#scans=2")
    let combined = scroll(["#visible=9"] + page(8))!
    precondition(combined.filter { !$0.hasPrefix("#") }.count == 17)
    precondition(scroll(page(0)) == nil)
    precondition(scroll(page(8).map { $0.lowercased().replacingOccurrences(of: "1x", with: "Ix") }) == nil)
    precondition(pages.scans == 3)
    precondition(scroll(page(8) + ["2x Reward 9"])?.contains("2x Reward 9") == true)
    _ = pages.add(["1x Item"], pinned: false, league: "L", process: 7, now: 3)
    precondition(!pages.hasList)
    print("Reward page replay passed")
  }
}
